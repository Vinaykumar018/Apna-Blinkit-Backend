/** Helpers for turning database rows into API objects. */

/** snake_case keys to camelCase: { is_active: true } -> { isActive: true }. */
function toCamel(row) {
  if (!row) return null;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())] = value;
  }
  return out;
}

function pageMeta({ page, pageSize }, total) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

/** URL-safe slug: "Bilhaur Town" -> "bilhaur-town". */
function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Escape % and _ so user search text is matched literally by ILIKE. */
function likePattern(text) {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * UPDATE one row by id with only the fields present in `changes`.
 * `columns` maps API field names to column names; both are fixed in code, so
 * user input never becomes SQL text.
 */
async function updateById(db, table, id, changes, columns) {
  const sets = [];
  const params = [];
  for (const [field, column] of Object.entries(columns)) {
    if (changes[field] !== undefined) {
      params.push(changes[field]);
      sets.push(`${column} = $${params.length}`);
    }
  }
  if (sets.length === 0) return null;
  params.push(id);
  const result = await db.query(
    `UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING id`,
    params
  );
  return result.rows[0] || null;
}

module.exports = { toCamel, pageMeta, slugify, likePattern, updateById };
