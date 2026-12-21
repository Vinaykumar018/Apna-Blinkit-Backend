const { query } = require("../../config/db");
const storage = require("../../services/storage");
const { toCamel, likePattern, updateById } = require("../../utils/rows");

const defaultDb = { query };

// Local time decides whether a store is open now (docs: render in Asia/Kolkata).
const OPEN_NOW_SQL = `
  EXISTS (
    SELECT 1 FROM store_hours h
    WHERE h.store_id = s.id
      AND h.day_of_week = EXTRACT(DOW FROM NOW() AT TIME ZONE 'Asia/Kolkata')
      AND (NOW() AT TIME ZONE 'Asia/Kolkata')::time >= h.opens_at
      AND (NOW() AT TIME ZONE 'Asia/Kolkata')::time < h.closes_at
  )
`;

const STORE_SELECT = `
  SELECT s.id, s.source_type, s.vendor_id, v.business_name AS vendor_name, v.owner_name,
         v.status AS vendor_status, v.category_name AS vendor_category_name,
         s.service_area_id, sa.name AS service_area_name,
         s.name, s.phone, s.address_line, s.category_name, s.description, s.town,
         s.delivery_radius_km::float8 AS delivery_radius_km,
         s.temporarily_closed, s.temporary_close_reason, s.photo_keys,
         s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
         s.status, s.is_accepting_orders, ${OPEN_NOW_SQL} AS is_open_now,
         (SELECT string_agg(z.name, ', ' ORDER BY z.name)
          FROM store_service_zones ssz JOIN zones z ON z.id = ssz.zone_id
          WHERE ssz.store_id = s.id) AS zone_names,
         (SELECT COUNT(DISTINCT h.day_of_week)::int FROM store_hours h WHERE h.store_id = s.id) AS open_days,
         COALESCE(
           (SELECT json_agg(
              json_build_object(
                'dayOfWeek', h.day_of_week,
                'opensAt', TO_CHAR(h.opens_at, 'HH24:MI'),
                'closesAt', TO_CHAR(h.closes_at, 'HH24:MI')
              ) ORDER BY h.day_of_week
            )
            FROM store_hours h
            WHERE h.store_id = s.id),
           '[]'::json
         ) AS hours,
         (SELECT COUNT(*)::int FROM store_listings sl WHERE sl.store_id = s.id AND sl.is_active) AS active_listing_count,
         s.created_at, s.updated_at
  FROM stores s
  JOIN service_areas sa ON sa.id = s.service_area_id
  LEFT JOIN vendors v ON v.id = s.vendor_id
`;

function hydrateStore(row) {
  const store = toCamel(row);
  if (!store) return null;
  const photoKeys = Array.isArray(store.photoKeys) ? store.photoKeys : [];
  const { vendorCategoryName, ...rest } = store;
  return {
    ...rest,
    categoryName: store.categoryName || vendorCategoryName || null,
    town: store.town || store.serviceAreaName || null,
    hours: Array.isArray(store.hours) ? store.hours : [],
    photoKeys,
    photos: photoKeys.map((key) => ({ key, url: storage.publicUrl(key) })),
  };
}

async function listStores({ sourceType, status, serviceAreaId, vendorId, search, page, pageSize }) {
  const where = [];
  const params = [];
  // `?` in a condition becomes the next numbered parameter.
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (sourceType) add("s.source_type = ?", sourceType);
  if (status) add("s.status = ?", status);
  if (serviceAreaId) add("s.service_area_id = ?", serviceAreaId);
  if (vendorId) add("s.vendor_id = ?", vendorId);
  if (search) add("(s.name ILIKE ? OR s.phone ILIKE ?)", likePattern(search));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total FROM stores s ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${STORE_SELECT} ${whereSql} ORDER BY s.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(hydrateStore), total: (await totalQuery).rows[0].total };
}

async function findStoreById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM stores WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${STORE_SELECT} WHERE s.id = $1;`, [id]);
  return hydrateStore(result.rows[0]);
}

async function createStore(store, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO stores (source_type, vendor_id, service_area_id, name, phone, address_line, latitude, longitude)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id;
    `,
    [
      store.sourceType,
      store.vendorId || null,
      store.serviceAreaId,
      store.name,
      store.phone || null,
      store.addressLine,
      store.latitude ?? null,
      store.longitude ?? null,
    ]
  );
  return result.rows[0].id;
}

async function updateStore(id, changes, db = defaultDb) {
  const payload = { ...changes };
  if (payload.photoKeys !== undefined) {
    payload.photoKeys = JSON.stringify(payload.photoKeys);
  }
  return updateById(db, "stores", id, payload, {
    name: "name",
    phone: "phone",
    addressLine: "address_line",
    categoryName: "category_name",
    description: "description",
    town: "town",
    deliveryRadiusKm: "delivery_radius_km",
    temporarilyClosed: "temporarily_closed",
    temporaryCloseReason: "temporary_close_reason",
    photoKeys: "photo_keys",
    latitude: "latitude",
    longitude: "longitude",
    status: "status",
    isAcceptingOrders: "is_accepting_orders",
  });
}

async function listZones(storeId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT z.id, z.name, z.zone_type, z.delivery_mode, z.pincode, z.is_active
      FROM store_service_zones ssz
      JOIN zones z ON z.id = ssz.zone_id
      WHERE ssz.store_id = $1
      ORDER BY z.zone_type, z.name;
    `,
    [storeId]
  );
  return result.rows.map(toCamel);
}

async function replaceZones(storeId, zoneIds, db) {
  await db.query("DELETE FROM store_service_zones WHERE store_id = $1;", [storeId]);
  if (zoneIds.length) {
    await db.query(
      "INSERT INTO store_service_zones (store_id, zone_id) SELECT $1, UNNEST($2::uuid[]);",
      [storeId, zoneIds]
    );
  }
}

async function listHours(storeId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT day_of_week, TO_CHAR(opens_at, 'HH24:MI') AS opens_at, TO_CHAR(closes_at, 'HH24:MI') AS closes_at
      FROM store_hours WHERE store_id = $1 ORDER BY day_of_week;
    `,
    [storeId]
  );
  return result.rows.map(toCamel);
}

async function replaceHours(storeId, hours, db) {
  await db.query("DELETE FROM store_hours WHERE store_id = $1;", [storeId]);
  for (const day of hours) {
    await db.query(
      "INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at) VALUES ($1, $2, $3, $4);",
      [storeId, day.dayOfWeek, day.opensAt, day.closesAt]
    );
  }
}

module.exports = {
  listStores,
  findStoreById,
  createStore,
  updateStore,
  listZones,
  replaceZones,
  listHours,
  replaceHours,
};
