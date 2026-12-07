// The customer's cart: store listings and quantities, from one or more shops (D-029).
const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");
const catalogue = require("../catalogue/catalogue.repository");

const { ON_SHELF, SHELF_JOINS, CAN_ORDER_NOW, STORE_VISIBLE, IMAGE_KEYS, servesZone } = catalogue.sql;
const defaultDb = { query };

/**
 * Every cart line with what is true about it right now: price, whether it is on
 * the shelf, free stock, whether its store is open and (with a zone) delivers there.
 */
async function lines(customerId, { zoneId = null } = {}, db = defaultDb) {
  const params = [customerId];
  let servesSql = "NULL::boolean";
  if (zoneId) {
    params.push(zoneId);
    servesSql = servesZone("$2");
  }
  const result = await db.query(
    `
      SELECT ci.listing_id, ci.quantity, l.store_id, s.name AS store_name,
             l.variant_id, v.name AS variant_name, v.sku, p.id AS product_id, p.name AS product_name, p.brand,
             l.price_paise, l.mrp_paise, l.stock_mode,
             CASE WHEN l.stock_mode = 'tracked' THEN COALESCE(b.on_hand - b.reserved, 0) END AS available_quantity,
             (${ON_SHELF}) AS on_shelf, (${STORE_VISIBLE}) AS store_visible,
             ${CAN_ORDER_NOW} AS can_order_now, ${servesSql} AS serves_zone,
             ${IMAGE_KEYS}
      FROM carts ct
      JOIN cart_items ci ON ci.cart_id = ct.id
      JOIN store_listings l ON l.id = ci.listing_id
      JOIN stores s ON s.id = l.store_id
      JOIN service_areas sa ON sa.id = s.service_area_id
      ${SHELF_JOINS}
      WHERE ct.customer_id = $1
      ORDER BY s.name, s.id, ci.added_at;
    `,
    params
  );
  return result.rows.map(catalogue.withProductImages);
}

/** One listing as a customer may add it: on the shelf and in a visible store. */
async function findListing(listingId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT l.id, l.store_id, l.stock_mode,
             CASE WHEN l.stock_mode = 'tracked' THEN COALESCE(b.on_hand - b.reserved, 0) END AS available_quantity,
             (${ON_SHELF}) AND (${STORE_VISIBLE}) AS can_add
      FROM store_listings l
      JOIN stores s ON s.id = l.store_id
      JOIN service_areas sa ON sa.id = s.service_area_id
      ${SHELF_JOINS}
      WHERE l.id = $1;
    `,
    [listingId]
  );
  return toCamel(result.rows[0]);
}

/** The customer's cart id, creating the cart first if needed, locked for this transaction. */
async function lockCart(customerId, db) {
  await db.query("INSERT INTO carts (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING;", [customerId]);
  const result = await db.query("SELECT id FROM carts WHERE customer_id = $1 FOR UPDATE;", [customerId]);
  return result.rows[0].id;
}

/** Stores in the cart other than the given one. */
async function otherStoreIds(cartId, storeId, db) {
  const result = await db.query(
    `SELECT DISTINCT l.store_id FROM cart_items ci JOIN store_listings l ON l.id = ci.listing_id
     WHERE ci.cart_id = $1 AND l.store_id <> $2;`,
    [cartId, storeId]
  );
  return result.rows.map((r) => r.store_id);
}

async function setQuantity(cartId, listingId, quantity, db) {
  await db.query(
    `INSERT INTO cart_items (cart_id, listing_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (cart_id, listing_id) DO UPDATE SET quantity = EXCLUDED.quantity;`,
    [cartId, listingId, quantity]
  );
  await db.query("UPDATE carts SET updated_at = NOW() WHERE id = $1;", [cartId]);
}

async function removeItem(cartId, listingId, db) {
  await db.query("DELETE FROM cart_items WHERE cart_id = $1 AND listing_id = $2;", [cartId, listingId]);
}

async function clear(cartId, db) {
  await db.query("DELETE FROM cart_items WHERE cart_id = $1;", [cartId]);
}

module.exports = { lines, findListing, lockCart, otherStoreIds, setQuantity, removeItem, clear };
