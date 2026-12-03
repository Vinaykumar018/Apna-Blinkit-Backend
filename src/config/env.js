const dotenv = require("dotenv");

dotenv.config({ quiet: true });

const EXAMPLE_JWT_SECRET = "change-this-secret";
const EXAMPLE_ADMIN_PASSWORD = "change-this-password";

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  corsOrigin: process.env.CORS_ORIGIN || "*",
  databaseUrl: process.env.DATABASE_URL || "",
  // No fallback: a missing secret must stop the server, not silently use a known value.
  jwtSecret: process.env.JWT_SECRET || "",
  // Short-lived access token; the app renews it with the refresh token.
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || "15m",
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS) || 30,
  otp: {
    // The SMS provider is not chosen yet (docs D-020), so OTP is off by default.
    // "console" prints codes in the server log: for development only.
    provider: process.env.OTP_PROVIDER || "disabled",
    ttlMinutes: Number(process.env.OTP_TTL_MINUTES) || 5,
    maxAttempts: Number(process.env.OTP_MAX_ATTEMPTS) || 5,
  },
  adminSeed: {
    name: process.env.ADMIN_NAME || "Super Admin",
    email: process.env.ADMIN_EMAIL || "admin@apnablinkit.com",
    phone: process.env.ADMIN_PHONE || "9999999999",
    password: process.env.ADMIN_PASSWORD || "",
  },
};

/**
 * Returns a list of configuration problems. Call it before starting the server
 * or running the seeder, and stop if it is not empty. Values are never echoed,
 * because they may be secrets.
 */
function getEnvProblems({ forSeeder = false } = {}) {
  const problems = [];
  const isProduction = env.nodeEnv === "production";

  if (!env.databaseUrl) problems.push("DATABASE_URL is required.");
  if (!env.jwtSecret) problems.push("JWT_SECRET is required.");
  if (!["disabled", "console"].includes(env.otp.provider)) {
    problems.push("OTP_PROVIDER must be 'disabled' or 'console' until an SMS provider is integrated.");
  }

  if (isProduction) {
    if (env.jwtSecret === EXAMPLE_JWT_SECRET || env.jwtSecret.length < 32) {
      problems.push("JWT_SECRET must be a random value of at least 32 characters in production.");
    }
    if (env.otp.provider === "console") {
      problems.push("OTP_PROVIDER=console prints codes in the log and must not be used in production.");
    }
    if (env.corsOrigin === "*") {
      problems.push("CORS_ORIGIN must list the allowed origins in production, not '*'.");
    }
  }

  if (forSeeder) {
    if (!env.adminSeed.password) {
      problems.push("ADMIN_PASSWORD is required to seed the Super Admin.");
    } else if (
      isProduction &&
      (env.adminSeed.password === EXAMPLE_ADMIN_PASSWORD || env.adminSeed.password.length < 12)
    ) {
      problems.push("ADMIN_PASSWORD must be a strong password of at least 12 characters in production.");
    }
  }

  return problems;
}

/** Throws with every problem listed, so the process can exit with a clear message. */
function assertValidEnv(options) {
  const problems = getEnvProblems(options);
  if (problems.length > 0) {
    throw new Error(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
  }
}

module.exports = env;
module.exports.getEnvProblems = getEnvProblems;
module.exports.assertValidEnv = assertValidEnv;
