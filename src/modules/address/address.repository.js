const { query } = require("../../config/db");
const { toCamel, updateById } = require("../../utils/rows");

const defaultDb = { query };

// An address is serviceable when its zone and the zone's town are both switched on.
const ADDRESS_SELECT = `
  SELECT a.id, a.user_id, a.label, a.recipient_name, a.phone, a.address_line, a.landmark,
         a.latitude::float8 AS latitude, a.longitude::float8 AS longitude, a.is_default,
         a.zone_id, z.name AS zone_name, z.zone_type, z.delivery_mode,
         z.service_area_id, sa.name AS service_area_name,
         COALESCE(z.is_active AND sa.is_active, FALSE) AS is_serviceable,
         a.created_at, a.updated_at
  FROM customer_addresses a
  LEFT JOIN zones z ON z.id = a.zone_id
  LEFT JOIN service_areas sa ON sa.id = z.service_area_id
`;

async function listForUser(userId, db = defaultDb) {
  const result = await db.query(
    `${ADDRESS_SELECT} WHERE a.user_id = $1 ORDER BY a.is_default DESC, a.created_at DESC;`,
    [userId]
  );
  return result.rows.map(toCamel);
}

/** One address, only if it belongs to this user. */
async function findOwn(userId, id, db = defaultDb) {
  const result = await db.query(`${ADDRESS_SELECT} WHERE a.id = $1 AND a.user_id = $2;`, [id, userId]);
  return toCamel(result.rows[0]);
}

/** Lock the user's address book so "only one default" stays true under parallel requests. */
async function lockUser(userId, db) {
  await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE;", [userId]);
}

async function countForUser(userId, db = defaultDb) {
  const result = await db.query("SELECT COUNT(*)::int AS total FROM customer_addresses WHERE user_id = $1;", [userId]);
  return result.rows[0].total;
}

async function create(userId, address, db) {
  const result = await db.query(
    `
      INSERT INTO customer_addresses
        (user_id, label, recipient_name, phone, address_line, landmark, zone_id, latitude, longitude, is_default)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id;
    `,
    [
      userId,
      address.label ?? null,
      address.recipientName,
      address.phone,
      address.addressLine,
      address.landmark ?? null,
      address.zoneId,
      address.latitude ?? null,
      address.longitude ?? null,
      address.isDefault,
    ]
  );
  return result.rows[0].id;
}

async function update(id, changes, db) {
  return updateById(db, "customer_addresses", id, changes, {
    label: "label",
    recipientName: "recipient_name",
    phone: "phone",
    addressLine: "address_line",
    landmark: "landmark",
    zoneId: "zone_id",
    latitude: "latitude",
    longitude: "longitude",
  });
}

async function clearDefault(userId, db) {
  await db.query("UPDATE customer_addresses SET is_default = FALSE WHERE user_id = $1 AND is_default;", [userId]);
}

async function setDefault(id, db) {
  await db.query("UPDATE customer_addresses SET is_default = TRUE WHERE id = $1;", [id]);
}

async function remove(id, db) {
  await db.query("DELETE FROM customer_addresses WHERE id = $1;", [id]);
}

/** After the default is deleted, the most recently added address takes over. */
async function promoteNewest(userId, db) {
  await db.query(
    `
      UPDATE customer_addresses SET is_default = TRUE
      WHERE id = (SELECT id FROM customer_addresses WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1);
    `,
    [userId]
  );
}

module.exports = {
  listForUser,
  findOwn,
  lockUser,
  countForUser,
  create,
  update,
  clearDefault,
  setDefault,
  remove,
  promoteNewest,
};
