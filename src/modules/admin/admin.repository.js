const { query } = require("../../config/db");
const env = require("../../config/env");
const { countStaleAssignments } = require("../delivery/delivery.repository");

// Start of today in India, as a timestamp.
const TODAY_START = "date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";

async function getDashboardStats() {
  const [usersRes, categoriesRes, areasRes, storesRes, pendingRes, ordersRes, staleAssignments, todayRes, dispatchRes] = await Promise.all([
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
    query(`
      SELECT
        COUNT(*)::int AS orders,
        COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE status IN ('cancelled', 'delivery_failed'))::int AS cancelled,
        COALESCE(SUM(items_total_paise) FILTER (WHERE status NOT IN ('cancelled', 'delivery_failed')), 0)::bigint AS gmv
      FROM orders WHERE created_at >= ${TODAY_START};
    `),
    // Dispatch: checkouts whose shops have all packed but no rider is assigned yet, riders that
    // automatic dispatch can reach now (D-035), and approved vendors who still need a store.
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM delivery_tasks dt
          WHERE dt.status = 'unassigned'
            AND EXISTS (SELECT 1 FROM orders o WHERE o.checkout_id = dt.checkout_id AND o.status = 'ready_for_pickup')
            AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.checkout_id = dt.checkout_id
              AND o.status NOT IN ('ready_for_pickup', 'cancelled'))) AS awaiting_rider,
        (SELECT COUNT(*)::int FROM vendors v WHERE v.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM stores s WHERE s.vendor_id = v.id)) AS vendors_without_store,
        (SELECT COUNT(*)::int FROM delivery_partners dp WHERE dp.status = 'active' AND dp.is_online
          AND dp.last_seen_at >= statement_timestamp() - make_interval(mins => $1)
          AND (SELECT COUNT(*) FROM delivery_tasks busy WHERE busy.rider_id = dp.user_id
            AND busy.status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')) < $2) AS riders_reachable;
    `, [env.delivery.riderSeenMinutes, env.delivery.maxActiveTasksPerRider]),
  ]);
  const today = todayRes.rows[0] || {};
  const dispatch = dispatchRes.rows[0] || {};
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
    ordersAwaitingRider: dispatch.awaiting_rider || 0,
    vendorsWithoutStore: dispatch.vendors_without_store || 0,
    // 1 when packed orders are assigned automatically (D-035), 0 when an admin assigns them.
    autoDispatch: env.delivery.autoDispatch ? 1 : 0,
    ridersReachable: dispatch.riders_reachable || 0,
    todayOrders: today.orders || 0,
    todayDelivered: today.delivered || 0,
    todayCancelled: today.cancelled || 0,
    todayItemsValuePaise: Number(today.gmv || 0),
  };
}

/** Pilot report for the last `days` days (today included), in India time. */
async function getReport(days) {
  const params = [days];
  const since = "(date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') - make_interval(days => $1 - 1)) AT TIME ZONE 'Asia/Kolkata'";
  const [totals, daily, byStore, byRider, cancellations] = await Promise.all([
    query(`
      SELECT
        COUNT(*)::int AS orders,
        COUNT(*) FILTER (WHERE o.status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE o.status IN ('cancelled', 'delivery_failed'))::int AS cancelled,
        COALESCE(SUM(o.items_total_paise) FILTER (WHERE o.status NOT IN ('cancelled', 'delivery_failed')), 0)::bigint AS items_value,
        COUNT(DISTINCT o.customer_id)::int AS customers,
        (SELECT COALESCE(SUM(ck.delivery_fee_paise), 0)::bigint FROM checkouts ck
          WHERE ck.created_at >= ${since} AND EXISTS (
            SELECT 1 FROM orders d WHERE d.checkout_id = ck.id AND d.status = 'delivered')) AS delivery_fees,
        (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (dt.completed_at - ck.created_at)) / 60))::int
          FROM delivery_tasks dt JOIN checkouts ck ON ck.id = dt.checkout_id
          WHERE dt.status = 'delivered' AND ck.created_at >= ${since}) AS avg_delivery_minutes
      FROM orders o WHERE o.created_at >= ${since};
    `, params),
    query(`
      SELECT d.day::text AS day,
        COUNT(o.id)::int AS orders,
        COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
        COALESCE(SUM(o.items_total_paise) FILTER (WHERE o.status NOT IN ('cancelled', 'delivery_failed')), 0)::bigint AS items_value
      FROM generate_series(((NOW() AT TIME ZONE 'Asia/Kolkata')::date - ($1 - 1)), (NOW() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') AS d(day)
      LEFT JOIN orders o ON (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = d.day::date
      GROUP BY d.day ORDER BY d.day;
    `, params),
    query(`
      SELECT o.store_name,
        COUNT(*)::int AS orders,
        COUNT(*) FILTER (WHERE o.status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE o.status IN ('cancelled', 'delivery_failed'))::int AS cancelled,
        COALESCE(SUM(o.items_total_paise) FILTER (WHERE o.status NOT IN ('cancelled', 'delivery_failed')), 0)::bigint AS items_value
      FROM orders o WHERE o.created_at >= ${since}
      GROUP BY o.store_name ORDER BY items_value DESC, orders DESC LIMIT 20;
    `, params),
    query(`
      SELECT u.name AS rider_name,
        COUNT(*) FILTER (WHERE dt.status = 'delivered')::int AS delivered,
        COUNT(*) FILTER (WHERE dt.status = 'failed')::int AS failed,
        ROUND(AVG(EXTRACT(EPOCH FROM (dt.completed_at - dt.accepted_at)) / 60)
          FILTER (WHERE dt.status = 'delivered'))::int AS avg_minutes_from_accept
      FROM delivery_tasks dt JOIN users u ON u.id = dt.rider_id
      JOIN checkouts ck ON ck.id = dt.checkout_id
      WHERE ck.created_at >= ${since}
      GROUP BY u.name ORDER BY delivered DESC LIMIT 20;
    `, params),
    query(`
      SELECT COALESCE(NULLIF(TRIM(o.cancel_reason), ''), 'No reason recorded') AS reason, COUNT(*)::int AS count
      FROM orders o WHERE o.created_at >= ${since} AND o.status IN ('cancelled', 'delivery_failed')
      GROUP BY 1 ORDER BY count DESC LIMIT 10;
    `, params),
  ]);
  const t = totals.rows[0] || {};
  return {
    days,
    totals: {
      orders: t.orders || 0,
      delivered: t.delivered || 0,
      cancelled: t.cancelled || 0,
      itemsValuePaise: Number(t.items_value || 0),
      deliveryFeesPaise: Number(t.delivery_fees || 0),
      customers: t.customers || 0,
      avgDeliveryMinutes: t.avg_delivery_minutes ?? null,
    },
    daily: daily.rows.map((r) => ({ day: r.day.slice(0, 10), orders: r.orders, delivered: r.delivered, itemsValuePaise: Number(r.items_value) })),
    byStore: byStore.rows.map((r) => ({ storeName: r.store_name, orders: r.orders, delivered: r.delivered, cancelled: r.cancelled, itemsValuePaise: Number(r.items_value) })),
    byRider: byRider.rows.map((r) => ({ riderName: r.rider_name, delivered: r.delivered, failed: r.failed, avgMinutesFromAccept: r.avg_minutes_from_accept ?? null })),
    cancellations: cancellations.rows,
  };
}

module.exports = { getDashboardStats, getReport };
