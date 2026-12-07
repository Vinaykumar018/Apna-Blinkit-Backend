const { query } = require("../../config/db");
const { toCamel, updateById } = require("../../utils/rows");
const storage = require("../../services/storage");

const toCategory = (row) => storage.withImageUrl(toCamel(row));

const defaultDb = { query };

const CATEGORY_SELECT = `
  SELECT c.id, c.parent_id, p.name AS parent_name, c.name, c.slug, c.sort_order, c.is_active, c.image_key,
         (SELECT COUNT(*)::int FROM categories ch WHERE ch.parent_id = c.id) AS child_count,
         (SELECT COUNT(*)::int FROM products pr WHERE pr.category_id = c.id) AS product_count,
         (SELECT COUNT(*)::int FROM products pr WHERE pr.category_id = c.id AND pr.is_active) AS active_product_count,
         c.created_at, c.updated_at
  FROM categories c
  LEFT JOIN categories p ON p.id = c.parent_id
`;

/** Top-level categories first, then their subcategories, each in display order. */
const TREE_ORDER = "ORDER BY COALESCE(p.sort_order, c.sort_order), COALESCE(p.name, c.name), c.parent_id NULLS FIRST, c.sort_order, c.name";

async function listAll() {
  const result = await query(`${CATEGORY_SELECT} ${TREE_ORDER};`);
  return result.rows.map(toCategory);
}

/** Active categories whose parent (if any) is also active, for the apps. */
async function listActive() {
  const result = await query(
    `${CATEGORY_SELECT} WHERE c.is_active AND (c.parent_id IS NULL OR p.is_active) ${TREE_ORDER};`
  );
  return result.rows.map(toCategory);
}

async function findById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM categories WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${CATEGORY_SELECT} WHERE c.id = $1;`, [id]);
  return toCategory(result.rows[0]);
}

async function slugTaken(slug, db = defaultDb) {
  const result = await db.query("SELECT 1 FROM categories WHERE slug = $1;", [slug]);
  return result.rowCount > 0;
}

async function create({ name, slug, parentId, sortOrder }, db) {
  const result = await db.query(
    `INSERT INTO categories (name, slug, parent_id, sort_order, is_active) VALUES ($1, $2, $3, $4, TRUE) RETURNING id;`,
    [name, slug, parentId ?? null, sortOrder ?? 0]
  );
  return result.rows[0].id;
}

async function update(id, changes, db) {
  return updateById(db, "categories", id, changes, {
    name: "name",
    parentId: "parent_id",
    sortOrder: "sort_order",
    isActive: "is_active",
  });
}

/** Sets (or clears, with null) the picture and returns the key it replaced. */
async function setImageKey(id, imageKey, db) {
  const result = await db.query(
    `UPDATE categories c SET image_key = $2 FROM (SELECT image_key FROM categories WHERE id = $1) old
     WHERE c.id = $1 RETURNING old.image_key AS previous_key;`,
    [id, imageKey]
  );
  return result.rows[0].previous_key;
}

module.exports = { listAll, listActive, findById, slugTaken, create, update, setImageKey };
