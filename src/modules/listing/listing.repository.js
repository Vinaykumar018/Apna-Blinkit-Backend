const { query } = require("../../config/db");
const { toCamel, likePattern, updateById } = require("../../utils/rows");

const defaultDb = { query };

// A listing can be bought only when the listing, its pack size, product,
// category and store are all switched on and the store is taking orders.
const LISTING_SELECT = `
  SELECT l.id, l.store_id, s.name AS store_name, s.source_type, s.vendor_id,
         l.variant_id, v.name AS variant_name, v.sku, v.product_id, p.name AS product_name,
         p.brand, c.name AS category_name,
         l.price_paise, l.mrp_paise, l.stock_mode, l.is_available, l.is_active,
         (l.is_active AND l.is_available AND v.is_active AND p.is_active AND c.is_active
          AND s.status = 'active' AND s.is_accepting_orders) AS is_sellable,
         l.updated_by, u.name AS updated_by_name, l.created_at, l.updated_at
  FROM store_listings l
  JOIN stores s ON s.id = l.store_id
  JOIN product_variants v ON v.id = l.variant_id
  JOIN products p ON p.id = v.product_id
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN users u ON u.id = l.updated_by
`;

const FROM = `
  FROM store_listings l
  JOIN stores s ON s.id = l.store_id
  JOIN product_variants v ON v.id = l.variant_id
  JOIN products p ON p.id = v.product_id
`;

async function list({ storeId, vendorId, productId, variantId, search, isAvailable, isActive, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (storeId) add("l.store_id = ?", storeId);
  if (vendorId) add("s.vendor_id = ?", vendorId);
  if (productId) add("v.product_id = ?", productId);
  if (variantId) add("l.variant_id = ?", variantId);
  if (isAvailable !== undefined) add("l.is_available = ?", isAvailable);
  if (isActive !== undefined) add("l.is_active = ?", isActive);
  if (search) add("(p.name ILIKE ? OR v.name ILIKE ? OR v.sku ILIKE ? OR s.name ILIKE ?)", likePattern(search));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const total = await query(`SELECT COUNT(*)::int AS total ${FROM} ${whereSql};`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${LISTING_SELECT} ${whereSql} ORDER BY s.name, p.name, v.sort_order LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: total.rows[0].total };
}

async function findById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM store_listings WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${LISTING_SELECT} WHERE l.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function findByStoreAndVariant(storeId, variantId, db = defaultDb) {
  const result = await db.query("SELECT id FROM store_listings WHERE store_id = $1 AND variant_id = $2;", [
    storeId,
    variantId,
  ]);
  return result.rows[0]?.id ?? null;
}

async function create(listing, db) {
  const result = await db.query(
    `
      INSERT INTO store_listings (store_id, variant_id, price_paise, mrp_paise, stock_mode, is_available, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id;
    `,
    [
      listing.storeId,
      listing.variantId,
      listing.pricePaise,
      listing.mrpPaise ?? null,
      listing.stockMode,
      listing.isAvailable ?? true,
      listing.updatedBy,
    ]
  );
  return result.rows[0].id;
}

async function update(id, changes, db) {
  return updateById(db, "store_listings", id, changes, {
    pricePaise: "price_paise",
    mrpPaise: "mrp_paise",
    stockMode: "stock_mode",
    isAvailable: "is_available",
    isActive: "is_active",
    updatedBy: "updated_by",
  });
}

module.exports = { list, findById, findByStoreAndVariant, create, update };
