const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");

const USER_SELECT = `
  SELECT u.id, u.name, u.email, u.phone, u.role, u.is_active, u.phone_verified_at,
         u.last_login_at, u.created_at, u.updated_at,
         (SELECT COUNT(*)::int FROM auth_sessions s
          WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS active_sessions
  FROM users u
`;

async function listUsers({ role, isActive, search, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  if (role) add("u.role = ?", role);
  if (isActive !== undefined) add("u.is_active = ?", isActive);
  if (search) add("(u.name ILIKE ? OR u.phone ILIKE ? OR u.email ILIKE ?)", likePattern(search));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(`SELECT COUNT(*)::int AS total FROM users u ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${USER_SELECT} ${whereSql} ORDER BY u.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findUser(id, db = { query }) {
  const result = await db.query(`${USER_SELECT} WHERE u.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

module.exports = { listUsers, findUser };
