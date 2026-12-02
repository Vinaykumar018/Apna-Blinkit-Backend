const dotenv = require("dotenv");

dotenv.config();

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  corsOrigin: process.env.CORS_ORIGIN || "*",
  databaseUrl: process.env.DATABASE_URL || "",
  jwtSecret: process.env.JWT_SECRET || "apna-blinkit-dev-secret",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  adminSeed: {
    name: process.env.ADMIN_NAME || "Super Admin",
    email: process.env.ADMIN_EMAIL || "admin@apnablinkit.com",
    phone: process.env.ADMIN_PHONE || "9999999999",
    password: process.env.ADMIN_PASSWORD || "Admin@123",
  },
};

module.exports = env;
