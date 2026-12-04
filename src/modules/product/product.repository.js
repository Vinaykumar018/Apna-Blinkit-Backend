const { query } = require("../../config/db");
const { toCamel, likePattern, updateById } = require("../../utils/rows");
const storage = require("../../services/storage");

const defaultDb = { query };

// The main picture is the first one in display order.
const MAIN_IMAGE_KEY = `SELECT pi.storage_key FROM product_images pi WHERE pi.product_id = p.id
          ORDER BY pi.sort_order, pi.created_at LIMIT 1`;

const toProduct = (row) => storage.withImageUrl(toCamel(row));

const PRODUCT_SELECT = `
  SELECT p.id, p.category_id, c.name AS category_name, c.parent_id AS category_parent_id,
         c.is_active AS category_is_active, p.name, p.slug, p.brand, p.description,
         p.search_aliases, p.hsn_code, p.is_restricted, p.is_active,
         (SELECT COUNT(*)::int FROM product_variants v WHERE v.product_id = p.id) AS variant_count,
         (SELECT COUNT(*)::int FROM product_variants v WHERE v.product_id = p.id AND v.is_active) AS active_variant_count,
         (SELECT string_agg(v.name, ', ' ORDER BY v.sort_order, v.created_at, v.name)
          FROM product_variants v WHERE v.product_id = p.id AND v.is_active) AS variant_names,
         (${MAIN_IMAGE_KEY}) AS image_key,
         p.created_by, p.updated_by, p.created_at, p.updated_at
  FROM products p
  JOIN categories c ON c.id = p.category_id
`;

const VARIANT_SELECT = `
  SELECT v.id, v.product_id, v.name, v.sku, v.barcode, v.base_unit,
         v.unit_quantity::float8 AS unit_quantity, v.sort_order, v.is_active, v.created_at, v.updated_at
  FROM product_variants v
`;

async function listProducts({ search, categoryId, isActive, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };
  // A parent category also finds the products of its subcategories.
  if (categoryId) add("(p.category_id = ? OR c.parent_id = ?)", categoryId);
  if (isActive !== undefined) add("p.is_active = ?", isActive);
  if (search) {
    params.push(likePattern(search));
    const n = `$${params.length}`;
    where.push(`(p.name ILIKE ${n} OR p.brand ILIKE ${n} OR array_to_string(p.search_aliases, ' ') ILIKE ${n}
      OR EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND (v.sku ILIKE ${n} OR v.barcode ILIKE ${n})))`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM products p JOIN categories c ON c.id = p.category_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${PRODUCT_SELECT} ${whereSql} ORDER BY p.name LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );
  return { items: rows.rows.map(toProduct), total: (await totalQuery).rows[0].total };
}

async function findProductById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM products WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${PRODUCT_SELECT} WHERE p.id = $1;`, [id]);
  return toProduct(result.rows[0]);
}

async function slugTaken(slug, db = defaultDb) {
  const result = await db.query("SELECT 1 FROM products WHERE slug = $1;", [slug]);
  return result.rowCount > 0;
}

async function createProduct(product, db) {
  const result = await db.query(
    `
      INSERT INTO products (category_id, name, slug, brand, description, search_aliases, hsn_code,
                            is_restricted, created_by, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
      RETURNING id;
    `,
    [
      product.categoryId,
      product.name,
      product.slug,
      product.brand ?? null,
      product.description ?? null,
      product.searchAliases ?? [],
      product.hsnCode ?? null,
      product.isRestricted ?? false,
      product.actorId,
    ]
  );
  return result.rows[0].id;
}

async function updateProduct(id, changes, db) {
  return updateById(db, "products", id, changes, {
    categoryId: "category_id",
    name: "name",
    brand: "brand",
    description: "description",
    searchAliases: "search_aliases",
    hsnCode: "hsn_code",
    isRestricted: "is_restricted",
    isActive: "is_active",
    updatedBy: "updated_by",
  });
}

async function listVariants(productId, db = defaultDb) {
  const result = await db.query(
    `${VARIANT_SELECT} WHERE v.product_id = $1 ORDER BY v.sort_order, v.created_at, v.name;`,
    [productId]
  );
  return result.rows.map(toCamel);
}

/** Pack sizes with their product, for pickers (e.g. adding a listing). */
async function searchVariants({ search, isActive, page, pageSize }) {
  const where = [];
  const params = [];
  if (search) {
    params.push(likePattern(search));
    const n = `$${params.length}`;
    where.push(`(p.name ILIKE ${n} OR p.brand ILIKE ${n} OR v.name ILIKE ${n} OR v.sku ILIKE ${n} OR v.barcode ILIKE ${n})`);
  }
  if (isActive !== undefined) {
    params.push(isActive);
    where.push(`v.is_active = $${params.length} AND p.is_active = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const from = "FROM product_variants v JOIN products p ON p.id = v.product_id";
  const totalQuery = query(`SELECT COUNT(*)::int AS total ${from} ${whereSql};`, [...params]);
  totalQuery.catch(() => {});
  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT v.id, v.product_id, p.name AS product_name, p.brand, v.name, v.sku, v.barcode,
             v.base_unit, v.unit_quantity::float8 AS unit_quantity, v.is_active, p.is_active AS product_is_active
      ${from} ${whereSql}
      ORDER BY p.name, v.sort_order
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findVariantById(id, db = defaultDb) {
  const result = await db.query(`${VARIANT_SELECT} WHERE v.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function skuTaken(sku, db = defaultDb) {
  const result = await db.query("SELECT 1 FROM product_variants WHERE sku = $1;", [sku]);
  return result.rowCount > 0;
}

async function createVariant(productId, variant, db) {
  const result = await db.query(
    `
      INSERT INTO product_variants (product_id, name, sku, barcode, base_unit, unit_quantity, sort_order)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id;
    `,
    [
      productId,
      variant.name,
      variant.sku,
      variant.barcode ?? null,
      variant.baseUnit,
      variant.unitQuantity,
      variant.sortOrder ?? 0,
    ]
  );
  return result.rows[0].id;
}

async function updateVariant(id, changes, db) {
  return updateById(db, "product_variants", id, changes, {
    name: "name",
    sku: "sku",
    barcode: "barcode",
    baseUnit: "base_unit",
    unitQuantity: "unit_quantity",
    sortOrder: "sort_order",
    isActive: "is_active",
  });
}

// ---------------------------------------------------------------- images

function toImage(row) {
  if (!row) return null;
  const { storageKey, ...image } = toCamel(row);
  return { ...image, url: storage.publicUrl(storageKey), storageKey };
}

const IMAGE_SELECT = `SELECT id, product_id, storage_key, content_type, size_bytes, sort_order, created_at FROM product_images`;

/** A product's pictures in display order; the first is the main one. */
async function listImages(productId, db = defaultDb) {
  const result = await db.query(`${IMAGE_SELECT} WHERE product_id = $1 ORDER BY sort_order, created_at;`, [productId]);
  return result.rows.map(toImage);
}

/** Adds a picture after the existing ones. */
async function createImage({ productId, storageKey, contentType, sizeBytes, actorId }, db) {
  const result = await db.query(
    `
      INSERT INTO product_images (product_id, storage_key, content_type, size_bytes, sort_order, created_by)
      VALUES ($1, $2, $3, $4,
              (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM product_images WHERE product_id = $1), $5)
      RETURNING id;
    `,
    [productId, storageKey, contentType, sizeBytes, actorId]
  );
  return result.rows[0].id;
}

async function deleteImage(id, db) {
  await db.query("DELETE FROM product_images WHERE id = $1;", [id]);
}

/** Sets the display order to the order of the given ids. */
async function setImageOrder(productId, imageIds, db) {
  await db.query(
    `
      UPDATE product_images pi SET sort_order = o.position - 1
      FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE pi.id = o.id AND pi.product_id = $1;
    `,
    [productId, imageIds]
  );
}

module.exports = {
  listImages,
  createImage,
  deleteImage,
  setImageOrder,
  listProducts,
  findProductById,
  slugTaken,
  createProduct,
  updateProduct,
  listVariants,
  findVariantById,
  searchVariants,
  skuTaken,
  createVariant,
  updateVariant,
};
