const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");
const env = require("../../config/env");

const defaultDb = { query };

// A delivery partner is identified by their user id.
const RIDER_SELECT = `
  SELECT dp.user_id AS id, u.name, u.phone, u.email, u.is_active AS user_is_active,
         u.last_login_at, dp.service_area_id, sa.name AS service_area_name,
         dp.vehicle_type, dp.vehicle_number, dp.vehicle_model, dp.vehicle_color,
         dp.address_line, dp.city, dp.pincode,
         dp.profile_photo_key, dp.identity_doc_key, dp.licence_doc_key, dp.rc_doc_key,
         dp.bank_account_holder, dp.bank_account_number, dp.ifsc_code, dp.bank_name, dp.bank_verified,
         dp.status, dp.is_online, dp.submitted_at, dp.rejection_reason,
         dp.created_at, dp.updated_at, dp.last_seen_at,
         -- D-035: the rider app called the server recently, so the rider can be reached.
         COALESCE(dp.last_seen_at >= NOW() - make_interval(mins => ${env.delivery.riderSeenMinutes}), FALSE) AS app_open,
         (SELECT COUNT(*)::int FROM delivery_tasks dt WHERE dt.rider_id = dp.user_id
           AND dt.status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')) AS active_delivery_tasks,
         ${env.delivery.maxActiveTasksPerRider}::int AS max_active_delivery_tasks
  FROM delivery_partners dp
  JOIN users u ON u.id = dp.user_id
  JOIN service_areas sa ON sa.id = dp.service_area_id
`;

async function createProfile(
  {
    userId,
    serviceAreaId,
    vehicleType,
    vehicleNumber = null,
    addressLine = null,
    city = null,
    pincode = null,
    profilePhotoKey = null,
    identityDocKey = null,
    licenceDocKey = null,
    rcDocKey = null,
    bankAccountHolder = null,
    bankAccountNumber = null,
    ifscCode = null,
    bankName = null,
    submittedAt = new Date(),
  },
  db = defaultDb
) {
  await db.query(
    `
      INSERT INTO delivery_partners (
        user_id, service_area_id, vehicle_type, vehicle_number,
        address_line, city, pincode,
        profile_photo_key, identity_doc_key, licence_doc_key, rc_doc_key,
        bank_account_holder, bank_account_number, ifsc_code, bank_name,
        submitted_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16);
    `,
    [
      userId,
      serviceAreaId,
      vehicleType,
      vehicleNumber || null,
      addressLine || null,
      city || null,
      pincode || null,
      profilePhotoKey || null,
      identityDocKey || null,
      licenceDocKey || null,
      rcDocKey || null,
      bankAccountHolder || null,
      bankAccountNumber || null,
      ifscCode || null,
      bankName || null,
      submittedAt,
    ]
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

async function update(userId, changes, db = defaultDb) {
  const fields = {
    serviceAreaId: "service_area_id",
    vehicleType: "vehicle_type",
    vehicleNumber: "vehicle_number",
    vehicleModel: "vehicle_model",
    vehicleColor: "vehicle_color",
    addressLine: "address_line",
    city: "city",
    pincode: "pincode",
    profilePhotoKey: "profile_photo_key",
    identityDocKey: "identity_doc_key",
    licenceDocKey: "licence_doc_key",
    rcDocKey: "rc_doc_key",
    bankAccountHolder: "bank_account_holder",
    bankAccountNumber: "bank_account_number",
    ifscCode: "ifsc_code",
    bankName: "bank_name",
    bankVerified: "bank_verified",
    status: "status",
    rejectionReason: "rejection_reason",
    submittedAt: "submitted_at",
  };
  const assignments = [];
  const params = [userId];
  for (const [key, column] of Object.entries(fields)) {
    if (changes[key] !== undefined) {
      params.push(changes[key]);
      assignments.push(`${column} = $${params.length}`);
    }
  }
  if (!assignments.length) return;
  await db.query(`UPDATE delivery_partners SET ${assignments.join(", ")} WHERE user_id = $1;`, params);
}

async function setStatus(userId, status, db, reason = null) {
  // Leaving "active" also takes the rider offline (a database rule needs it).
  await db.query(
    `
      UPDATE delivery_partners SET
        status = $2::varchar,
        is_online = CASE WHEN $2::varchar = 'active' THEN is_online ELSE FALSE END,
        rejection_reason = CASE WHEN $2::varchar = 'rejected' THEN $3 ELSE NULL END
      WHERE user_id = $1;
    `,
    [userId, status, reason]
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
