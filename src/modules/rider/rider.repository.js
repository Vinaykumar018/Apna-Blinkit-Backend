const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");
const env = require("../../config/env");

const defaultDb = { query };

// A delivery partner is identified by their user id.
const RIDER_SELECT = `
  SELECT dp.user_id AS id, u.name, u.phone, u.email, u.is_active AS user_is_active,
         u.last_login_at, dp.service_area_id, sa.name AS service_area_name,
         dp.vehicle_type, dp.vehicle_number, dp.status, dp.is_online, dp.created_at, dp.updated_at,
         (SELECT COUNT(*)::int FROM delivery_tasks dt WHERE dt.rider_id = dp.user_id
           AND dt.status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')) AS active_delivery_tasks,
         ${env.delivery.maxActiveTasksPerRider}::int AS max_active_delivery_tasks
  FROM delivery_partners dp
  JOIN users u ON u.id = dp.user_id
  JOIN service_areas sa ON sa.id = dp.service_area_id
`;

async function createProfile({ userId, serviceAreaId, vehicleType, vehicleNumber }, db = defaultDb) {
  await db.query(
    `
      INSERT INTO delivery_partners (user_id, service_area_id, vehicle_type, vehicle_number)
      VALUES ($1, $2, $3, $4);
    `,
    [userId, serviceAreaId, vehicleType, vehicleNumber || null]
  );
}

async function findById(userId, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT user_id FROM delivery_partners WHERE user_id = $1 FOR UPDATE;", [userId]);
  const result = await db.query(`${RIDER_SELECT} WHERE dp.user_id = $1;`, [userId]);
  return toCamel(result.rows[0]);
}

async function list({ status, serviceAreaId, isOnline, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (status) add("dp.status = ?", status);
  if (serviceAreaId) add("dp.service_area_id = ?", serviceAreaId);
  if (isOnline !== undefined) add("dp.is_online = ?", isOnline);
  if (search) add("(u.name ILIKE ? OR u.phone ILIKE ? OR dp.vehicle_number ILIKE ?)", likePattern(search));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM delivery_partners dp JOIN users u ON u.id = dp.user_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${RIDER_SELECT} ${whereSql} ORDER BY dp.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function update(userId, { serviceAreaId, vehicleType, vehicleNumber }, db = defaultDb) {
  await db.query(
    `
      UPDATE delivery_partners SET
        service_area_id = COALESCE($2, service_area_id),
        vehicle_type = COALESCE($3, vehicle_type),
        vehicle_number = CASE WHEN $4::boolean THEN $5 ELSE vehicle_number END
      WHERE user_id = $1;
    `,
    [userId, serviceAreaId ?? null, vehicleType ?? null, vehicleNumber !== undefined, vehicleNumber ?? null]
  );
}

async function setStatus(userId, status, db) {
  // Leaving "active" also takes the rider offline (a database rule needs it).
  await db.query(
    `UPDATE delivery_partners SET status = $2::varchar, is_online = CASE WHEN $2::varchar = 'active' THEN is_online ELSE FALSE END WHERE user_id = $1;`,
    [userId, status]
  );
}

async function setOnline(userId, isOnline, db = defaultDb) {
  const result = await db.query(
    `UPDATE delivery_partners SET is_online = $2 WHERE user_id = $1 AND status = 'active' RETURNING user_id;`,
    [userId, isOnline]
  );
  return result.rowCount > 0;
}

module.exports = { createProfile, findById, list, update, setStatus, setOnline };
