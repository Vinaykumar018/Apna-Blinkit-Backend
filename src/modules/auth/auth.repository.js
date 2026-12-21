const { query } = require("../../config/db");
const { isUuid } = require("../../utils/validation");

const defaultDb = { query };

// ---------------------------------------------------------------- users

async function findUserByPhone(phone, db = defaultDb) {
  const result = await db.query("SELECT * FROM users WHERE phone = $1 LIMIT 1", [phone]);
  return result.rows[0] || null;
}

async function findUserByEmail(email, db = defaultDb) {
  if (!email) return null;
  const result = await db.query("SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email]);
  return result.rows[0] || null;
}

async function findUserByIdentifier({ email, phone }) {
  if (email) return findUserByEmail(email);
  if (phone) return findUserByPhone(phone);
  return null;
}

async function findUserById(id, db = defaultDb) {
  // Tokens issued before the UUID migration carry numeric ids: no such user.
  if (!isUuid(id)) return null;
  const result = await db.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [id]);
  return result.rows[0] || null;
}

async function createUser({ name, email = null, phone, passwordHash, role, isActive = true }, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO users (name, email, phone, password_hash, role, is_active, password_changed_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      RETURNING *;
    `,
    [name.trim(), email ? email.trim().toLowerCase() : null, phone, passwordHash, role, isActive]
  );
  return result.rows[0];
}

async function updateProfile(id, { name, email }, db = defaultDb) {
  const result = await db.query(
    `
      UPDATE users SET name = COALESCE($2, name), email = CASE WHEN $3::boolean THEN $4 ELSE email END
      WHERE id = $1 RETURNING *;
    `,
    [id, name ?? null, email !== undefined, email ?? null]
  );
  return result.rows[0] || null;
}

async function updatePreferences(id, { preferredLanguage, notificationsEnabled }, db = defaultDb) {
  const result = await db.query(
    `
      UPDATE users
      SET preferred_language = COALESCE($2, preferred_language),
          notifications_enabled = COALESCE($3, notifications_enabled)
      WHERE id = $1 RETURNING *;
    `,
    [id, preferredLanguage ?? null, notificationsEnabled ?? null]
  );
  return result.rows[0] || null;
}

async function setPassword(id, passwordHash, db = defaultDb) {
  await db.query("UPDATE users SET password_hash = $2, password_changed_at = NOW() WHERE id = $1;", [id, passwordHash]);
}

async function markPhoneVerified(id, db = defaultDb) {
  await db.query("UPDATE users SET phone_verified_at = COALESCE(phone_verified_at, NOW()) WHERE id = $1;", [id]);
}

async function touchLastLogin(id, db = defaultDb) {
  await db.query("UPDATE users SET last_login_at = NOW() WHERE id = $1;", [id]);
}

/**
 * Turn sign-in on or off for an account (approval, suspension). Turning it
 * off also signs the account out everywhere.
 */
async function setUserActive(id, isActive, db = defaultDb) {
  await db.query("UPDATE users SET is_active = $2 WHERE id = $1;", [id, isActive]);
  if (!isActive) await revokeAllSessions(id, "account_disabled", db);
}

// ---------------------------------------------------------------- sessions

async function createSession({ userId, refreshTokenHash, app, userAgent, ipAddress, expiresAt }, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO auth_sessions (user_id, refresh_token_hash, app, user_agent, ip_address, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id;
    `,
    [userId, refreshTokenHash, app, userAgent, ipAddress, expiresAt]
  );
  return result.rows[0].id;
}

/** The signed-in user behind an access token, if the session is still valid. */
async function findSessionUser(sessionId, userId) {
  if (!isUuid(sessionId) || !isUuid(userId)) return null;
  const result = await query(
    `
      SELECT u.*, s.id AS session_id, s.app AS session_app
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.expires_at > NOW()
      LIMIT 1;
    `,
    [sessionId, userId]
  );
  return result.rows[0] || null;
}

/** Find a session by its current or previous refresh token hash, locked for update. */
async function findSessionByTokenHash(hash, db) {
  const result = await db.query(
    `
      SELECT s.*, (s.refresh_token_hash = $1) AS is_current
      FROM auth_sessions s
      WHERE s.refresh_token_hash = $1 OR s.previous_token_hash = $1
      LIMIT 1
      FOR UPDATE;
    `,
    [hash]
  );
  return result.rows[0] || null;
}

async function rotateSessionToken(sessionId, newHash, oldHash, db) {
  await db.query(
    `
      UPDATE auth_sessions
      SET refresh_token_hash = $2, previous_token_hash = $3, last_used_at = NOW()
      WHERE id = $1;
    `,
    [sessionId, newHash, oldHash]
  );
}

async function revokeSession(sessionId, reason, db = defaultDb, { userId } = {}) {
  const params = [sessionId, reason];
  let sql = "UPDATE auth_sessions SET revoked_at = NOW(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL";
  if (userId) {
    params.push(userId);
    sql += " AND user_id = $3";
  }
  const result = await db.query(`${sql};`, params);
  return result.rowCount > 0;
}

async function revokeAllSessions(userId, reason, db = defaultDb, { exceptSessionId = null } = {}) {
  const result = await db.query(
    `
      UPDATE auth_sessions SET revoked_at = NOW(), revoked_reason = $2
      WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid);
    `,
    [userId, reason, exceptSessionId]
  );
  return result.rowCount;
}

async function listActiveSessions(userId) {
  const result = await query(
    `
      SELECT id, app, user_agent, ip_address, created_at, last_used_at, expires_at
      FROM auth_sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
      ORDER BY last_used_at DESC;
    `,
    [userId]
  );
  return result.rows;
}

// ---------------------------------------------------------------- one-time codes

/** Codes sent to this phone for this purpose in the last `minutes`. */
async function countRecentOtps(phone, purpose, minutes, db = defaultDb) {
  const result = await db.query(
    `
      SELECT COUNT(*)::int AS total,
             COALESCE(MAX(created_at) > NOW() - INTERVAL '60 seconds', FALSE) AS sent_last_minute
      FROM otp_codes
      WHERE phone = $1 AND purpose = $2 AND created_at > NOW() - ($3 || ' minutes')::interval;
    `,
    [phone, purpose, String(minutes)]
  );
  return result.rows[0];
}

async function createOtp({ phone, purpose, codeHash, ttlMinutes }, db = defaultDb) {
  // A new code replaces any unused earlier one.
  await db.query(
    "UPDATE otp_codes SET consumed_at = NOW() WHERE phone = $1 AND purpose = $2 AND consumed_at IS NULL;",
    [phone, purpose]
  );
  await db.query(
    `
      INSERT INTO otp_codes (phone, purpose, code_hash, expires_at)
      VALUES ($1, $2, $3, NOW() + ($4 || ' minutes')::interval);
    `,
    [phone, purpose, codeHash, String(ttlMinutes)]
  );
}

async function findLiveOtp(phone, purpose, db) {
  const result = await db.query(
    `
      SELECT * FROM otp_codes
      WHERE phone = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > NOW()
      ORDER BY created_at DESC LIMIT 1
      FOR UPDATE;
    `,
    [phone, purpose]
  );
  return result.rows[0] || null;
}

async function recordOtpAttempt(id, consumed, db) {
  await db.query(
    `UPDATE otp_codes SET attempts = attempts + 1, consumed_at = CASE WHEN $2 THEN NOW() ELSE consumed_at END WHERE id = $1;`,
    [id, consumed]
  );
}

module.exports = {
  findUserByPhone,
  findUserByEmail,
  findUserByIdentifier,
  findUserById,
  createUser,
  updateProfile,
  updatePreferences,
  setPassword,
  markPhoneVerified,
  touchLastLogin,
  setUserActive,
  createSession,
  findSessionUser,
  findSessionByTokenHash,
  rotateSessionToken,
  revokeSession,
  revokeAllSessions,
  listActiveSessions,
  countRecentOtps,
  createOtp,
  findLiveOtp,
  recordOtpAttempt,
};
