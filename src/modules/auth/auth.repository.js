const { query } = require("../../config/db");
const { isUuid } = require("../../utils/validation");

async function findUserByPhone(phone) {
  const result = await query("SELECT * FROM users WHERE phone = $1 LIMIT 1", [phone]);
  return result.rows[0] || null;
}

async function findUserByEmail(email) {
  if (!email) return null;
  const result = await query("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email]);
  return result.rows[0] || null;
}

async function findUserByIdentifier({ email, phone }) {
  if (email) return findUserByEmail(email);
  if (phone) return findUserByPhone(phone);
  return null;
}

async function findUserById(id, db = { query }) {
  // Tokens issued before the UUID migration carry numeric ids: no such user.
  if (!isUuid(id)) return null;
  const result = await db.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
  return result.rows[0] || null;
}

async function createUser({ name, email = null, phone, passwordHash, role, isActive = true }) {
  const result = await query(
    `
      INSERT INTO users (name, email, phone, password_hash, role, is_active)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, name, email, phone, role, is_active, created_at;
    `,
    [
      name.trim(),
      email ? email.trim().toLowerCase() : null,
      phone.trim(),
      passwordHash,
      role,
      isActive,
    ]
  );
  return result.rows[0];
}

/** Turn sign-in on or off for an account (used when approving or suspending). */
async function setUserActive(id, isActive, db = { query }) {
  await db.query("UPDATE users SET is_active = $2 WHERE id = $1;", [id, isActive]);
}

module.exports = {
  setUserActive,
  findUserByPhone,
  findUserByEmail,
  findUserByIdentifier,
  findUserById,
  createUser,
};
