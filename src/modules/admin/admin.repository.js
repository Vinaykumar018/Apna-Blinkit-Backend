const { query } = require("../../config/db");

async function getDashboardStats() {
  const [usersRes, categoriesRes, areasRes] = await Promise.all([
    query(`
      SELECT
        COUNT(*) FILTER (WHERE role = 'customer')::int AS customers,
        COUNT(*) FILTER (WHERE role = 'vendor')::int AS vendors,
        COUNT(*) FILTER (WHERE role = 'delivery_partner')::int AS delivery_partners,
        COUNT(*) FILTER (WHERE role = 'super_admin')::int AS admins
      FROM users;
    `),
    query("SELECT COUNT(*)::int AS total FROM categories WHERE is_active = TRUE;"),
    query("SELECT COUNT(*)::int AS total FROM serviceable_areas WHERE is_active = TRUE;"),
  ]);

  const userCounts = usersRes.rows[0] || {};
  return {
    customers: userCounts.customers || 0,
    vendors: userCounts.vendors || 0,
    deliveryPartners: userCounts.delivery_partners || 0,
    admins: userCounts.admins || 0,
    categories: categoriesRes.rows[0]?.total || 0,
    serviceableAreas: areasRes.rows[0]?.total || 0,
    products: 0,
    orders: 0,
  };
}

module.exports = { getDashboardStats };
