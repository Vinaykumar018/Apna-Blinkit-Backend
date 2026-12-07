const jwt = require("jsonwebtoken");
const env = require("../config/env");

/**
 * Short-lived access token. `sub` is the user id and `sid` the session, so
 * signing out (revoking the session) stops the token at once.
 */
function signAccessToken({ userId, sessionId, role }) {
  return jwt.sign({ sid: sessionId, role }, env.jwtSecret, {
    subject: String(userId),
    expiresIn: env.accessTokenTtl,
    algorithm: "HS256",
  });
}

function verifyAccessToken(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
}

/** Seconds until a freshly signed access token expires (for the client). */
function accessTokenLifetimeSeconds() {
  const decoded = jwt.decode(signAccessToken({ userId: "x", sessionId: "x", role: "x" }));
  return decoded.exp - decoded.iat;
}

module.exports = { signAccessToken, verifyAccessToken, accessTokenLifetimeSeconds };
