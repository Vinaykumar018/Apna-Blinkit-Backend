/**
 * Sign-in sessions: a short-lived access token (JWT) plus a long-lived refresh
 * token. Only a hash of the refresh token is stored. Every refresh replaces the
 * refresh token; if an old one is presented again it has been copied, so the
 * whole session is revoked.
 *
 * Client rule: refresh one request at a time and always keep the newest
 * refresh token, or the session will be signed out as a precaution.
 */
const crypto = require("crypto");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const { signAccessToken, accessTokenLifetimeSeconds } = require("../../utils/jwt");
const authRepository = require("./auth.repository");

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function newRefreshToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function tokensFor(user, sessionId, refreshToken) {
  return {
    tokenType: "Bearer",
    accessToken: signAccessToken({ userId: user.id, sessionId, role: user.role }),
    expiresIn: accessTokenLifetimeSeconds(),
    refreshToken,
  };
}

function clientInfo(req) {
  return {
    userAgent: (req.get("user-agent") || "").slice(0, 300) || null,
    ipAddress: (req.ip || "").slice(0, 64) || null,
  };
}

/** Start a session for a user who has just proved who they are. */
async function startSession(user, app, req, db) {
  const refreshToken = newRefreshToken();
  const expiresAt = new Date(Date.now() + env.refreshTokenDays * 24 * 60 * 60 * 1000);
  const sessionId = await authRepository.createSession(
    { userId: user.id, refreshTokenHash: hashToken(refreshToken), app, expiresAt, ...clientInfo(req) },
    db
  );
  await authRepository.touchLastLogin(user.id, db);
  return tokensFor(user, sessionId, refreshToken);
}

const INVALID_REFRESH = () => new ApiError(401, "Please sign in again", [], "INVALID_REFRESH_TOKEN");

/** Swap a refresh token for a new access token and a new refresh token. */
async function refresh(refreshToken) {
  const hash = hashToken(refreshToken);
  const outcome = await withTransaction(async (db) => {
    const session = await authRepository.findSessionByTokenHash(hash, db);
    if (!session || session.revoked_at || new Date(session.expires_at) <= new Date()) {
      return { error: INVALID_REFRESH() };
    }
    if (!session.is_current) {
      // An old refresh token came back: someone may have copied it.
      await authRepository.revokeSession(session.id, "refresh_token_reused", db);
      return { error: INVALID_REFRESH() };
    }
    const user = await authRepository.findUserById(session.user_id, db);
    if (!user || !user.is_active) {
      await authRepository.revokeSession(session.id, "account_disabled", db);
      return { error: INVALID_REFRESH() };
    }
    const nextToken = newRefreshToken();
    await authRepository.rotateSessionToken(session.id, hashToken(nextToken), hash, db);
    return { tokens: tokensFor(user, session.id, nextToken) };
  });
  // Thrown after the transaction so that a revocation above is saved.
  if (outcome.error) throw outcome.error;
  return outcome.tokens;
}

module.exports = { startSession, refresh, hashToken };
