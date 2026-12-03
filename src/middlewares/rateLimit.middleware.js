const { rateLimit } = require("express-rate-limit");

/** A per-IP limit that answers in the standard error envelope. */
function limiter(limit, windowMinutes) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        message: "Too many attempts. Please wait a few minutes and try again.",
        data: null,
        error: { code: "TOO_MANY_REQUESTS", message: "Too many attempts." },
      });
    },
  });
}

// Slows down password and code guessing.
const authLimiter = limiter(10, 15); // sign-in, password and code checks
const registerLimiter = limiter(10, 60); // new accounts
const otpLimiter = limiter(5, 15); // sending SMS codes (they cost money)
const refreshLimiter = limiter(120, 15); // token renewal by apps

module.exports = { authLimiter, registerLimiter, otpLimiter, refreshLimiter };
