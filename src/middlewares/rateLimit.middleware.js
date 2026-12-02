const { rateLimit } = require("express-rate-limit");

/**
 * Slows down password guessing on login and sign-up endpoints:
 * at most 10 attempts per IP address every 15 minutes.
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: "Too many attempts. Please wait a few minutes and try again.",
      error: { code: "TOO_MANY_REQUESTS", message: "Too many attempts." },
    });
  },
});

module.exports = { authLimiter };
