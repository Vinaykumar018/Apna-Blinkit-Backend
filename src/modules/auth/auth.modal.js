const AUTH_ROLES = ["customer", "vendor", "delivery_partner", "super_admin"];

// Which role each app signs in. The admin panel signs in through /admin/login.
const APP_ROLES = {
  customer: "customer",
  vendor: "vendor",
  rider: "delivery_partner",
  admin: "super_admin",
};
const PUBLIC_APPS = ["customer", "vendor", "rider"];

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.is_active,
    phoneVerified: Boolean(user.phone_verified_at),
    preferredLanguage: user.preferred_language || "English",
    notificationsEnabled: user.notifications_enabled ?? true,
    lastLoginAt: user.last_login_at || null,
    createdAt: user.created_at,
  };
}

module.exports = { AUTH_ROLES, APP_ROLES, PUBLIC_APPS, sanitizeUser };
