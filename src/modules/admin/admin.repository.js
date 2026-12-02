const { query } = require("../../config/db");

async function getDashboardStats() {
  const [usersRes, categoriesRes, areasRes, storesRes] = await Promise.all([
    query(`
      SELECT
        COUNT(*) FILTER (WHERE role = 'customer')::int AS customers,
        COUNT(*) FILTER (WHERE role = 'vendor')::int AS vendors,
        COUNT(*) FILTER (WHERE role = 'delivery_partner')::int AS delivery_partners,
        COUNT(*) FILTER (WHERE role = 'super_admin')::int AS admins
      FROM users;
    `),
    query("SELECT COUNT(*)::int AS total FROM categories WHERE is_active = TRUE;"),
    query("SELECT COUNT(*)::int AS total FROM service_areas WHERE is_active = TRUE;"),
    query(`
      SELECT
        COUNT(*) FILTER (WHERE source_type = 'partner_store')::int AS stores,
        COUNT(*) FILTER (WHERE source_type = 'hub')::int AS hubs
      FROM stores WHERE status = 'active';
    `),
  ]);

  const userCounts = usersRes.rows[0] || {};
  return {
    customers: userCounts.customers || 0,
    vendors: userCounts.vendors || 0,
    deliveryPartners: userCounts.delivery_partners || 0,
    admins: userCounts.admins || 0,
    categories: categoriesRes.rows[0]?.total || 0,
    serviceAreas: areasRes.rows[0]?.total || 0,
    activeStores: storesRes.rows[0]?.stores || 0,
    activeHubs: storesRes.rows[0]?.hubs || 0,
    products: 0,
    orders: 0,
  };
}

module.exports = { getDashboardStats };
