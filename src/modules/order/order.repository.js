// Checkouts (one payment) and their store orders.
const crypto = require("node:crypto");
const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");

const defaultDb = { query };

/** "CK-7Q2M9XKD" — short, unambiguous letters and digits for people to read out. */
function newNumber(prefix) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  return `${prefix}-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

async function findCheckoutByKey(customerId, idempotencyKey, db = defaultDb) {
  const result = await db.query("SELECT id FROM checkouts WHERE customer_id = $1 AND idempotency_key = $2;", [
    customerId,
    idempotencyKey,
  ]);
  return result.rows[0]?.id ?? null;
}

async function createCheckout(c, db) {
  const result = await db.query(
    `
      INSERT INTO checkouts (
        checkout_number, customer_id, idempotency_key, address_id, zone_id, recipient_name, recipient_phone,
        address_line, landmark, latitude, longitude, items_total_paise, delivery_fee_paise, total_paise, payment_method
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING id;
    `,
    [
      newNumber("CK"),
      c.customerId,
      c.idempotencyKey,
      c.address.id,
      c.address.zoneId,
      c.address.recipientName,
      c.address.phone,
      c.address.addressLine,
      c.address.landmark,
      c.address.latitude,
      c.address.longitude,
      c.itemsTotalPaise,
      c.deliveryFeePaise,
      c.itemsTotalPaise + c.deliveryFeePaise,
      c.paymentMethod,
    ]
  );
  return result.rows[0].id;
}

async function createOrder(o, db) {
  const result = await db.query(
    `INSERT INTO orders (order_number, checkout_id, customer_id, store_id, store_name, items_total_paise)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, order_number;`,
    [newNumber("OD"), o.checkoutId, o.customerId, o.storeId, o.storeName, o.itemsTotalPaise]
  );
  return toCamel(result.rows[0]);
}

async function addItem(orderId, item, db) {
  await db.query(
    `
      INSERT INTO order_items (
        order_id, listing_id, variant_id, product_name, variant_name, sku,
        unit_price_paise, mrp_paise, quantity, line_total_paise, stock_held
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11);
    `,
    [
      orderId,
      item.listingId,
      item.variantId,
      item.productName,
      item.variantName,
      item.sku,
      item.pricePaise,
      item.mrpPaise,
      item.quantity,
      item.pricePaise * item.quantity,
      item.stockMode === "tracked",
    ]
  );
}

async function addHistory(orderId, { fromStatus = null, toStatus, actorId, reason = null }, db) {
  await db.query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
     VALUES ($1, $2, $3, $4, $5);`,
    [orderId, fromStatus, toStatus, actorId, reason]
  );
}

async function addReservation(orderId, { storeId, variantId, quantity }, db) {
  await db.query(
    "INSERT INTO stock_reservations (order_id, store_id, variant_id, quantity) VALUES ($1, $2, $3, $4);",
    [orderId, storeId, variantId, quantity]
  );
}

/** Held stock of an order, locked, in a fixed order so two releases never deadlock. */
async function lockHeldReservations(orderId, db) {
  const result = await db.query(
    `SELECT id, store_id, variant_id, quantity FROM stock_reservations
     WHERE order_id = $1 AND status = 'held' ORDER BY store_id, variant_id FOR UPDATE;`,
    [orderId]
  );
  return result.rows.map(toCamel);
}

async function closeReservation(id, status, db) {
  await db.query("UPDATE stock_reservations SET status = $2, closed_at = NOW() WHERE id = $1;", [id, status]);
}

async function setStatus(orderId, status, { cancelReason = null } = {}, db) {
  await db.query("UPDATE orders SET status = $2, cancel_reason = COALESCE($3, cancel_reason) WHERE id = $1;", [
    orderId,
    status,
    cancelReason,
  ]);
}

const EXPIRABLE = `o.status = 'pending_confirmation' AND ck.payment_method = 'cod'
  AND ck.payment_status = 'pending' AND o.created_at <= statement_timestamp() - make_interval(mins => $1)`;

async function expiredPendingOrders(minutes, limit) {
  const result = await query(
    `SELECT o.id FROM orders o JOIN checkouts ck ON ck.id = o.checkout_id WHERE ${EXPIRABLE}
     ORDER BY o.created_at, o.id LIMIT $2;`,
    [minutes, limit]
  );
  return result.rows.map((row) => row.id);
}

async function hasExpired(orderId, minutes, db) {
  const result = await db.query(
    `SELECT EXISTS (
      SELECT 1 FROM orders o JOIN checkouts ck ON ck.id = o.checkout_id WHERE ${EXPIRABLE} AND o.id = $2
    ) AS expired;`,
    [minutes, orderId]
  );
  return result.rows[0].expired;
}

// ---------------------------------------------------------------- reads

const ORDER_SELECT = `
  SELECT o.id, o.order_number, o.checkout_id, ck.checkout_number, o.customer_id,
         cu.name AS customer_name, cu.phone AS customer_phone,
         o.store_id, o.store_name, s.vendor_id, s.source_type, o.status, o.items_total_paise, o.cancel_reason,
         ck.payment_method, ck.payment_status,
         (SELECT COALESCE(SUM(oi.quantity), 0)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
         o.created_at, o.updated_at,
         dt.id AS delivery_task_id, dt.status AS delivery_status, ru.name AS rider_name
  FROM orders o
  JOIN checkouts ck ON ck.id = o.checkout_id
  JOIN users cu ON cu.id = o.customer_id
  JOIN stores s ON s.id = o.store_id
  -- One delivery task per checkout, created when the checkout is placed.
  LEFT JOIN delivery_tasks dt ON dt.checkout_id = o.checkout_id
  LEFT JOIN users ru ON ru.id = dt.rider_id
`;

async function findOrder(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${ORDER_SELECT} WHERE o.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function orderItems(orderId, db = defaultDb) {
  const result = await db.query(
    `SELECT id, listing_id, variant_id, product_name, variant_name, sku, unit_price_paise, mrp_paise,
            quantity, picked_quantity, packed_quantity, line_total_paise, stock_held
     FROM order_items WHERE order_id = $1 ORDER BY product_name, variant_name;`,
    [orderId]
  );
  return result.rows.map(toCamel);
}

async function saveItemPacking(itemId, { pickedQuantity, packedQuantity }, db) {
  await db.query("UPDATE order_items SET picked_quantity = $2, packed_quantity = $3 WHERE id = $1;", [
    itemId, pickedQuantity, packedQuantity,
  ]);
}

async function orderHistory(orderId, db = defaultDb) {
  const result = await db.query(
    `SELECT h.from_status, h.to_status, h.reason, h.actor_id, u.name AS actor_name, h.created_at
     FROM order_status_history h LEFT JOIN users u ON u.id = h.actor_id
     WHERE h.order_id = $1 ORDER BY h.created_at;`,
    [orderId]
  );
  return result.rows.map(toCamel);
}

async function findOrderDeliveryTracking(orderId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT dt.id AS task_id, dt.status AS task_status,
             dt.rider_id, ru.name AS rider_name, ru.phone AS rider_phone,
             dp.vehicle_type, dp.vehicle_number,
             dt.assigned_at, dt.accepted_at, dt.pickup_completed_at, dt.completed_at,
             dt.failure_reason,
             ds.status AS stop_status, ds.picked_up_at AS stop_picked_up_at,
             ds.pickup_verified_at AS stop_pickup_verified_at
      FROM delivery_tasks dt
      JOIN orders o ON o.checkout_id = dt.checkout_id
      LEFT JOIN delivery_stops ds ON ds.task_id = dt.id AND ds.order_id = o.id
      LEFT JOIN users ru ON ru.id = dt.rider_id
      LEFT JOIN delivery_partners dp ON dp.user_id = dt.rider_id
      WHERE o.id = $1
      LIMIT 1;
    `,
    [orderId]
  );
  return toCamel(result.rows[0]);
}

async function findCheckout(id, db = defaultDb) {
  const result = await db.query(
    `
      SELECT ck.id, ck.checkout_number, ck.customer_id, ck.recipient_name, ck.recipient_phone,
             ck.address_line, ck.landmark, ck.latitude::float8 AS latitude, ck.longitude::float8 AS longitude,
             ck.zone_id, z.name AS zone_name,
             ck.items_total_paise, ck.delivery_fee_paise, ck.total_paise,
             totals.current_items_total_paise, totals.current_delivery_fee_paise, totals.current_total_paise,
             ck.payment_method, ck.payment_status, ck.created_at
      FROM checkouts ck JOIN zones z ON z.id = ck.zone_id
      JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
      WHERE ck.id = $1;
    `,
    [id]
  );
  return toCamel(result.rows[0]);
}

async function checkoutOrders(checkoutId, db = defaultDb) {
  const result = await db.query(`${ORDER_SELECT} WHERE o.checkout_id = $1 ORDER BY o.store_name;`, [checkoutId]);
  return result.rows.map(toCamel);
}

/** A customer's checkouts, newest first, each with its store orders. */
async function listCheckouts(customerId, { page, pageSize }) {
  const totalQuery = query("SELECT COUNT(*)::int AS total FROM checkouts WHERE customer_id = $1;", [customerId]);
  totalQuery.catch(() => {});
  const rows = await query(
    `
      SELECT ck.id, ck.checkout_number, ck.items_total_paise, ck.delivery_fee_paise, ck.total_paise,
             totals.current_items_total_paise, totals.current_delivery_fee_paise, totals.current_total_paise,
             ck.payment_method, ck.payment_status, ck.created_at,
             json_agg(json_build_object(
               'id', o.id, 'orderNumber', o.order_number, 'storeName', o.store_name,
               'status', o.status, 'itemsTotalPaise', o.items_total_paise
             ) ORDER BY o.store_name) AS orders
      FROM checkouts ck JOIN orders o ON o.checkout_id = ck.id
      JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
      WHERE ck.customer_id = $1
      GROUP BY ck.id, totals.current_items_total_paise, totals.current_delivery_fee_paise, totals.current_total_paise
      ORDER BY ck.created_at DESC
      LIMIT $2 OFFSET $3;
    `,
    [customerId, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

/** Admin list of store orders. */
async function listOrders({ status, paymentStatus, sourceType, storeId, vendorId, customerId, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (status) add("o.status = ?", status);
  if (paymentStatus) add("ck.payment_status = ?", paymentStatus);
  if (sourceType) add("s.source_type = ?", sourceType);
  if (storeId) add("o.store_id = ?", storeId);
  if (customerId) add("o.customer_id = ?", customerId);
  if (vendorId) add("o.store_id IN (SELECT id FROM stores WHERE vendor_id = ?)", vendorId);
  if (search) {
    add("(o.order_number ILIKE ? OR ck.checkout_number ILIKE ? OR cu.name ILIKE ? OR cu.phone ILIKE ? OR o.store_name ILIKE ?)", likePattern(search));
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM orders o JOIN checkouts ck ON ck.id = o.checkout_id
     JOIN users cu ON cu.id = o.customer_id JOIN stores s ON s.id = o.store_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${ORDER_SELECT} ${whereSql} ORDER BY o.created_at DESC, o.order_number
     LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

module.exports = {
  findCheckoutByKey,
  createCheckout,
  createOrder,
  addItem,
  addHistory,
  addReservation,
  lockHeldReservations,
  closeReservation,
  setStatus,
  expiredPendingOrders,
  hasExpired,
  findOrder,
  orderItems,
  saveItemPacking,
  orderHistory,
  findOrderDeliveryTracking,
  findCheckout,
  checkoutOrders,
  listCheckouts,
  listOrders,
};
