const { query } = require("../../config/db");

async function getDashboardStats() {
  const [usersRes, categoriesRes, areasRes, storesRes, pendingRes, ordersRes] = await Promise.all([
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
    // Work waiting for an admin decision.
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM vendors WHERE status = 'pending') AS vendors,
        (SELECT COUNT(*)::int FROM delivery_partners WHERE status = 'pending') AS riders,
        (SELECT COUNT(*)::int FROM stores WHERE status = 'pending') AS stores;
    `),
    query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'pending_confirmation')::int AS pending,
        COUNT(*) FILTER (WHERE status IN ('confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery'))::int AS active
      FROM orders;
    `),
  ]);
  const pending = pendingRes.rows[0] || {};
  const orderCounts = ordersRes.rows[0] || {};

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
    pendingVendors: pending.vendors || 0,
    pendingRiders: pending.riders || 0,
    pendingStores: pending.stores || 0,
    products: 0,
    orders: orderCounts.pending || 0,
    pendingOrders: orderCounts.pending || 0,
    activeOrders: orderCounts.active || 0,
  };
}

module.exports = { getDashboardStats };
