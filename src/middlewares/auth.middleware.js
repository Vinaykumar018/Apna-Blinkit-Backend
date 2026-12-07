const ApiError = require("../utils/ApiError");
const { verifyAccessToken } = require("../utils/jwt");
const authRepository = require("../modules/auth/auth.repository");

const UNAUTHORIZED = () => new ApiError(401, "Invalid or expired token", [], "UNAUTHORIZED");

/**
 * Verify the Bearer access token, then load the user through their session, so
 * that signing out, a password change or a deactivated account takes effect
 * at once instead of when the token expires. The role always comes from the
 * database. Sets req.user = { id, role, email, phone, sessionId, app }.
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return next(new ApiError(401, "Authorization token is required", [], "UNAUTHORIZED"));
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    return next(UNAUTHORIZED());
  }

  const user = await authRepository.findSessionUser(payload.sid, payload.sub);
  if (!user || !user.is_active) {
    return next(UNAUTHORIZED());
  }

  req.user = {
    id: user.id,
    role: user.role,
    email: user.email,
    phone: user.phone,
    sessionId: user.session_id,
    app: user.session_app,
  };
  return next();
}
authenticate.openapi = { auth: true };

/**
 * Restrict access to users with one of the allowed roles.
 */
function authorizeRoles(...allowedRoles) {
  const middleware = (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, "Access denied: insufficient permissions", [], "FORBIDDEN"));
    }
    return next();
  };
  middleware.openapi = { roles: allowedRoles };
  return middleware;
}

/** Shorthand: signed in and holding one of these roles. */
function requireRoles(...allowedRoles) {
  return [authenticate, authorizeRoles(...allowedRoles)];
}

module.exports = { authenticate, authorizeRoles, requireRoles };
