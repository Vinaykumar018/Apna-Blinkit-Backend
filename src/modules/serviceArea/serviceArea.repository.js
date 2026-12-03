const { query } = require("../../config/db");
const { toCamel, slugify, updateById } = require("../../utils/rows");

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
  findZoneById,
  findZonesByIds,
  createZone,
  updateZone,
};
