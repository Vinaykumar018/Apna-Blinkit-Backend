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

/** Short-lived token proving phone ownership during OTP-first vendor registration/resubmit. */
function signOnboardingToken({ phone, kind, userId = null, vendorId = null }, { expiresIn = "30m" } = {}) {
  return jwt.sign({ type: "onboarding", kind, phone, userId, vendorId }, env.jwtSecret, {
    expiresIn,
    algorithm: "HS256",
  });
}

function verifyOnboardingToken(token) {
  const decoded = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
  if (!decoded || decoded.type !== "onboarding") {
    throw new Error("Invalid onboarding token");
  }
  return decoded;
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  accessTokenLifetimeSeconds,
  signOnboardingToken,
  verifyOnboardingToken,
};
