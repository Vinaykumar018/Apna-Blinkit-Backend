const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");

/**
 * Record who changed what. Pass the transaction client so the log entry is
 * saved together with the change it describes, or not at all.
 */
async function record(db, { actorId, action, entityType, entityId, before = null, after = null }) {
  await db.query(
    `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, before_data, after_data)
      VALUES ($1, $2, $3, $4, $5, $6);
    `,
    [
      actorId,
      action,
      entityType,
      entityId,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
    ]
  );
}

async function list({ entityType, entityId, actorId, page, pageSize }) {
  const where = [];
  const params = [];
  if (entityType) {
    params.push(entityType);
    where.push(`a.entity_type = $${params.length}`);
  }
  if (entityId) {
    params.push(entityId);
    where.push(`a.entity_id = $${params.length}`);
  }
  if (actorId) {
    params.push(actorId);
    where.push(`a.actor_user_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total FROM audit_logs a ${whereSql}`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT a.id, a.action, a.entity_type, a.entity_id, a.before_data, a.after_data, a.created_at,
             a.actor_user_id, u.name AS actor_name, u.role AS actor_role
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_user_id
      ${whereSql}
      ORDER BY a.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

module.exports = { record, list };
