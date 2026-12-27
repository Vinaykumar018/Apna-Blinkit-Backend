const dotenv = require("dotenv");

dotenv.config({ quiet: true });

/** "1500" -> 1500; unset or empty -> null. */
function optionalInt(value) {
  if (value === undefined || value.trim() === "") return null;
  return Number(value);
}

const EXAMPLE_JWT_SECRET = "change-this-secret";
const EXAMPLE_ADMIN_PASSWORD = "change-this-password";

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  corsOrigin: process.env.CORS_ORIGIN || "*",
  databaseUrl: process.env.DATABASE_URL || "",
  databaseSslCaFile: process.env.DATABASE_SSL_CA_FILE || "",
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
  // Where catalogue pictures are kept (src/services/storage).
  storage: {
    // disabled | supabase | memory (tests only)
    driver: process.env.STORAGE_DRIVER || "disabled",
    supabase: {
      url: process.env.SUPABASE_URL || "",
      // Prefer current opaque secret keys; keep the legacy JWT key for migration compatibility.
      apiKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "",
      bucket: process.env.SUPABASE_STORAGE_BUCKET || "",
    },
  },
  images: {
    // Technical upload limits, not business rules; change them in .env.
    maxBytes: Number(process.env.IMAGE_MAX_BYTES) || 5 * 1024 * 1024,
    maxPerProduct: Number(process.env.IMAGE_MAX_PER_PRODUCT) || 8,
  },
  // Ordering (Phase 3). Business values that are still pending stay unset, and
  // ordering stays off until they are decided and put in .env.
  orders: {
    // COD is the only supported method until online payment is integrated.
    paymentMethods: (process.env.ORDER_PAYMENT_METHODS || "")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
    // One delivery fee per checkout (D-030); the amount is D-013. Unset = ordering off.
    deliveryFeePaise: optionalInt(process.env.DELIVERY_FEE_PAISE),
    // Minimum items total per checkout (D-014). Unset = no minimum.
    minOrderPaise: optionalInt(process.env.MIN_ORDER_PAISE),
    // At most this many shops in one checkout (D-030: 3–4, starting at 4).
    maxShopsPerCheckout: Number(process.env.MAX_SHOPS_PER_CHECKOUT) || 4,
    // Technical limit on one cart line, not a business rule.
    maxQuantityPerItem: Number(process.env.MAX_QUANTITY_PER_ITEM) || 50,
    acceptanceExpiryMinutes: optionalInt(process.env.ORDER_ACCEPTANCE_EXPIRY_MINUTES) ?? 15,
  },
  // Delivery completion proof. Per-checkout codes are derived and verified with this stable secret.
  delivery: {
    // per_order | static (local compatibility only) | disabled
    otpMode: process.env.DELIVERY_OTP_MODE || "per_order",
    otpSecret: process.env.DELIVERY_OTP_SECRET || process.env.JWT_SECRET || "",
    staticOtp: process.env.DELIVERY_STATIC_OTP || "1234",
    otpMaxAttempts: Number(process.env.DELIVERY_OTP_MAX_ATTEMPTS) || 5,
    otpLockMinutes: Number(process.env.DELIVERY_OTP_LOCK_MINUTES) || 15,
    // Only assignments a rider has not accepted are eligible for manual recovery.
    assignmentTimeoutMinutes: optionalInt(process.env.DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES) ?? 5,
    // Pilot safety limit until rider capacity is proven in operations.
    maxActiveTasksPerRider: optionalInt(process.env.MAX_ACTIVE_DELIVERIES_PER_RIDER) ?? 1,
    // D-035: assign packed orders to the longest-idle free rider. Off unless set to "true".
    autoDispatch: process.env.AUTO_DISPATCH === "true",
    autoDispatchIntervalSeconds: optionalInt(process.env.AUTO_DISPATCH_INTERVAL_SECONDS) ?? 30,
    // A rider counts as reachable for automatic dispatch if their app called the server this recently.
    riderSeenMinutes: optionalInt(process.env.RIDER_SEEN_MINUTES) ?? 3,
  },
  push: {
    provider: process.env.PUSH_PROVIDER || "disabled",
    expoAccessToken: process.env.EXPO_PUSH_ACCESS_TOKEN || "",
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
  if (
    env.databaseSslCaFile &&
    !require("node:fs").existsSync(require("node:path").resolve(__dirname, "../..", env.databaseSslCaFile))
  ) {
    problems.push("DATABASE_SSL_CA_FILE must point to a readable CA certificate file.");
  }
  if (!env.jwtSecret) problems.push("JWT_SECRET is required.");
  if (!["disabled", "expo"].includes(env.push.provider)) {
    problems.push("PUSH_PROVIDER must be 'disabled' or 'expo'.");
  }
  if (!["disabled", "console"].includes(env.otp.provider)) {
    problems.push("OTP_PROVIDER must be 'disabled' or 'console' until an SMS provider is integrated.");
  }

  if (!["disabled", "supabase", "memory"].includes(env.storage.driver)) {
    problems.push("STORAGE_DRIVER must be 'disabled', 'supabase' or 'memory'.");
  }
  if (env.storage.driver === "supabase") {
    const { url, apiKey, bucket } = env.storage.supabase;
    if (!/^https:\/\/\S+$/.test(url)) problems.push("SUPABASE_URL must be the project's https URL when STORAGE_DRIVER=supabase.");
    if (!apiKey) problems.push("SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) is required when STORAGE_DRIVER=supabase.");
    if (!bucket) problems.push("SUPABASE_STORAGE_BUCKET is required when STORAGE_DRIVER=supabase.");
  }

  const { paymentMethods, deliveryFeePaise, minOrderPaise, maxShopsPerCheckout } = env.orders;
  if (paymentMethods.some((m) => m !== "cod")) {
    problems.push("ORDER_PAYMENT_METHODS may only list 'cod' until online payment is integrated.");
  }
  for (const [name, value] of [["DELIVERY_FEE_PAISE", deliveryFeePaise], ["MIN_ORDER_PAISE", minOrderPaise]]) {
    if (value !== null && !(Number.isInteger(value) && value >= 0)) {
      problems.push(`${name} must be a whole number of paise (₹15 = 1500).`);
    }
  }
  if (!(Number.isInteger(maxShopsPerCheckout) && maxShopsPerCheckout >= 1)) {
    problems.push("MAX_SHOPS_PER_CHECKOUT must be a whole number of at least 1.");
  }
  if (!Number.isInteger(env.orders.acceptanceExpiryMinutes) || env.orders.acceptanceExpiryMinutes < 1 ||
      env.orders.acceptanceExpiryMinutes > 1440) {
    problems.push("ORDER_ACCEPTANCE_EXPIRY_MINUTES must be a whole number from 1 to 1440.");
  }

  if (!["per_order", "static", "disabled"].includes(env.delivery.otpMode)) {
    problems.push("DELIVERY_OTP_MODE must be 'per_order', 'static' or 'disabled'.");
  }
  if (env.delivery.otpMode === "per_order" && !env.delivery.otpSecret) {
    problems.push("JWT_SECRET or DELIVERY_OTP_SECRET is required for per-order delivery codes.");
  }
  if (env.delivery.otpMode === "static" && !/^\d{4,6}$/.test(env.delivery.staticOtp)) {
    problems.push("DELIVERY_STATIC_OTP must be 4 to 6 digits.");
  }
  if (!Number.isInteger(env.delivery.assignmentTimeoutMinutes) || env.delivery.assignmentTimeoutMinutes < 1 ||
      env.delivery.assignmentTimeoutMinutes > 1440) {
    problems.push("DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES must be a whole number from 1 to 1440.");
  }
  if (!Number.isInteger(env.delivery.autoDispatchIntervalSeconds) || env.delivery.autoDispatchIntervalSeconds < 5 ||
      env.delivery.autoDispatchIntervalSeconds > 600) {
    problems.push("AUTO_DISPATCH_INTERVAL_SECONDS must be a whole number from 5 to 600.");
  }
  if (!Number.isInteger(env.delivery.riderSeenMinutes) || env.delivery.riderSeenMinutes < 1 ||
      env.delivery.riderSeenMinutes > 60) {
    problems.push("RIDER_SEEN_MINUTES must be a whole number from 1 to 60.");
  }
  if (!Number.isInteger(env.delivery.maxActiveTasksPerRider) || env.delivery.maxActiveTasksPerRider < 1 ||
      env.delivery.maxActiveTasksPerRider > 50) {
    problems.push("MAX_ACTIVE_DELIVERIES_PER_RIDER must be a whole number from 1 to 50.");
  }

  if (isProduction) {
    if (env.storage.driver === "memory") {
      problems.push("STORAGE_DRIVER=memory keeps files in memory and must not be used in production.");
    }
    if (env.jwtSecret === EXAMPLE_JWT_SECRET || env.jwtSecret.length < 32) {
      problems.push("JWT_SECRET must be a random value of at least 32 characters in production.");
    }
    if (env.otp.provider === "console") {
      problems.push("OTP_PROVIDER=console prints codes in the log and must not be used in production.");
    }
    if (env.delivery.otpMode === "static") {
      problems.push(
        "DELIVERY_OTP_MODE=static gives every delivery the same code and must not be used in production."
      );
    }
    if (env.delivery.otpMode === "per_order" && env.delivery.otpSecret.length < 32) {
      problems.push("DELIVERY_OTP_SECRET or JWT_SECRET must be at least 32 characters in production.");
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
