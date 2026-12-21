const { query } = require("../../config/db");
const storage = require("../../services/storage");
const { toCamel, likePattern, updateById } = require("../../utils/rows");

const defaultDb = { query };

// A listing can be bought only when the listing, its pack size, product,
// category and store are all switched on and the store is taking orders.
// A stock-counted (tracked) listing also needs at least one unit not held for orders.
const AVAILABLE = "(COALESCE(b.on_hand, 0) - COALESCE(b.reserved, 0))";
const LISTING_SELECT = `
  SELECT l.id, l.store_id, s.name AS store_name, s.source_type, s.vendor_id,
         l.variant_id, v.name AS variant_name, v.sku, v.product_id, p.name AS product_name,
         p.brand, c.name AS category_name,
         l.price_paise, l.mrp_paise, l.stock_mode, l.is_available, l.is_active,
         l.photo_keys,
         (SELECT pi.storage_key FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order, pi.created_at LIMIT 1) AS product_image_key,
         (l.is_active AND l.is_available AND v.is_active AND p.is_active AND c.is_active
          AND s.status = 'active' AND s.is_accepting_orders
          AND (l.stock_mode = 'untracked' OR ${AVAILABLE} > 0)) AS is_sellable,
         CASE WHEN l.stock_mode = 'tracked' THEN COALESCE(b.on_hand, 0) END AS on_hand,
         CASE WHEN l.stock_mode = 'tracked' THEN COALESCE(b.reserved, 0) END AS reserved,
         CASE WHEN l.stock_mode = 'tracked' THEN ${AVAILABLE} END AS available_quantity,
         l.low_stock_threshold,
         (l.stock_mode = 'tracked' AND l.low_stock_threshold IS NOT NULL
          AND ${AVAILABLE} <= l.low_stock_threshold) AS is_low_stock,
         l.updated_by, u.name AS updated_by_name, l.created_at, l.updated_at
  FROM store_listings l
  JOIN stores s ON s.id = l.store_id
  JOIN product_variants v ON v.id = l.variant_id
  JOIN products p ON p.id = v.product_id
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN users u ON u.id = l.updated_by
  LEFT JOIN inventory_balances b ON b.store_id = l.store_id AND b.variant_id = l.variant_id
`;

function hydrateListing(row) {
  const out = toCamel(row);
  if (!out) return null;
  const photoKeys = Array.isArray(out.photoKeys) ? out.photoKeys : [];
  const { productImageKey, ...rest } = out;
  const photos = photoKeys.map((key) => ({ key, url: storage.publicUrl(key) }));
  return {
    ...rest,
    photoKeys,
    photos,
    imageUrl: photos.find((item) => item.url)?.url || storage.publicUrl(productImageKey) || null,
  };
}

const FROM = `
  FROM store_listings l
  JOIN stores s ON s.id = l.store_id
  JOIN product_variants v ON v.id = l.variant_id
  JOIN products p ON p.id = v.product_id
  LEFT JOIN inventory_balances b ON b.store_id = l.store_id AND b.variant_id = l.variant_id
`;

async function list({
  storeId, vendorId, productId, variantId, search, isAvailable, isActive, stockMode, lowStock, inStock, page, pageSize,
}) {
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
  if (stockMode) add("l.stock_mode = ?", stockMode);
  // Counted listings with / without free stock.
  if (inStock !== undefined) where.push(`l.stock_mode = 'tracked' AND ${AVAILABLE} ${inStock ? ">" : "<="} 0`);
  if (lowStock === true) {
    where.push(`l.stock_mode = 'tracked' AND l.low_stock_threshold IS NOT NULL AND ${AVAILABLE} <= l.low_stock_threshold`);
  }
  if (search) add("(p.name ILIKE ? OR v.name ILIKE ? OR v.sku ILIKE ? OR s.name ILIKE ?)", likePattern(search));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total ${FROM} ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${LISTING_SELECT} ${whereSql} ORDER BY s.name, p.name, v.sort_order LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(hydrateListing), total: (await totalQuery).rows[0].total };
}

async function findById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM store_listings WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${LISTING_SELECT} WHERE l.id = $1;`, [id]);
  return hydrateListing(result.rows[0]);
}

async function findByStoreAndVariant(storeId, variantId, db = defaultDb) {
  const result = await db.query(
    "SELECT id, is_active FROM store_listings WHERE store_id = $1 AND variant_id = $2;",
    [storeId, variantId]
  );
  return toCamel(result.rows[0]);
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
  const payload = { ...changes };
  if (payload.photoKeys !== undefined) {
    payload.photoKeys = JSON.stringify(payload.photoKeys);
  }
  return updateById(db, "store_listings", id, payload, {
    pricePaise: "price_paise",
    mrpPaise: "mrp_paise",
    stockMode: "stock_mode",
    isAvailable: "is_available",
    isActive: "is_active",
    lowStockThreshold: "low_stock_threshold",
    photoKeys: "photo_keys",
    updatedBy: "updated_by",
  });
}

module.exports = { list, findById, findByStoreAndVariant, create, update };
