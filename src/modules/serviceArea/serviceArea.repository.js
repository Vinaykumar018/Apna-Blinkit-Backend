const { query } = require("../../config/db");
const { toCamel, slugify, updateById, likePattern } = require("../../utils/rows");

const defaultDb = { query };

const AREA_SELECT = `
  SELECT sa.id, sa.name, sa.slug, sa.state, sa.is_active, sa.created_at, sa.updated_at,
         (SELECT COUNT(*)::int FROM zones z WHERE z.service_area_id = sa.id) AS zone_count,
         (SELECT COUNT(*)::int FROM zones z WHERE z.service_area_id = sa.id AND z.is_active) AS active_zone_count,
         (SELECT COUNT(*)::int FROM stores s WHERE s.service_area_id = sa.id AND s.status = 'active') AS active_store_count
  FROM service_areas sa
`;

const ZONE_SELECT = `
  SELECT z.id, z.service_area_id, z.name, z.zone_type, z.delivery_mode, z.pincode, z.is_active,
         z.created_at, z.updated_at
  FROM zones z
`;

async function listAreas({ activeOnly = false } = {}) {
  const result = await query(
    `${AREA_SELECT} ${activeOnly ? "WHERE sa.is_active" : ""} ORDER BY sa.name;`
  );
  return result.rows.map(toCamel);
}

async function findAreaById(id, db = defaultDb) {
  const result = await db.query(`${AREA_SELECT} WHERE sa.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

/** Lock a service area row for the rest of the transaction. */
async function lockArea(id, db) {
  const result = await db.query("SELECT id FROM service_areas WHERE id = $1 FOR UPDATE;", [id]);
  return result.rowCount > 0;
}

async function createArea({ name, state }, db = defaultDb) {
  const result = await db.query(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, $3, FALSE) RETURNING id;`,
    [name, slugify(name), state]
  );
  return result.rows[0].id;
}

async function updateArea(id, changes, db = defaultDb) {
  return updateById(db, "service_areas", id, changes, {
    name: "name",
    state: "state",
    isActive: "is_active",
  });
}

async function listZones(serviceAreaId, { activeOnly = false } = {}) {
  const result = await query(
    `${ZONE_SELECT} WHERE z.service_area_id = $1 ${activeOnly ? "AND z.is_active" : ""} ORDER BY z.zone_type, z.name;`,
    [serviceAreaId]
  );
  return result.rows.map(toCamel);
}

/** Active zones of every active service area, for the customer app. */
async function listActiveZonesByArea() {
  const result = await query(
    `${ZONE_SELECT} JOIN service_areas sa ON sa.id = z.service_area_id
     WHERE z.is_active AND sa.is_active ORDER BY z.zone_type, z.name;`
  );
  return result.rows.map(toCamel);
}

/** Every zone with its town's name, for the admin panel's zone list. */
async function listAllZones({ serviceAreaId, zoneType, isActive, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (serviceAreaId) add("z.service_area_id = ?", serviceAreaId);
  if (zoneType) add("z.zone_type = ?", zoneType);
  if (isActive !== undefined) add("z.is_active = ?", isActive);
  if (search) add("(z.name ILIKE ? OR z.pincode ILIKE ? OR sa.name ILIKE ?)", likePattern(search));
  const from = "FROM zones z JOIN service_areas sa ON sa.id = z.service_area_id";
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total ${from} ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT z.id, z.service_area_id, sa.name AS service_area_name, z.name, z.zone_type,
             z.delivery_mode, z.pincode, z.is_active, z.created_at, z.updated_at
      ${from} ${whereSql}
      ORDER BY sa.name, z.zone_type, z.name
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findZoneById(id, db = defaultDb) {
  const result = await db.query(`${ZONE_SELECT} WHERE z.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function findZonesByIds(ids, db = defaultDb) {
  const result = await db.query(`${ZONE_SELECT} WHERE z.id = ANY($1::uuid[]);`, [ids]);
  return result.rows.map(toCamel);
}

async function createZone(serviceAreaId, zone, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, pincode, is_active)
      VALUES ($1, $2, $3, $4, $5, FALSE)
      RETURNING id;
    `,
    [serviceAreaId, zone.name, zone.zoneType, zone.deliveryMode, zone.pincode || null]
  );
  return result.rows[0].id;
}

async function updateZone(id, changes, db = defaultDb) {
  return updateById(db, "zones", id, changes, {
    name: "name",
    zoneType: "zone_type",
    deliveryMode: "delivery_mode",
    pincode: "pincode",
    isActive: "is_active",
  });
}

module.exports = {
  listAreas,
  findAreaById,
  lockArea,
  createArea,
  updateArea,
  listZones,
  listActiveZonesByArea,
  listAllZones,
  findZoneById,
  findZonesByIds,
  createZone,
  updateZone,
};
