const ApiError = require("../utils/ApiError");
const { verifyToken } = require("../utils/jwt");
const authRepository = require("../modules/auth/auth.repository");

/**
 * Verify the Bearer JWT, then load the user from the database so that a
 * deactivated account or a changed role takes effect immediately, instead of
 * only when the token expires. Attaches { id, role, email, phone } to req.user.
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return next(new ApiError(401, "Authorization token is required"));
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    return next(new ApiError(401, "Invalid or expired token"));
  }

  const user = await authRepository.findUserById(payload.id);
  if (!user || !user.is_active) {
    return next(new ApiError(401, "Invalid or expired token"));
  }

  req.user = { id: user.id, role: user.role, email: user.email, phone: user.phone };
  return next();
}

/**
 * Restrict access to users with one of the allowed roles.
 */
function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, "Access denied: insufficient permissions"));
    }
    return next();
  };
}

/** Shorthand: signed in and holding one of these roles. */
function requireRoles(...allowedRoles) {
  return [authenticate, authorizeRoles(...allowedRoles)];
}

module.exports = { authenticate, authorizeRoles, requireRoles };
