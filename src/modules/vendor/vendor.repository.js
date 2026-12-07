const { query } = require("../../config/db");
const { toCamel, likePattern, updateById } = require("../../utils/rows");

const defaultDb = { query };

const VENDOR_SELECT = `
  SELECT v.id, v.user_id, v.business_name, v.owner_name, v.phone, v.email, v.gstin, v.status,
         v.created_at, v.updated_at,
         u.name AS user_name, u.phone AS user_phone, u.is_active AS user_is_active,
         (SELECT COUNT(*)::int FROM stores s WHERE s.vendor_id = v.id) AS store_count
  FROM vendors v
  LEFT JOIN users u ON u.id = v.user_id
`;

async function listVendors({ status, search, page, pageSize }) {
  const where = [];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`v.status = $${params.length}`);
  }
  if (search) {
    params.push(likePattern(search));
    where.push(`(v.business_name ILIKE $${params.length} OR v.owner_name ILIKE $${params.length} OR v.phone ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total FROM vendors v ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${VENDOR_SELECT} ${whereSql} ORDER BY v.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findVendorById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM vendors WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${VENDOR_SELECT} WHERE v.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function findVendorByUserId(userId, db = defaultDb) {
  const result = await db.query(`${VENDOR_SELECT} WHERE v.user_id = $1;`, [userId]);
  return toCamel(result.rows[0]);
}

async function createVendor(vendor, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO vendors (user_id, business_name, owner_name, phone, email, gstin, status)
      VALUES ($1, $2, $3, $4, $5, $6, 'pending')
      RETURNING id;
    `,
    [
      vendor.userId || null,
      vendor.businessName,
      vendor.ownerName,
      vendor.phone,
      vendor.email || null,
      vendor.gstin || null,
    ]
  );
  return result.rows[0].id;
}

async function updateVendor(id, changes, db = defaultDb) {
  return updateById(db, "vendors", id, changes, {
    userId: "user_id",
    businessName: "business_name",
    ownerName: "owner_name",
    phone: "phone",
    email: "email",
    gstin: "gstin",
    status: "status",
  });
}

/** A suspended vendor's stores stop taking orders straight away. */
async function stopVendorStoresAccepting(vendorId, db) {
  await db.query("UPDATE stores SET is_accepting_orders = FALSE WHERE vendor_id = $1 AND is_accepting_orders;", [
    vendorId,
  ]);
}

module.exports = {
  listVendors,
  findVendorById,
  findVendorByUserId,
  createVendor,
  updateVendor,
  stopVendorStoresAccepting,
};
