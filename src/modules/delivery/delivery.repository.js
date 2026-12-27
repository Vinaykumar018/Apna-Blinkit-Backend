const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");
const ApiError = require("../../utils/ApiError");
const exceptions = require("./delivery-exception.repository");

const defaultDb = { query };

const TASK_SELECT = `
  SELECT dt.id, dt.checkout_id, ck.checkout_number, dt.status, dt.otp_mode,
         dt.rider_id, ru.name AS rider_name, ru.phone AS rider_phone,
         dt.assigned_by, au.name AS assigned_by_name, dt.assigned_at, dt.accepted_at,
         dt.pickup_completed_at, dt.completed_at, dt.failure_reason, dt.created_at, dt.updated_at,
         dt.proof_method, dt.otp_failed_attempts, dt.otp_locked_until,
         dt.otp_locked_until > NOW() AS otp_locked,
         ck.recipient_name, ck.recipient_phone, ck.address_line, ck.landmark,
         ck.latitude::float8 AS customer_latitude, ck.longitude::float8 AS customer_longitude,
         ck.zone_id, z.name AS zone_name, z.service_area_id,
         ck.payment_method, ck.payment_status, issue.id AS open_exception_id,
         totals.current_items_total_paise, totals.current_delivery_fee_paise, totals.current_total_paise,
         COALESCE((
           SELECT SUM(oi.quantity)::int
           FROM order_items oi
           JOIN orders o ON o.id = oi.order_id
           WHERE o.checkout_id = ck.id AND o.status <> 'cancelled'
         ), 0) AS total_items,
         EXISTS (
           SELECT 1 FROM orders o
           WHERE o.checkout_id = ck.id AND o.status = 'ready_for_pickup'
         ) AND NOT EXISTS (
           SELECT 1 FROM orders o
           WHERE o.checkout_id = ck.id AND o.status NOT IN ('ready_for_pickup', 'cancelled')
         ) AS can_dispatch,
         (
           SELECT COALESCE(json_agg(json_build_object(
             'id', ds.id, 'orderId', ds.order_id, 'storeId', ds.store_id,
             'storeName', ds.store_name, 'storePhone', st.phone,
             'pickupAddress', ds.pickup_address,
             'latitude', ds.latitude, 'longitude', ds.longitude,
             'stopOrder', ds.stop_order, 'status', ds.status, 'pickedUpAt', ds.picked_up_at,
             'pickupVerifiedAt', ds.pickup_verified_at
           ) ORDER BY ds.stop_order), '[]'::json)
           FROM delivery_stops ds
           LEFT JOIN stores st ON st.id = ds.store_id
           WHERE ds.task_id = dt.id
         ) AS stops
  FROM delivery_tasks dt
  JOIN checkouts ck ON ck.id = dt.checkout_id
  JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
  JOIN zones z ON z.id = ck.zone_id
  LEFT JOIN users ru ON ru.id = dt.rider_id
  LEFT JOIN users au ON au.id = dt.assigned_by
  LEFT JOIN delivery_exceptions issue ON issue.task_id = dt.id AND issue.resolved_at IS NULL
`;

async function createForCheckout(checkoutId, otpMaterial, db) {
  const task = await db.query(
    `INSERT INTO delivery_tasks (checkout_id, otp_mode, otp_code_nonce, otp_code_hash)
     VALUES ($1, $2, $3, $4) RETURNING id;`,
    [checkoutId, otpMaterial.mode, otpMaterial.nonce, otpMaterial.hash]
  );
  const taskId = task.rows[0].id;
  await db.query(
    `
      INSERT INTO delivery_stops (
        task_id, order_id, store_id, store_name, pickup_address, latitude, longitude, stop_order
      )
      SELECT $1, o.id, s.id, o.store_name, s.address_line, s.latitude, s.longitude,
             ROW_NUMBER() OVER (ORDER BY s.name, o.id)::int
      FROM orders o
      JOIN stores s ON s.id = o.store_id
      WHERE o.checkout_id = $2;
    `,
    [taskId, checkoutId]
  );
  return taskId;
}

async function findTask(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM delivery_tasks WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${TASK_SELECT} WHERE dt.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function lockCheckoutOrders(checkoutId, db) {
  await db.query("SELECT id FROM orders WHERE checkout_id = $1 ORDER BY id FOR UPDATE;", [checkoutId]);
}

async function lockTaskForOrder(orderId, db) {
  const result = await db.query(
    `SELECT id FROM delivery_tasks
     WHERE id = (SELECT task_id FROM delivery_stops WHERE order_id = $1)
     FOR UPDATE;`,
    [orderId]
  );
  const task = result.rows[0];
  if (!task) return null;
  const stop = await db.query("SELECT status FROM delivery_stops WHERE order_id = $1;", [orderId]);
  return { id: task.id, stopStatus: stop.rows[0].status };
}

async function cancelStop(taskId, orderId, actorId, db) {
  await db.query("UPDATE delivery_stops SET status = 'cancelled' WHERE order_id = $1;", [orderId]);
  const { rows: [stops] } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE status = 'picked_up')::int AS picked_up
     FROM delivery_stops WHERE task_id = $1;`,
    [taskId]
  );
  if (stops.pending > 0) return;
  if (stops.picked_up > 0) {
    await markOutForDelivery(taskId, actorId, db);
    return;
  }
  await db.query("UPDATE delivery_tasks SET status = 'cancelled', completed_at = NOW() WHERE id = $1;", [taskId]);
  const task = await findTask(taskId, db);
  if (task.openExceptionId) {
    await exceptions.resolve(task.openExceptionId, actorId, "task_cancelled", "All shops in the checkout were cancelled", db);
  }
}

async function listTasks({ riderId, status, statusGroup, period, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (riderId) add("dt.rider_id = ?", riderId);
  if (status) {
    add("dt.status = ?", status);
  } else if (statusGroup === "active") {
    where.push("dt.status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')");
  } else if (statusGroup === "completed") {
    where.push("dt.status = 'delivered'");
  } else if (statusGroup === "cancelled") {
    where.push("dt.status IN ('cancelled', 'failed')");
  }
  if (period === "today") {
    where.push("COALESCE(dt.completed_at, dt.assigned_at, dt.created_at) >= date_trunc('day', NOW())");
  } else if (period === "week") {
    where.push("COALESCE(dt.completed_at, dt.assigned_at, dt.created_at) >= NOW() - INTERVAL '7 days'");
  } else if (period === "month") {
    where.push("COALESCE(dt.completed_at, dt.assigned_at, dt.created_at) >= NOW() - INTERVAL '30 days'");
  }
  if (search) {
    add(
      "(ck.checkout_number ILIKE ? OR ck.recipient_name ILIKE ? OR ck.recipient_phone ILIKE ? OR ru.name ILIKE ?)",
      likePattern(search)
    );
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalQuery = query(
    `SELECT COUNT(*)::int AS total
     FROM delivery_tasks dt
     JOIN checkouts ck ON ck.id = dt.checkout_id
     LEFT JOIN users ru ON ru.id = dt.rider_id
     ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  const orderDirection = riderId ? "DESC" : "ASC";
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${TASK_SELECT} ${whereSql} ORDER BY dt.created_at ${orderDirection}
     LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

const STALE_ASSIGNMENT = `dt.status = 'assigned' AND dt.accepted_at IS NULL
  AND dt.assigned_at <= statement_timestamp() - make_interval(mins => $1)
  AND NOT EXISTS (
    SELECT 1 FROM delivery_stops ds WHERE ds.task_id = dt.id AND ds.status = 'picked_up'
  )`;

async function countStaleAssignments(timeoutMinutes) {
  const { rows: [row] } = await query(
    `SELECT COUNT(*)::int AS total FROM delivery_tasks dt WHERE ${STALE_ASSIGNMENT};`,
    [timeoutMinutes]
  );
  return row.total;
}

async function listStaleAssignments({ page, pageSize, timeoutMinutes }) {
  const countQuery = countStaleAssignments(timeoutMinutes);
  countQuery.catch(() => {});
  const rows = await query(
    `SELECT dt.id, dt.rider_id, ru.name AS rider_name, ru.phone AS rider_phone,
            ck.checkout_number, dt.status, dt.assigned_at,
            FLOOR(EXTRACT(EPOCH FROM (statement_timestamp() - dt.assigned_at)) / 60)::int AS assigned_minutes
     FROM delivery_tasks dt JOIN checkouts ck ON ck.id = dt.checkout_id
     JOIN users ru ON ru.id = dt.rider_id WHERE ${STALE_ASSIGNMENT}
     ORDER BY dt.assigned_at, dt.id LIMIT $2 OFFSET $3;`,
    [timeoutMinutes, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: await countQuery };
}

/** Assignments past the acceptance window, oldest first, for automatic dispatch (D-035). */
async function listStaleAssignmentIds(timeoutMinutes, limit) {
  const { rows } = await query(
    `SELECT dt.id FROM delivery_tasks dt WHERE ${STALE_ASSIGNMENT}
     ORDER BY dt.assigned_at LIMIT $2;`,
    [timeoutMinutes, limit]
  );
  return rows.map((row) => row.id);
}

/** Unassigned tasks whose every shop has packed, oldest first, for automatic dispatch (D-035). */
async function listDispatchableTaskIds(limit) {
  const { rows } = await query(
    `
      SELECT dt.id FROM delivery_tasks dt
      WHERE dt.status = 'unassigned'
        AND EXISTS (
          SELECT 1 FROM orders o WHERE o.checkout_id = dt.checkout_id AND o.status = 'ready_for_pickup'
        )
        AND NOT EXISTS (
          SELECT 1 FROM orders o
          WHERE o.checkout_id = dt.checkout_id AND o.status NOT IN ('ready_for_pickup', 'cancelled')
        )
      ORDER BY dt.created_at
      LIMIT $1;
    `,
    [limit]
  );
  return rows.map((row) => row.id);
}

/**
 * D-035: the free rider in the task's area whose last delivery finished longest ago (riders with
 * none come first). Only active, online riders whose app was seen recently and who have not
 * rejected or let this task lapse before.
 */
async function pickLongestIdleRider(taskId, { seenMinutes, maxActive }, db = defaultDb) {
  const { rows } = await db.query(
    `
      SELECT dp.user_id
      FROM delivery_partners dp
      JOIN delivery_tasks task ON task.id = $1
      JOIN checkouts ck ON ck.id = task.checkout_id
      JOIN zones z ON z.id = ck.zone_id
      WHERE dp.status = 'active' AND dp.is_online
        AND dp.service_area_id = z.service_area_id
        AND dp.last_seen_at >= statement_timestamp() - make_interval(mins => $2)
        AND (
          SELECT COUNT(*) FROM delivery_tasks busy
          WHERE busy.rider_id = dp.user_id
            AND busy.status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')
        ) < $3
        AND NOT EXISTS (
          SELECT 1 FROM delivery_assignment_history h
          WHERE h.task_id = $1 AND h.previous_rider_id = dp.user_id
            AND h.action IN ('rejected', 'recovered')
        )
      ORDER BY (
        SELECT MAX(done.completed_at) FROM delivery_tasks done
        WHERE done.rider_id = dp.user_id AND done.status = 'delivered'
      ) ASC NULLS FIRST, dp.created_at
      LIMIT 1;
    `,
    [taskId, seenMinutes, maxActive]
  );
  return rows[0]?.user_id ?? null;
}

async function isStaleUnacceptedAssignment(taskId, timeoutMinutes, db) {
  const result = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM delivery_tasks dt
       WHERE ${STALE_ASSIGNMENT} AND dt.id = $2
     ) AS eligible;`,
    [timeoutMinutes, taskId]
  );
  return result.rows[0].eligible;
}

async function countActiveTasksForRider(riderId, excludedTaskId, db) {
  const result = await db.query(
    `SELECT COUNT(*)::int AS total FROM delivery_tasks
     WHERE rider_id = $1 AND status IN ('assigned', 'accepted', 'picking_up', 'out_for_delivery')
       AND ($2::uuid IS NULL OR id <> $2);`,
    [riderId, excludedTaskId ?? null]
  );
  return result.rows[0].total;
}

async function recoverAssignment(taskId, { riderId, actorId, reason }, db) {
  const result = await db.query(
    `UPDATE delivery_tasks
     SET rider_id = NULL, status = 'unassigned', assigned_by = NULL, assigned_at = NULL,
         accepted_at = NULL, pickup_completed_at = NULL, failure_reason = NULL
     WHERE id = $1 AND status = 'assigned' RETURNING id;`,
    [taskId]
  );
  if (!result.rowCount) return false;
  await db.query(
    `INSERT INTO delivery_assignment_history
       (task_id, rider_id, previous_rider_id, actor_id, action, reason)
     VALUES ($1, NULL, $2, $3, 'recovered', $4);`,
    [taskId, riderId, actorId, reason]
  );
  return true;
}

async function setAssignment(taskId, { riderId, assignedBy, previousRiderId, action, reason }, db) {
  await db.query(
    `
      UPDATE delivery_tasks
      SET rider_id = $2, status = 'assigned', assigned_by = $3, assigned_at = clock_timestamp(),
          accepted_at = NULL, pickup_completed_at = NULL, completed_at = NULL, failure_reason = NULL
      WHERE id = $1;
    `,
    [taskId, riderId, assignedBy]
  );
  await db.query(
    `
      INSERT INTO delivery_assignment_history
        (task_id, rider_id, previous_rider_id, actor_id, action, reason)
      VALUES ($1, $2, $3, $4, $5, $6);
    `,
    [taskId, riderId, previousRiderId || null, assignedBy, action, reason || null]
  );
}

async function rejectAssignment(taskId, { riderId, actorId, reason }, db) {
  await db.query(
    `
      UPDATE delivery_tasks
      SET rider_id = NULL, status = 'unassigned', assigned_by = NULL, assigned_at = NULL,
          accepted_at = NULL, pickup_completed_at = NULL, completed_at = NULL, failure_reason = NULL
      WHERE id = $1;
    `,
    [taskId]
  );
  await db.query(
    `
      INSERT INTO delivery_assignment_history
        (task_id, rider_id, previous_rider_id, actor_id, action, reason)
      VALUES ($1, NULL, $2, $3, 'rejected', $4);
    `,
    [taskId, riderId, actorId, reason]
  );
}

async function acceptAssignment(taskId, { riderId }, db) {
  await db.query(
    `UPDATE delivery_tasks SET status = 'accepted', accepted_at = NOW() WHERE id = $1;`,
    [taskId]
  );
  await db.query(
    `
      INSERT INTO delivery_assignment_history
        (task_id, rider_id, actor_id, action)
      VALUES ($1, $2, $2, 'accepted');
    `,
    [taskId, riderId]
  );
}

async function findStop(taskId, stopId, db, { lock = false } = {}) {
  if (lock) {
    await db.query("SELECT id FROM delivery_stops WHERE id = $1 AND task_id = $2 FOR UPDATE;", [
      stopId,
      taskId,
    ]);
  }
  const result = await db.query(
    `
      SELECT ds.id, ds.task_id, ds.order_id, ds.store_name, ds.stop_order, ds.status,
             o.status AS order_status
      FROM delivery_stops ds
      JOIN orders o ON o.id = ds.order_id
      WHERE ds.id = $1 AND ds.task_id = $2;
    `,
    [stopId, taskId]
  );
  return toCamel(result.rows[0]);
}

async function findVendorPickup(orderId, vendorId) {
  const result = await query(
    `SELECT ds.id, ds.status AS stop_status, ds.pickup_nonce, o.status AS order_status,
            dt.status AS task_status, dt.rider_id
     FROM delivery_stops ds
     JOIN orders o ON o.id = ds.order_id
     JOIN stores s ON s.id = o.store_id
     JOIN delivery_tasks dt ON dt.id = ds.task_id
     WHERE ds.order_id = $1 AND s.vendor_id = $2;`,
    [orderId, vendorId]
  );
  return toCamel(result.rows[0]);
}

async function readPickupVerification(stopId, db) {
  const result = await db.query(
    `SELECT pickup_nonce, pickup_locked_until > NOW() AS locked
     FROM delivery_stops WHERE id = $1;`,
    [stopId]
  );
  return toCamel(result.rows[0]);
}

async function recordPickupFailure(stopId, { otpMaxAttempts, otpLockMinutes }, db) {
  const result = await db.query(
    `UPDATE delivery_stops SET
       pickup_locked_until = CASE WHEN pickup_failed_attempts + 1 >= $2
         THEN NOW() + make_interval(mins => $3) ELSE pickup_locked_until END,
       pickup_failed_attempts = CASE WHEN pickup_failed_attempts + 1 >= $2 THEN 0 ELSE pickup_failed_attempts + 1 END
     WHERE id = $1 RETURNING pickup_locked_until > NOW() AS locked;`,
    [stopId, otpMaxAttempts, otpLockMinutes]
  );
  return result.rows[0].locked === true;
}

async function pickupStop(stopId, db) {
  const result = await db.query(
    `
      UPDATE delivery_stops SET status = 'picked_up', picked_up_at = NOW(), pickup_verified_at = NOW(),
        pickup_failed_attempts = 0, pickup_locked_until = NULL
      WHERE id = $1 RETURNING task_id;
    `,
    [stopId]
  );
  return result.rows[0].task_id;
}

async function setPickingUp(taskId, db) {
  await db.query(
    `UPDATE delivery_tasks
     SET status = 'picking_up'
     WHERE id = $1 AND status IN ('accepted', 'picking_up');`,
    [taskId]
  );
}

async function remainingStops(taskId, db) {
  const result = await db.query(
    "SELECT COUNT(*)::int AS total FROM delivery_stops WHERE task_id = $1 AND status = 'pending';",
    [taskId]
  );
  return result.rows[0].total;
}

async function markOutForDelivery(taskId, actorId, db) {
  const locked = await db.query(
    `
      SELECT o.id, o.status
      FROM orders o JOIN delivery_stops ds ON ds.order_id = o.id
      WHERE ds.task_id = $1 AND ds.status = 'picked_up' ORDER BY o.id FOR UPDATE OF o;
    `,
    [taskId]
  );
  if (locked.rows.some((row) => row.status !== "ready_for_pickup")) {
    throw new ApiError(409, "A shop order is no longer ready for pickup", [], "CONFLICT");
  }

  await db.query(
    `
      UPDATE orders o SET status = 'out_for_delivery'
      FROM delivery_stops ds
      WHERE ds.task_id = $1 AND ds.order_id = o.id AND ds.status = 'picked_up';
    `,
    [taskId]
  );
  await db.query(
    `
      INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
      SELECT o.id, 'ready_for_pickup', 'out_for_delivery', $2, 'All remaining checkout shops collected'
      FROM orders o JOIN delivery_stops ds ON ds.order_id = o.id
      WHERE ds.task_id = $1 AND ds.status = 'picked_up';
    `,
    [taskId, actorId]
  );
  await db.query(
    `
      UPDATE delivery_tasks
      SET status = 'out_for_delivery', pickup_completed_at = NOW()
      WHERE id = $1;
    `,
    [taskId]
  );
}

/** Count a wrong delivery code; reaching the limit locks the task for a while and restarts the count. */
async function recordOtpFailure(taskId, { otpMaxAttempts, otpLockMinutes }, db) {
  const result = await db.query(
    `
      UPDATE delivery_tasks SET
        otp_locked_until = CASE WHEN otp_failed_attempts + 1 >= $2
                                THEN NOW() + make_interval(mins => $3) ELSE otp_locked_until END,
        otp_failed_attempts = CASE WHEN otp_failed_attempts + 1 >= $2 THEN 0 ELSE otp_failed_attempts + 1 END
      WHERE id = $1
      RETURNING otp_locked_until > NOW() AS locked;
    `,
    [taskId, otpMaxAttempts, otpLockMinutes]
  );
  return result.rows[0].locked === true;
}

/** Stock still held for the task's orders, locked in a fixed order so two releases never deadlock. */
async function lockHeldReservations(taskId, db) {
  const result = await db.query(
    `
      SELECT sr.id, sr.order_id, o.order_number, sr.store_id, sr.variant_id, sr.quantity
      FROM stock_reservations sr
      JOIN delivery_stops ds ON ds.order_id = sr.order_id
      JOIN orders o ON o.id = sr.order_id
      WHERE ds.task_id = $1 AND ds.status = 'picked_up' AND sr.status = 'held'
      ORDER BY sr.store_id, sr.variant_id
      FOR UPDATE OF sr;
    `,
    [taskId]
  );
  return result.rows.map(toCamel);
}

/** Every store order of the checkout becomes delivered together, with history. */
async function markDelivered(taskId, actorId, proofMethod, db) {
  const locked = await db.query(
    `
      SELECT o.id, o.status
      FROM orders o JOIN delivery_stops ds ON ds.order_id = o.id
      WHERE ds.task_id = $1 AND ds.status = 'picked_up' ORDER BY o.id FOR UPDATE OF o;
    `,
    [taskId]
  );
  if (locked.rows.some((row) => row.status !== "out_for_delivery")) {
    throw new ApiError(409, "A shop order is no longer out for delivery", [], "CONFLICT");
  }

  await db.query(
    `
      UPDATE orders o SET status = 'delivered'
      FROM delivery_stops ds
      WHERE ds.task_id = $1 AND ds.order_id = o.id AND ds.status = 'picked_up';
    `,
    [taskId]
  );
  await db.query(
    `
      INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
      SELECT o.id, 'out_for_delivery', 'delivered', $2, 'Delivered; customer gave the delivery code'
      FROM orders o JOIN delivery_stops ds ON ds.order_id = o.id
      WHERE ds.task_id = $1 AND ds.status = 'picked_up';
    `,
    [taskId, actorId]
  );
  await db.query(
    `
      UPDATE delivery_tasks
      SET status = 'delivered', completed_at = NOW(), proof_method = $2,
          otp_failed_attempts = 0, otp_locked_until = NULL
      WHERE id = $1;
    `,
    [taskId, proofMethod]
  );
  // D-034: the rider collects the cash at the door, so a COD checkout is paid on delivery.
  // Handing that cash over and reconciling it stays with D-017.
  await db.query(
    `
      UPDATE checkouts ck SET payment_status = 'paid', updated_at = NOW()
      FROM delivery_tasks dt
      WHERE dt.id = $1 AND ck.id = dt.checkout_id
        AND ck.payment_method = 'cod' AND ck.payment_status = 'pending';
    `,
    [taskId]
  );
}

/** The customer's view of a checkout's delivery. */
async function findByCheckout(checkoutId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT dt.id, dt.status, ru.name AS rider_name, dt.completed_at
      FROM delivery_tasks dt LEFT JOIN users ru ON ru.id = dt.rider_id
      WHERE dt.checkout_id = $1;
    `,
    [checkoutId]
  );
  return toCamel(result.rows[0]);
}

/** Keep delivery-code material out of admin/rider task projections. */
async function findOtpMaterial(taskId, db = defaultDb) {
  const result = await db.query(
    "SELECT otp_mode, otp_code_nonce, otp_code_hash FROM delivery_tasks WHERE id = $1;",
    [taskId]
  );
  return toCamel(result.rows[0]);
}

async function getRiderPerformance(riderId, period = "month") {
  const windowSql =
    period === "today"
      ? "date_trunc('day', NOW())"
      : period === "week"
        ? "NOW() - INTERVAL '7 days'"
        : "NOW() - INTERVAL '30 days'";
  const prevStartSql =
    period === "today"
      ? "date_trunc('day', NOW()) - INTERVAL '1 day'"
      : period === "week"
        ? "NOW() - INTERVAL '14 days'"
        : "NOW() - INTERVAL '60 days'";

  const [summaryRes, weeklyRes] = await Promise.all([
    query(
      `
        SELECT
          COUNT(*) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${windowSql}
          )::int AS deliveries_completed,
          COUNT(*) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${prevStartSql}
              AND COALESCE(dt.completed_at, dt.created_at) < ${windowSql}
          )::int AS previous_completed,
          COUNT(*) FILTER (
            WHERE dt.status IN ('delivered', 'cancelled', 'failed')
              AND COALESCE(dt.completed_at, dt.updated_at, dt.created_at) >= ${windowSql}
          )::int AS total_decided,
          COUNT(*) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${windowSql}
              AND dt.completed_at IS NOT NULL
              AND EXTRACT(EPOCH FROM (dt.completed_at - COALESCE(dt.assigned_at, dt.created_at))) <= 2700
          )::int AS on_time_completed,
          COALESCE(SUM(
            GREATEST(0, EXTRACT(EPOCH FROM (dt.completed_at - COALESCE(dt.accepted_at, dt.assigned_at, dt.created_at)))) / 60.0
          ) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${windowSql}
              AND dt.completed_at IS NOT NULL
          ), 0)::float8 AS active_minutes
        FROM delivery_tasks dt
        WHERE dt.rider_id = $1;
      `,
      [riderId]
    ),
    query(
      `
        SELECT
          EXTRACT(ISODOW FROM COALESCE(dt.completed_at, dt.created_at))::int AS iso_dow,
          COUNT(*)::int AS count
        FROM delivery_tasks dt
        WHERE dt.rider_id = $1
          AND dt.status = 'delivered'
          AND COALESCE(dt.completed_at, dt.created_at) >= NOW() - INTERVAL '7 days'
        GROUP BY 1;
      `,
      [riderId]
    ),
  ]);

  const row = summaryRes.rows[0] || {};
  const completed = Number(row.deliveries_completed || 0);
  const previous = Number(row.previous_completed || 0);
  const decided = Number(row.total_decided || 0);
  const onTime = Number(row.on_time_completed || 0);
  const activeMinutes = Number(row.active_minutes || 0);

  const deltaPercent =
    previous > 0 ? Math.round(((completed - previous) / previous) * 100) : completed > 0 ? 100 : 0;
  const completionRate = decided > 0 ? Math.round((completed / decided) * 100) : 100;
  const onTimeRate = completed > 0 ? Math.round((onTime / completed) * 100) : 100;
  const onlineHours = Math.round((activeMinutes / 60) * 10) / 10;

  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const byDow = new Map(weeklyRes.rows.map((r) => [Number(r.iso_dow), Number(r.count)]));
  const weeklyActivity = days.map((day, idx) => ({
    day,
    count: byDow.get(idx + 1) ?? 0,
  }));

  return {
    period,
    deliveriesCompleted: completed,
    deltaPercent,
    onlineHours,
    // No customer ratings exist yet; never show riders a made-up score.
    rating: null,
    completionRate,
    onTimeRate,
    weeklyActivity,
  };
}

module.exports = {
  createForCheckout,
  findTask,
  lockCheckoutOrders,
  lockTaskForOrder,
  cancelStop,
  listTasks,
  listStaleAssignments,
  countStaleAssignments,
  isStaleUnacceptedAssignment,
  listStaleAssignmentIds,
  listDispatchableTaskIds,
  pickLongestIdleRider,
  countActiveTasksForRider,
  recoverAssignment,
  setAssignment,
  rejectAssignment,
  acceptAssignment,
  findStop,
  findVendorPickup,
  readPickupVerification,
  recordPickupFailure,
  pickupStop,
  setPickingUp,
  remainingStops,
  markOutForDelivery,
  recordOtpFailure,
  lockHeldReservations,
  markDelivered,
  findByCheckout,
  findOtpMaterial,
  getRiderPerformance,
};
