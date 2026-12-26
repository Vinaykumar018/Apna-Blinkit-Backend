const { query } = require("../../config/db");
const env = require("../../config/env");
const { countStaleAssignments } = require("../delivery/delivery.repository");

async function getDashboardStats() {
  const [usersRes, categoriesRes, areasRes, storesRes, pendingRes, ordersRes, staleAssignments] = await Promise.all([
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
        (SELECT COUNT(*)::int FROM stores WHERE status = 'pending') AS stores,
        (SELECT COUNT(*)::int FROM vendor_support_tickets WHERE status IN ('open', 'in_progress'))
          + (SELECT COUNT(*)::int FROM rider_support_tickets WHERE status IN ('open', 'in_progress')) AS support,
        (SELECT COUNT(*)::int FROM vendor_product_requests WHERE status = 'pending') AS product_requests,
        (SELECT COUNT(*)::int FROM vendor_settlements WHERE status = 'processing')
          + (SELECT COUNT(*)::int FROM rider_settlements WHERE status = 'processing') AS payouts,
        (SELECT COUNT(*)::int FROM rider_cod_deposits WHERE status = 'deposited') AS cod_deposits;
    `),
    query(`
      SELECT
        COUNT(*) FILTER (WHERE o.status = 'pending_confirmation')::int AS pending,
        COUNT(*) FILTER (WHERE o.status IN ('confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery'))::int AS active,
        COUNT(*) FILTER (WHERE o.status = 'pending_confirmation' AND c.payment_method = 'cod'
          AND c.payment_status = 'pending'
          AND o.created_at <= statement_timestamp() - make_interval(mins => $1))::int AS overdue,
        (SELECT COUNT(*)::int FROM delivery_exceptions WHERE resolved_at IS NULL) AS open_exceptions
      FROM orders o JOIN checkouts c ON c.id = o.checkout_id;
    `, [env.orders.acceptanceExpiryMinutes]),
    countStaleAssignments(env.delivery.assignmentTimeoutMinutes),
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
    openSupportTickets: pending.support || 0,
    pendingProductRequests: pending.product_requests || 0,
    pendingPayouts: pending.payouts || 0,
    unverifiedCodDeposits: pending.cod_deposits || 0,
    products: 0,
    orders: orderCounts.pending || 0,
    pendingOrders: orderCounts.pending || 0,
    activeOrders: orderCounts.active || 0,
    overdueOrders: orderCounts.overdue ?? 0,
    orderAcceptanceWindowMinutes: env.orders.acceptanceExpiryMinutes,
    staleAssignments,
    assignmentRecoveryWindowMinutes: env.delivery.assignmentTimeoutMinutes,
    openDeliveryExceptions: orderCounts.open_exceptions ?? 0,
  };
}

module.exports = { getDashboardStats };
