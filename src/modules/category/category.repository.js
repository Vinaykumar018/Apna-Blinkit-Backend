const { query } = require("../../config/db");

async function listCategories() {
  const result = await query(
    "SELECT id, parent_id, name, slug, sort_order, is_active, created_at FROM categories WHERE is_active = TRUE ORDER BY sort_order, name;"
  );
  return result.rows;
}

async function createCategory({ name }) {
  const slug = name.toLowerCase().trim().replace(/\s+/g, "-");
  const result = await query(
    `
      INSERT INTO categories (name, slug, is_active)
      VALUES ($1, $2, TRUE)
      RETURNING id, parent_id, name, slug, sort_order, is_active, created_at;
    `,
    [name.trim(), slug]
  );
  return result.rows[0];
}

module.exports = { listCategories, createCategory };
