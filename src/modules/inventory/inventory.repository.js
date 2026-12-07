const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");

/** Lock the balance of one store + pack size, creating an empty one first if needed. */
async function lockBalance(db, storeId, variantId) {
  await db.query(
    `INSERT INTO inventory_balances (store_id, variant_id) VALUES ($1, $2)
     ON CONFLICT (store_id, variant_id) DO NOTHING;`,
    [storeId, variantId]
  );
  const result = await db.query(
    `SELECT on_hand, reserved FROM inventory_balances
     WHERE store_id = $1 AND variant_id = $2 FOR UPDATE;`,
    [storeId, variantId]
  );
  return toCamel(result.rows[0]);
}

async function setBalance(db, storeId, variantId, { onHand, reserved }) {
  await db.query(
    `UPDATE inventory_balances SET on_hand = $3, reserved = $4
     WHERE store_id = $1 AND variant_id = $2;`,
    [storeId, variantId, onHand, reserved]
  );
}

async function hasMovements(db, storeId, variantId) {
  const result = await db.query(
    "SELECT EXISTS (SELECT 1 FROM stock_movements WHERE store_id = $1 AND variant_id = $2) AS found;",
    [storeId, variantId]
  );
  return result.rows[0].found;
}

async function insertMovement(db, m) {
  const result = await db.query(
    `
      INSERT INTO stock_movements (
        store_id, variant_id, movement_type, on_hand_change, reserved_change,
        on_hand_after, reserved_after, reason, reference_type, reference_id, reference_text, actor_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id;
    `,
    [
      m.storeId,
      m.variantId,
      m.type,
      m.onHandChange,
      m.reservedChange,
      m.onHandAfter,
      m.reservedAfter,
      m.reason ?? null,
      m.referenceType ?? null,
      m.referenceId ?? null,
      m.referenceText ?? null,
      m.actorId ?? null,
    ]
  );
  return result.rows[0].id;
}

const MOVEMENT_SELECT = `
  SELECT m.id, l.id AS listing_id, m.store_id, s.name AS store_name, m.variant_id,
         v.name AS variant_name, v.sku, p.name AS product_name,
         m.movement_type AS type, m.on_hand_change, m.reserved_change, m.on_hand_after, m.reserved_after,
         m.reason, m.reference_type, m.reference_id, m.reference_text,
         m.actor_id, u.name AS actor_name, m.created_at
  FROM stock_movements m
  JOIN store_listings l ON l.store_id = m.store_id AND l.variant_id = m.variant_id
  JOIN stores s ON s.id = m.store_id
  JOIN product_variants v ON v.id = m.variant_id
  JOIN products p ON p.id = v.product_id
  LEFT JOIN users u ON u.id = m.actor_id
`;

async function findMovementById(id, db = { query }) {
  const result = await db.query(`${MOVEMENT_SELECT} WHERE m.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

/** Newest first. */
async function listMovements({ listingId, storeId, vendorId, type, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (listingId) add("l.id = ?", listingId);
  if (storeId) add("m.store_id = ?", storeId);
  if (vendorId) add("s.vendor_id = ?", vendorId);
  if (type) add("m.movement_type = ?", type);
  if (search) {
    add(
      "(p.name ILIKE ? OR v.name ILIKE ? OR v.sku ILIKE ? OR s.name ILIKE ? OR m.reason ILIKE ? OR m.reference_text ILIKE ?)",
      likePattern(search)
    );
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM stock_movements m
     JOIN store_listings l ON l.store_id = m.store_id AND l.variant_id = m.variant_id
     JOIN stores s ON s.id = m.store_id
     JOIN product_variants v ON v.id = m.variant_id
     JOIN products p ON p.id = v.product_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${MOVEMENT_SELECT} ${whereSql} ORDER BY m.created_at DESC, m.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

module.exports = { lockBalance, setBalance, hasMovements, insertMovement, findMovementById, listMovements };
