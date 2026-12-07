// Customer catalogue (Phase 3, shop-first — D-026): which shops deliver to a
// zone, what each shop sells, and search across those shops.
const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");
const storage = require("../../services/storage");

// A product's pictures in display order; the first is the main one.
const IMAGE_KEYS = `(SELECT array_agg(pi.storage_key ORDER BY pi.sort_order, pi.created_at)
  FROM product_images pi WHERE pi.product_id = p.id) AS image_keys`;

/** Swap a product row's internal imageKeys for imageUrl (main) and imageUrls (all). */
function withProductImages(row) {
  const { imageKeys, ...rest } = toCamel(row);
  const imageUrls = (imageKeys || []).map(storage.publicUrl).filter(Boolean);
  return { ...rest, imageUrl: imageUrls[0] || null, imageUrls };
}

// Local time decides whether a store is open now (Asia/Kolkata).
const LOCAL_NOW = "(NOW() AT TIME ZONE 'Asia/Kolkata')";
const OPEN_NOW = `EXISTS (
  SELECT 1 FROM store_hours h
  WHERE h.store_id = s.id
    AND h.day_of_week = EXTRACT(DOW FROM ${LOCAL_NOW})
    AND ${LOCAL_NOW}::time >= h.opens_at AND ${LOCAL_NOW}::time < h.closes_at
)`;
// Orders are taken only while the store is open and has switched orders on.
const CAN_ORDER_NOW = `(s.is_accepting_orders AND ${OPEN_NOW})`;

// A store customers may see: live, in a live town.
const STORE_VISIBLE = "s.status = 'active' AND sa.is_active";

// An item on the shelf: listing, pack size, product and category all on, marked
// available, and — when the store counts stock — at least one unit not held for orders.
// Whether the store is open is reported separately (canOrderNow), so customers
// can browse a shop that is closed right now.
const ON_SHELF = `
  l.is_active AND l.is_available AND v.is_active AND p.is_active AND c.is_active
  AND (l.stock_mode = 'untracked' OR COALESCE(b.on_hand - b.reserved, 0) > 0)
`;
const SHELF_JOINS = `
  JOIN product_variants v ON v.id = l.variant_id
  JOIN products p ON p.id = v.product_id
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN inventory_balances b ON b.store_id = l.store_id AND b.variant_id = l.variant_id
`;

// Pending decision D-027 (how shops are ordered). Until it is made: shops that
// can take an order now first, then by name. Change it here only.
const STORE_ORDER = `${CAN_ORDER_NOW} DESC, s.name`;

const STORE_FIELDS = `
  s.id, s.source_type, s.name, s.address_line, s.phone,
  s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
  s.service_area_id, sa.name AS service_area_name,
  s.is_accepting_orders, ${OPEN_NOW} AS is_open_now, ${CAN_ORDER_NOW} AS can_order_now,
  (SELECT to_char(h.opens_at, 'HH24:MI') FROM store_hours h
   WHERE h.store_id = s.id AND h.day_of_week = EXTRACT(DOW FROM ${LOCAL_NOW})) AS opens_today,
  (SELECT to_char(h.closes_at, 'HH24:MI') FROM store_hours h
   WHERE h.store_id = s.id AND h.day_of_week = EXTRACT(DOW FROM ${LOCAL_NOW})) AS closes_today
`;

const servesZone = (param) => `EXISTS (
  SELECT 1 FROM store_service_zones ssz JOIN zones z ON z.id = ssz.zone_id
  WHERE ssz.store_id = s.id AND z.id = ${param} AND z.is_active
)`;

/** Shops with at least one item on the shelf, delivering to a zone or in a town. */
async function listStores({ zoneId, serviceAreaId }) {
  const where = [STORE_VISIBLE];
  const params = [];
  if (zoneId) {
    params.push(zoneId);
    where.push(servesZone(`$${params.length}`));
  }
  if (serviceAreaId) {
    params.push(serviceAreaId);
    where.push(`s.service_area_id = $${params.length}`);
  }
  const result = await query(
    `
      SELECT ${STORE_FIELDS}, shelf.item_count, shelf.category_names
      FROM stores s
      JOIN service_areas sa ON sa.id = s.service_area_id
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS item_count,
               (array_agg(DISTINCT c.name ORDER BY c.name))[1:5] AS category_names
        FROM store_listings l ${SHELF_JOINS}
        WHERE l.store_id = s.id AND ${ON_SHELF}
      ) shelf
      WHERE ${where.join(" AND ")} AND shelf.item_count > 0
      ORDER BY ${STORE_ORDER};
    `,
    params
  );
  return result.rows.map(toCamel);
}

async function findStore(id) {
  const result = await query(
    `SELECT ${STORE_FIELDS} FROM stores s JOIN service_areas sa ON sa.id = s.service_area_id
     WHERE s.id = $1 AND ${STORE_VISIBLE};`,
    [id]
  );
  return toCamel(result.rows[0]);
}

async function storeHours(storeId) {
  const result = await query(
    `SELECT day_of_week, to_char(opens_at, 'HH24:MI') AS opens_at, to_char(closes_at, 'HH24:MI') AS closes_at
     FROM store_hours WHERE store_id = $1 ORDER BY day_of_week;`,
    [storeId]
  );
  return result.rows.map(toCamel);
}

/** Categories of the items a shop has on the shelf, with how many products each. */
async function storeCategories(storeId) {
  const result = await query(
    `
      SELECT c.id, c.name, c.parent_id, c.image_key, COUNT(DISTINCT p.id)::int AS product_count
      FROM store_listings l ${SHELF_JOINS}
      WHERE l.store_id = $1 AND ${ON_SHELF}
      GROUP BY c.id, c.name, c.parent_id, c.image_key, c.sort_order
      ORDER BY c.sort_order, c.name;
    `,
    [storeId]
  );
  return result.rows.map((row) => storage.withImageUrl(toCamel(row)));
}

const PACK_JSON = `json_agg(json_build_object(
  'listingId', l.id, 'variantId', v.id, 'name', v.name,
  'pricePaise', l.price_paise, 'mrpPaise', l.mrp_paise
) ORDER BY v.sort_order, v.name)`;

const productMatch = (param) => `(
  p.name ILIKE ${param} OR p.brand ILIKE ${param} OR v.name ILIKE ${param} OR c.name ILIKE ${param}
  OR EXISTS (SELECT 1 FROM unnest(p.search_aliases) alias WHERE alias ILIKE ${param})
)`;

/**
 * A shop's products on the shelf; each product once, with its pack sizes.
 * A parent category includes its subcategories.
 */
async function storeProducts(storeId, { categoryId, search, page, pageSize }) {
  const where = ["l.store_id = $1", ON_SHELF];
  const params = [storeId];
  if (categoryId) {
    params.push(categoryId);
    where.push(`(c.id = $${params.length} OR c.parent_id = $${params.length})`);
  }
  if (search) {
    params.push(likePattern(search));
    where.push(productMatch(`$${params.length}`));
  }
  const whereSql = where.join(" AND ");

  const totalQuery = query(
    `SELECT COUNT(DISTINCT p.id)::int AS total FROM store_listings l ${SHELF_JOINS} WHERE ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT p.id, p.name, p.brand, c.id AS category_id, c.name AS category_name, ${IMAGE_KEYS}, ${PACK_JSON} AS packs
      FROM store_listings l ${SHELF_JOINS}
      WHERE ${whereSql}
      GROUP BY p.id, p.name, p.brand, c.id, c.name
      ORDER BY p.name
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );
  return { items: rows.rows.map(withProductImages), total: (await totalQuery).rows[0].total };
}

/**
 * Search across every shop that delivers to the zone. One row per product per
 * shop, carrying the shop's name and its pack sizes and prices (D-026), so the
 * same product can appear once for each shop that sells it.
 */
async function search({ q, zoneId, page, pageSize }) {
  const params = [zoneId, likePattern(q), `${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`];
  const whereSql = `${STORE_VISIBLE} AND ${servesZone("$1")} AND ${ON_SHELF} AND ${productMatch("$2")}`;
  const from = `
    FROM store_listings l
    JOIN stores s ON s.id = l.store_id
    JOIN service_areas sa ON sa.id = s.service_area_id
    ${SHELF_JOINS}
  `;
  // The count uses only the zone and the pattern ($3 is for ordering).
  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM (SELECT 1 ${from} WHERE ${whereSql} GROUP BY s.id, p.id) t;`,
    params.slice(0, 2)
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT p.id AS product_id, p.name AS product_name, p.brand, c.name AS category_name,
             s.id AS store_id, s.name AS store_name, ${CAN_ORDER_NOW} AS can_order_now,
             ${IMAGE_KEYS}, ${PACK_JSON} AS packs, MIN(l.price_paise) AS from_price_paise
      ${from}
      WHERE ${whereSql}
      GROUP BY p.id, p.name, p.brand, c.name, s.id, s.name, s.is_accepting_orders
      -- Names starting with the words first, then shops taking orders now, then cheapest.
      ORDER BY (p.name ILIKE $3) DESC, p.name, ${CAN_ORDER_NOW} DESC, MIN(l.price_paise), s.name
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );
  return { items: rows.rows.map(withProductImages), total: (await totalQuery).rows[0].total };
}

async function zoneIsLive(zoneId) {
  const result = await query(
    `SELECT z.is_active AND sa.is_active AS live FROM zones z
     JOIN service_areas sa ON sa.id = z.service_area_id WHERE z.id = $1;`,
    [zoneId]
  );
  return result.rows[0]?.live ?? null;
}

module.exports = {
  listStores,
  findStore,
  storeHours,
  storeCategories,
  storeProducts,
  search,
  zoneIsLive,
  // Shared with the cart and checkout, so "on the shelf" means the same everywhere.
  sql: { ON_SHELF, SHELF_JOINS, CAN_ORDER_NOW, STORE_VISIBLE, IMAGE_KEYS, servesZone },
  withProductImages,
};
