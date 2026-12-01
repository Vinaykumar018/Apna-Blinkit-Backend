/**
 * Auth model definition placeholder.
 * Supported roles based on project ecosystem: customer, vendor, delivery_partner, super_admin.
 */
const AUTH_ROLES = ["customer", "vendor", "delivery_partner", "super_admin"];

const AuthSchemaFields = {
  name: "string",
  phone: "string",
  role: AUTH_ROLES,
  isActive: "boolean",
};

module.exports = { AUTH_ROLES, AuthSchemaFields };
