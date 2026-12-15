const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");

async function findByReportId(taskId, reportId, db) {
  const result = await db.query(
    "SELECT * FROM delivery_exceptions WHERE task_id = $1 AND client_report_id = $2;",
    [taskId, reportId]
  );
  return toCamel(result.rows[0]);
}

async function findById(taskId, exceptionId, db) {
  const result = await db.query("SELECT * FROM delivery_exceptions WHERE task_id = $1 AND id = $2;", [
    taskId, exceptionId,
  ]);
  return toCamel(result.rows[0]);
}

async function create(task, riderId, report, db) {
  const result = await db.query(
    `INSERT INTO delivery_exceptions (task_id, client_report_id, reported_by, task_status_at_report, reason, notes)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *;`,
    [task.id, report.clientReportId, riderId, task.status, report.reason, report.notes ?? null]
  );
  return toCamel(result.rows[0]);
}

async function resolve(exceptionId, actorId, resolution, note, db) {
  const result = await db.query(
    `UPDATE delivery_exceptions
     SET resolved_at = clock_timestamp(), resolved_by = $2, resolution = $3, resolution_note = $4
     WHERE id = $1 AND resolved_at IS NULL RETURNING *;`,
    [exceptionId, actorId, resolution, note]
  );
  return toCamel(result.rows[0]);
}

async function list({ taskId, status = "open", page, pageSize }) {
  const values = taskId ? [taskId] : [];
  const statusCondition = status === "resolved" ? "IS NOT NULL" : "IS NULL";
  const where = `WHERE de.resolved_at ${statusCondition}${taskId ? " AND de.task_id = $1" : ""}`;
  const from = `FROM delivery_exceptions de JOIN delivery_tasks dt ON dt.id = de.task_id
                JOIN checkouts ck ON ck.id = dt.checkout_id ${where}`;
  const count = await query(`SELECT COUNT(*)::int AS total ${from};`, values);
  const rows = await query(
    `SELECT de.*, dt.status AS task_status, ck.checkout_number ${from}
     ORDER BY de.reported_at DESC, de.id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    [...values, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: count.rows[0].total };
}

module.exports = { findByReportId, findById, create, resolve, list };
