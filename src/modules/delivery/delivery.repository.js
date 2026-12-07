const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");
const ApiError = require("../../utils/ApiError");

const defaultDb = { query };

const TASK_SELECT = `
  SELECT dt.id, dt.checkout_id, ck.checkout_number, dt.status,
         dt.rider_id, ru.name AS rider_name, ru.phone AS rider_phone,
         dt.assigned_by, au.name AS assigned_by_name, dt.assigned_at, dt.accepted_at,
         dt.pickup_completed_at, dt.completed_at, dt.failure_reason, dt.created_at, dt.updated_at,
         ck.recipient_name, ck.recipient_phone, ck.address_line, ck.landmark,
         ck.latitude::float8 AS customer_latitude, ck.longitude::float8 AS customer_longitude,
         ck.zone_id, z.name AS zone_name, z.service_area_id,
         NOT EXISTS (
           SELECT 1 FROM orders o
           WHERE o.checkout_id = ck.id AND o.status <> 'ready_for_pickup'
         ) AS can_dispatch,
         (
           SELECT COALESCE(json_agg(json_build_object(
             'id', ds.id, 'orderId', ds.order_id, 'storeId', ds.store_id,
             'storeName', ds.store_name, 'pickupAddress', ds.pickup_address,
             'latitude', ds.latitude, 'longitude', ds.longitude,
             'stopOrder', ds.stop_order, 'status', ds.status, 'pickedUpAt', ds.picked_up_at
           ) ORDER BY ds.stop_order), '[]'::json)
           FROM delivery_stops ds WHERE ds.task_id = dt.id
         ) AS stops
  FROM delivery_tasks dt
  JOIN checkouts ck ON ck.id = dt.checkout_id
  JOIN zones z ON z.id = ck.zone_id
  LEFT JOIN users ru ON ru.id = dt.rider_id
  LEFT JOIN users au ON au.id = dt.assigned_by
`;

async function createForCheckout(checkoutId, db) {
  const task = await db.query(
    `INSERT INTO delivery_tasks (checkout_id) VALUES ($1) RETURNING id;`,
    [checkoutId]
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

async function listTasks({ riderId, status, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (riderId) add("dt.rider_id = ?", riderId);
  if (status) add("dt.status = ?", status);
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
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${TASK_SELECT} ${whereSql} ORDER BY dt.created_at
     LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function setAssignment(taskId, { riderId, assignedBy, previousRiderId, action, reason }, db) {
  await db.query(
    `
      UPDATE delivery_tasks
      SET rider_id = $2, status = 'assigned', assigned_by = $3, assigned_at = NOW(),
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

async function pickupStop(stopId, db) {
  const result = await db.query(
    `
      UPDATE delivery_stops SET status = 'picked_up', picked_up_at = NOW()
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
      WHERE ds.task_id = $1 ORDER BY o.id FOR UPDATE;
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
      WHERE ds.task_id = $1 AND ds.order_id = o.id;
    `,
    [taskId]
  );
  await db.query(
    `
      INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
      SELECT o.id, 'ready_for_pickup', 'out_for_delivery', $2, 'All checkout shops collected'
      FROM orders o JOIN delivery_stops ds ON ds.order_id = o.id
      WHERE ds.task_id = $1;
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

module.exports = {
  createForCheckout,
  findTask,
  lockCheckoutOrders,
  listTasks,
  setAssignment,
  rejectAssignment,
  acceptAssignment,
  findStop,
  pickupStop,
  setPickingUp,
  remainingStops,
  markOutForDelivery,
};
