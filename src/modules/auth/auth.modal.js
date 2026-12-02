const AUTH_ROLES = ["customer", "vendor", "delivery_partner", "super_admin"];
const PUBLIC_REGISTER_ROLES = ["customer", "vendor", "delivery_partner"];
// Accounts with these roles are created inactive and need Super Admin approval.
const APPROVAL_REQUIRED_ROLES = ["vendor", "delivery_partner"];

const AuthSchemaFields = {
  id: "number",
  name: "string",
  email: "string | null",
  phone: "string",
  role: AUTH_ROLES,
  isActive: "boolean",
};

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.is_active,
    createdAt: user.created_at,
  };
}

module.exports = {
  AUTH_ROLES,
  PUBLIC_REGISTER_ROLES,
  APPROVAL_REQUIRED_ROLES,
  AuthSchemaFields,
  sanitizeUser,
};
