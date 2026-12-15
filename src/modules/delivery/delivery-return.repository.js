const { toCamel } = require("../../utils/rows");

async function listPickedItems(taskId, db) {
  const result = await db.query(
    `SELECT oi.id AS order_item_id, oi.order_id, oi.variant_id, oi.product_name, oi.variant_name,
            oi.quantity, oi.stock_held, o.store_name
     FROM delivery_stops ds JOIN order_items oi ON oi.order_id = ds.order_id
     JOIN orders o ON o.id = ds.order_id
     WHERE ds.task_id = $1 AND ds.status = 'picked_up'
     ORDER BY ds.stop_order, oi.product_name, oi.id;`,
    [taskId]
  );
  return result.rows.map(toCamel);
}

async function findInspection(taskId, db) {
  const result = await db.query("SELECT * FROM delivery_returns WHERE task_id = $1;", [taskId]);
  const inspection = toCamel(result.rows[0]);
  if (!inspection) return null;
  const items = await db.query(
    `SELECT order_item_id, sellable_quantity, damaged_quantity, missing_quantity
     FROM delivery_return_items WHERE return_id = $1 ORDER BY order_item_id;`,
    [inspection.id]
  );
  return { ...inspection, items: items.rows.map(toCamel) };
}

async function saveInspection(taskId, exceptionId, actorId, note, items, db) {
  const result = await db.query(
    `INSERT INTO delivery_returns (task_id, exception_id, inspected_by, note)
     VALUES ($1, $2, $3, $4) RETURNING *;`,
    [taskId, exceptionId, actorId, note]
  );
  const inspection = toCamel(result.rows[0]);
  await db.query(
    `INSERT INTO delivery_return_items (return_id, order_item_id, sellable_quantity, damaged_quantity, missing_quantity)
     SELECT $1, item.id, item.sellable, item.damaged, item.missing
     FROM unnest($2::uuid[], $3::int[], $4::int[], $5::int[]) AS item(id, sellable, damaged, missing);`,
    [inspection.id, items.map((item) => item.orderItemId), items.map((item) => item.sellableQuantity),
      items.map((item) => item.damagedQuantity), items.map((item) => item.missingQuantity)]
  );
  return { ...inspection, items };
}

async function markReturned(taskId, actorId, reason, db) {
  await db.query(
    `WITH returned AS (
       UPDATE orders o SET status = 'delivery_failed'
       FROM delivery_stops ds
       WHERE ds.order_id = o.id AND ds.task_id = $1 AND ds.status = 'picked_up' AND o.status = 'out_for_delivery'
       RETURNING o.id
     )
     INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
     SELECT id, 'out_for_delivery', 'delivery_failed', $2, $3 FROM returned;`,
    [taskId, actorId, reason]
  );
  await db.query(
    `UPDATE delivery_tasks SET status = 'failed', completed_at = NOW(), failure_reason = $2,
       otp_failed_attempts = 0, otp_locked_until = NULL WHERE id = $1;`,
    [taskId, reason]
  );
}

async function findCashObservation(taskId, db) {
  const result = await db.query("SELECT * FROM delivery_cod_observations WHERE task_id = $1;", [taskId]);
  return toCamel(result.rows[0]);
}

async function saveCashObservation(taskId, exceptionId, actorId, { amountPaise, note }, db) {
  const result = await db.query(
    `INSERT INTO delivery_cod_observations (task_id, exception_id, amount_paise, note, recorded_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *;`,
    [taskId, exceptionId, amountPaise, note, actorId]
  );
  return toCamel(result.rows[0]);
}

module.exports = { listPickedItems, findInspection, saveInspection, markReturned, findCashObservation, saveCashObservation };
