const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");

const KINDS = { vendor: "vendor_order_created", rider: "rider_assignment" };

async function enqueue(db, kind, entityId, userId) {
  if (!userId) return;
  const { rows: [event] } = await db.query(
    "INSERT INTO app_notifications (user_id, kind, entity_id) VALUES ($1, $2, $3) RETURNING id;",
    [userId, kind, entityId]
  );
  await db.query(
    `INSERT INTO push_deliveries (notification_id, device_id, session_id)
     SELECT $1, d.id, s.id
     FROM push_devices d JOIN auth_sessions s ON s.id = d.session_id
     WHERE s.user_id = $2 AND s.app = $3 AND d.disabled_at IS NULL
       AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp();`,
    [event.id, userId, kind === KINDS.vendor ? "vendor" : "rider"]
  );
}

async function vendorOrderCreated(db, orderId) {
  const { rows: [vendor] } = await db.query(
    `SELECT v.user_id FROM orders o JOIN stores s ON s.id = o.store_id
     JOIN vendors v ON v.id = s.vendor_id WHERE o.id = $1;`,
    [orderId]
  );
  await enqueue(db, KINDS.vendor, orderId, vendor?.user_id);
}

async function riderAssigned(db, taskId, riderId) {
  await enqueue(db, KINDS.rider, taskId, riderId);
}

async function list(user, { page, pageSize }) {
  const params = [user.id, KINDS[user.app]];
  const where = "WHERE user_id = $1 AND kind = $2";
  const count = await query(`SELECT COUNT(*)::int AS total FROM app_notifications ${where};`, params);
  const { rows } = await query(
    `SELECT id, kind, entity_id, read_at, created_at FROM app_notifications ${where}
     ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4;`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.map(toCamel), total: count.rows[0].total };
}

async function markRead(user, id) {
  const { rows: [row] } = await query(
    `UPDATE app_notifications
     SET read_at = COALESCE(read_at, statement_timestamp())
     WHERE id = $1 AND user_id = $2 AND kind = $3
     RETURNING id, kind, entity_id, read_at, created_at;`,
    [id, user.id, KINDS[user.app]]
  );
  return toCamel(row);
}

async function markAllRead(user) {
  const result = await query(
    `UPDATE app_notifications
     SET read_at = statement_timestamp()
     WHERE user_id = $1 AND kind = $2 AND read_at IS NULL;`,
    [user.id, KINDS[user.app]]
  );
  return result.rowCount || 0;
}

async function registerDevice(sessionId, token) {
  const { rows: [row] } = await query(
    `INSERT INTO push_devices (session_id, token) VALUES ($1, $2)
     ON CONFLICT (token) DO UPDATE SET session_id = EXCLUDED.session_id, disabled_at = NULL,
       registered_at = CASE WHEN push_devices.session_id = EXCLUDED.session_id
                              AND push_devices.disabled_at IS NULL
                            THEN push_devices.registered_at ELSE clock_timestamp() END
     RETURNING id;`,
    [sessionId, token]
  );
  return row;
}

async function removeDevice(sessionId, id) {
  await query(
    "UPDATE push_devices SET disabled_at = statement_timestamp() WHERE id = $1 AND session_id = $2;",
    [id, sessionId]
  );
}

async function claim() {
  const { rows: [job] } = await query(
    `WITH candidate AS (
       SELECT notification_id, device_id FROM push_deliveries
       WHERE status IN ('queued', 'receipt_pending') AND available_at <= statement_timestamp()
       ORDER BY available_at, notification_id, device_id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE push_deliveries p SET available_at = statement_timestamp() + INTERVAL '2 minutes', claim_id = gen_random_uuid()
     FROM candidate c WHERE p.notification_id = c.notification_id AND p.device_id = c.device_id
     RETURNING p.notification_id, p.device_id, p.session_id, p.status, p.attempts, p.claim_id,
       p.ticket_id, p.submitted_at;`
  );
  return toCamel(job);
}

async function readTarget(job) {
  const { rows: [target] } = await query(
    `SELECT d.token, n.kind, d.registered_at,
       EXTRACT(EPOCH FROM (n.created_at + INTERVAL '5 minutes' - statement_timestamp()))::int AS ttl,
       CASE n.kind
         WHEN 'vendor_order_created' THEN EXISTS (
           SELECT 1 FROM orders o JOIN stores st ON st.id = o.store_id
           JOIN vendors v ON v.id = st.vendor_id
           WHERE o.id = n.entity_id AND o.status = 'pending_confirmation' AND v.user_id = n.user_id
         )
         WHEN 'rider_assignment' THEN EXISTS (
           SELECT 1 FROM delivery_tasks t WHERE t.id = n.entity_id AND t.status = 'assigned'
             AND t.rider_id = n.user_id AND t.assigned_at <= n.created_at
         )
       END AS current
     FROM push_devices d JOIN auth_sessions s ON s.id = d.session_id
     JOIN app_notifications n ON n.user_id = s.user_id
     JOIN users u ON u.id = s.user_id
     WHERE d.id = $1 AND n.id = $2 AND s.id = $3 AND s.revoked_at IS NULL
       AND d.disabled_at IS NULL AND d.registered_at <= n.created_at
       AND s.expires_at > statement_timestamp() AND u.is_active;`,
    [job.deviceId, job.notificationId, job.sessionId]
  );
  return target;
}

async function finish(job, { status, delay = 0, error = null, ticketId = null, attempted = false }) {
  await query(
    `UPDATE push_deliveries SET status = $4, available_at = statement_timestamp() + make_interval(secs => $5),
       last_error = $6, ticket_id = COALESCE($7, ticket_id),
       submitted_at = CASE WHEN $7 IS NOT NULL THEN statement_timestamp() ELSE submitted_at END,
       attempts = attempts + $8, claim_id = NULL, updated_at = statement_timestamp()
     WHERE notification_id = $1 AND device_id = $2 AND claim_id = $3;`,
    [job.notificationId, job.deviceId, job.claimId, status, delay, error, ticketId, attempted ? 1 : 0]
  );
}

// Invalidate only the registration that received the failed delivery.
async function disableUnregisteredDevice(job, registeredBefore) {
  await query(
    `UPDATE push_devices SET disabled_at = statement_timestamp()
     WHERE id = $1 AND session_id = $2 AND registered_at <= $3;`,
    [job.deviceId, job.sessionId, registeredBefore]
  );
}

async function getSummary() {
  const { rows: [row] } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
       COUNT(*) FILTER (WHERE status = 'receipt_pending')::int AS awaiting_receipt,
       COUNT(*) FILTER (WHERE status = 'provider_accepted')::int AS provider_accepted,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
       COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped
     FROM push_deliveries WHERE status IN ('queued', 'receipt_pending')
       OR updated_at >= statement_timestamp() - INTERVAL '24 hours';`
  );
  return toCamel(row);
}

module.exports = {
  vendorOrderCreated, riderAssigned, list, markRead, markAllRead, registerDevice, removeDevice, claim, readTarget, finish,
  disableUnregisteredDevice, getSummary,
};
