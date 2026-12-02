const ApiError = require("../utils/ApiError");
const { verifyToken } = require("../utils/jwt");

/**
 * Verify Bearer JWT and attach decoded user payload to req.user.
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return next(new ApiError(401, "Authorization token is required"));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new ApiError(401, "Authorization token is required"));
  }

  try {
    req.user = verifyToken(token);
    return next();
  } catch (err) {
    return next(new ApiError(401, "Invalid or expired token"));
  }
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

module.exports = { authenticate, authorizeRoles };
