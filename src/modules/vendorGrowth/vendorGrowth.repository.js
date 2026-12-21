const { query } = require("../../config/db");
const storage = require("../../services/storage");
const { toCamel, likePattern } = require("../../utils/rows");

const defaultDb = { query };

async function searchCatalogVariants({ storeId = null, search = "", unlistedOnly = false, page = 1, pageSize = 50 }) {
  const where = ["p.is_active = TRUE", "pv.is_active = TRUE", "c.is_active = TRUE"];
  const params = [];

  if (storeId && unlistedOnly) {
    params.push(storeId);
    where.push(
      `NOT EXISTS (SELECT 1 FROM store_listings sl WHERE sl.store_id = $${params.length} AND sl.variant_id = pv.id AND sl.is_active = TRUE)`
    );
  }
  if (search) {
    params.push(likePattern(search));
    const idx = params.length;
    where.push(
      `(p.name ILIKE $${idx} OR pv.name ILIKE $${idx} OR pv.sku ILIKE $${idx} OR COALESCE(p.brand, '') ILIKE $${idx} OR c.name ILIKE $${idx})`
    );
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;
  const totalQuery = query(
    `
      SELECT COUNT(*)::int AS total
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      ${whereSql};
    `,
    [...params]
  );
  totalQuery.catch(() => {});

  const storeJoinParam = storeId ? `$${params.length + 1}` : null;
  if (storeId) params.push(storeId);
  params.push(pageSize, (page - 1) * pageSize);

  const rows = await query(
    `
      SELECT pv.id AS variant_id,
             p.id AS product_id,
             p.name AS product_name,
             pv.name AS variant_name,
             pv.sku,
             c.name AS category_name,
             p.brand,
             (SELECT pi.storage_key FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order, pi.created_at LIMIT 1) AS image_key,
             COALESCE(
               (SELECT sl2.price_paise FROM store_listings sl2 WHERE sl2.variant_id = pv.id AND sl2.is_active ORDER BY sl2.updated_at DESC LIMIT 1),
               0
             )::int AS price_paise,
             (SELECT sl2.mrp_paise FROM store_listings sl2 WHERE sl2.variant_id = pv.id AND sl2.is_active ORDER BY sl2.updated_at DESC LIMIT 1) AS mrp_paise,
             ${storeJoinParam ? `EXISTS (SELECT 1 FROM store_listings sls WHERE sls.store_id = ${storeJoinParam} AND sls.variant_id = pv.id AND sls.is_active)` : "FALSE"} AS is_listed
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      ${whereSql}
      ORDER BY p.name, pv.sort_order, pv.name
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );

  const items = rows.rows.map((row) => {
    const out = toCamel(row);
    const { imageKey, ...rest } = out;
    return {
      ...rest,
      imageUrl: storage.publicUrl(imageKey),
    };
  });

  return { items, total: (await totalQuery).rows[0].total };
}

async function listProductRequests(vendorId, { page = 1, pageSize = 30 } = {}) {
  const totalQuery = query(
    "SELECT COUNT(*)::int AS total FROM vendor_product_requests WHERE vendor_id = $1;",
    [vendorId]
  );
  totalQuery.catch(() => {});

  const rows = await query(
    `
      SELECT id, vendor_id, store_id, product_name, pack_size, category_name,
             notes, status, admin_note, created_at, updated_at
      FROM vendor_product_requests
      WHERE vendor_id = $1
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3;
    `,
    [vendorId, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function createProductRequest(input, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO vendor_product_requests (
        vendor_id, store_id, product_name, pack_size, category_name, notes, requested_by_user_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, vendor_id, store_id, product_name, pack_size, category_name,
                notes, status, admin_note, created_at, updated_at;
    `,
    [
      input.vendorId,
      input.storeId || null,
      input.productName,
      input.packSize || null,
      input.categoryName || null,
      input.notes || null,
      input.requestedByUserId || null,
    ]
  );
  return toCamel(result.rows[0]);
}

async function listStoreCategories(storeId, db = defaultDb) {
  const [globalRes, customRes, countsRes] = await Promise.all([
    db.query("SELECT id, name FROM categories WHERE is_active = TRUE ORDER BY sort_order, name;"),
    db.query("SELECT id, name, created_at FROM store_categories WHERE store_id = $1 ORDER BY name;", [storeId]),
    db.query(
      `
        SELECT c.name AS category_name, COUNT(*)::int AS count
        FROM store_listings sl
        JOIN product_variants pv ON pv.id = sl.variant_id
        JOIN products p ON p.id = pv.product_id
        JOIN categories c ON c.id = p.category_id
        WHERE sl.store_id = $1 AND sl.is_active = TRUE
        GROUP BY c.name;
      `,
      [storeId]
    ),
  ]);

  const countByName = new Map();
  for (const row of countsRes.rows) {
    countByName.set(row.category_name.toLowerCase(), Number(row.count || 0));
  }

  const byKey = new Map();
  for (const row of globalRes.rows) {
    const key = row.name.trim().toLowerCase();
    const count = countByName.get(key) || 0;
    byKey.set(key, {
      id: row.id,
      name: row.name,
      count,
      isGlobal: true,
      canDelete: false,
    });
  }

  for (const row of customRes.rows) {
    const key = row.name.trim().toLowerCase();
    if (!byKey.has(key)) {
      const count = countByName.get(key) || 0;
      byKey.set(key, {
        id: row.id,
        name: row.name,
        count,
        isGlobal: false,
        canDelete: count === 0,
      });
    }
  }

  return Array.from(byKey.values());
}

async function findStoreCategoryByName(storeId, name, db = defaultDb) {
  const existingGlobal = await db.query(
    "SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1;",
    [name]
  );
  if (existingGlobal.rows[0]) return { ...toCamel(existingGlobal.rows[0]), isGlobal: true };

  const existingCustom = await db.query(
    "SELECT id, name FROM store_categories WHERE store_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1;",
    [storeId, name]
  );
  return existingCustom.rows[0] ? { ...toCamel(existingCustom.rows[0]), isGlobal: false } : null;
}

async function createStoreCategory(storeId, name, userId, db = defaultDb) {
  const res = await db.query(
    `
      INSERT INTO store_categories (store_id, name, created_by_user_id)
      VALUES ($1, $2, $3)
      RETURNING id, store_id, name, created_at;
    `,
    [storeId, name, userId || null]
  );
  return {
    id: res.rows[0].id,
    name: res.rows[0].name,
    count: 0,
    isGlobal: false,
    canDelete: true,
  };
}

async function deleteStoreCategory(storeId, categoryId, db = defaultDb) {
  const row = await db.query(
    "SELECT id, name FROM store_categories WHERE id = $1 AND store_id = $2;",
    [categoryId, storeId]
  );
  if (!row.rows[0]) return null;
  await db.query("DELETE FROM store_categories WHERE id = $1 AND store_id = $2;", [categoryId, storeId]);
  return toCamel(row.rows[0]);
}

function periodStartSql(period) {
  if (period === "today") {
    return "date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
  }
  if (period === "week") {
    return "date_trunc('week', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
  }
  if (period === "month") {
    return "date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
  }
  return "TIMESTAMPTZ '1970-01-01 00:00:00+00'";
}

async function getStoreAnalytics(storeId, { period = "month" } = {}) {
  const startSql = periodStartSql(period);

  const summaryRes = await query(
    `
      SELECT
        COUNT(*) FILTER (WHERE created_at >= (${startSql}) AND status <> 'cancelled')::int AS active_or_done_count,
        COUNT(*) FILTER (WHERE created_at >= (${startSql}) AND status = 'delivered')::int AS delivered_count,
        COALESCE(SUM(items_total_paise) FILTER (WHERE created_at >= (${startSql}) AND status <> 'cancelled'), 0)::bigint AS sales_paise,
        COALESCE(SUM(items_total_paise) FILTER (WHERE created_at >= (${startSql}) AND status = 'delivered'), 0)::bigint AS delivered_sales_paise,
        COUNT(DISTINCT customer_id) FILTER (WHERE created_at >= (${startSql}) AND status <> 'cancelled')::int AS customer_count,
        COALESCE(SUM(items_total_paise) FILTER (
          WHERE status <> 'cancelled'
            AND created_at >= date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
        ), 0)::bigint AS this_month_sales_paise,
        COALESCE(SUM(items_total_paise) FILTER (
          WHERE status <> 'cancelled'
            AND created_at >= (date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') - interval '1 month') AT TIME ZONE 'Asia/Kolkata'
            AND created_at < date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
        ), 0)::bigint AS last_month_sales_paise
      FROM orders
      WHERE store_id = $1;
    `,
    [storeId]
  );

  // Weekly 4-week buckets for BusinessAnalytics bar chart
  const weeklyRes = await query(
    `
      WITH weeks AS (
        SELECT generate_series(0, 3) AS idx
      )
      SELECT w.idx,
             COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
      FROM weeks w
      LEFT JOIN orders o
        ON o.store_id = $1
       AND o.status <> 'cancelled'
       AND o.created_at >= (NOW() - ((4 - w.idx) * interval '7 days'))
       AND o.created_at < (NOW() - ((3 - w.idx) * interval '7 days'))
      GROUP BY w.idx
      ORDER BY w.idx;
    `,
    [storeId]
  );

  // Trend series matching selected period
  let trendRes;
  if (period === "today") {
    trendRes = await query(
      `
        WITH buckets AS (
          SELECT generate_series(0, 5) AS b
        )
        SELECT (b.b * 4) AS start_hour,
               COUNT(o.id)::int AS order_count,
               COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
        FROM buckets b
        LEFT JOIN orders o
          ON o.store_id = $1
         AND o.status <> 'cancelled'
         AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
         AND FLOOR(EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'Asia/Kolkata')) / 4) = b.b
        GROUP BY b.b
        ORDER BY b.b;
      `,
      [storeId]
    );
  } else {
    const numDays = period === "week" ? 6 : 29;
    trendRes = await query(
      `
        WITH days AS (
          SELECT generate_series(
            ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - ${numDays}),
            (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
            interval '1 day'
          )::date AS day
        )
        SELECT TO_CHAR(d.day, period_fmt.fmt) AS label,
               COUNT(o.id)::int AS order_count,
               COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
        FROM days d
        CROSS JOIN (SELECT '${period === "week" ? "Dy" : "DD Mon"}'::text AS fmt) period_fmt
        LEFT JOIN orders o
          ON o.store_id = $1
         AND o.status <> 'cancelled'
         AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = d.day
        GROUP BY d.day, period_fmt.fmt
        ORDER BY d.day;
      `,
      [storeId]
    );
  }

  // Best selling products (from delivered orders in chosen period)
  const bestRes = await query(
    `
      SELECT oi.variant_id,
             pv.product_id,
             oi.product_name,
             oi.variant_name,
             c.name AS category_name,
             COALESCE(SUM(oi.quantity), 0)::int AS quantity_sold,
             COUNT(DISTINCT o.id)::int AS order_count,
             COALESCE(SUM(oi.line_total_paise), 0)::bigint AS sales_paise,
             (SELECT sl.id FROM store_listings sl WHERE sl.store_id = o.store_id AND sl.variant_id = oi.variant_id LIMIT 1) AS listing_id,
             (SELECT pi.storage_key FROM product_images pi WHERE pi.product_id = pv.product_id ORDER BY pi.sort_order, pi.created_at LIMIT 1) AS image_key
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      JOIN product_variants pv ON pv.id = oi.variant_id
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE o.store_id = $1
        AND o.status = 'delivered'
        AND o.created_at >= (${startSql})
      GROUP BY o.store_id, oi.variant_id, pv.product_id, oi.product_name, oi.variant_name, c.name
      ORDER BY sales_paise DESC, quantity_sold DESC
      LIMIT 25;
    `,
    [storeId]
  );

  const sRow = summaryRes.rows[0] || {};
  const salesPaise = Number(sRow.sales_paise || 0);
  const deliveredSalesPaise = Number(sRow.delivered_sales_paise || 0);
  const orderCount = Number(sRow.active_or_done_count || 0);
  const deliveredOrderCount = Number(sRow.delivered_count || 0);
  const customerCount = Number(sRow.customer_count || 0);
  const thisMonth = Number(sRow.this_month_sales_paise || 0);
  const lastMonth = Number(sRow.last_month_sales_paise || 0);
  const monthChangePct =
    lastMonth > 0
      ? Math.round(((thisMonth - lastMonth) / lastMonth) * 100)
      : thisMonth > 0
        ? 100
        : 0;
  const commissionPaise = Math.round(salesPaise * 0.1);
  const netPaise = salesPaise - commissionPaise;
  const averageOrderValuePaise = orderCount > 0 ? Math.round(salesPaise / orderCount) : 0;

  const trendPoints = trendRes.rows.map((row) => {
    const daySales = Number(row.sales_paise || 0);
    const dayNet = daySales - Math.round(daySales * 0.1);
    const label =
      row.label !== undefined
        ? row.label.trim()
        : `${String(row.start_hour).padStart(2, "0")}:00`;
    return {
      label,
      orderCount: Number(row.order_count || 0),
      salesPaise: daySales,
      netPaise: dayNet,
    };
  });

  const bestSellers = bestRes.rows.map((row) => {
    const out = toCamel(row);
    const { imageKey, ...rest } = out;
    return {
      ...rest,
      quantitySold: Number(out.quantitySold || 0),
      orderCount: Number(out.orderCount || 0),
      salesPaise: Number(out.salesPaise || 0),
      imageUrl: storage.publicUrl(imageKey),
    };
  });

  return {
    period,
    salesPaise,
    deliveredSalesPaise,
    commissionPaise,
    netPaise,
    orderCount,
    deliveredOrderCount,
    customerCount,
    averageOrderValuePaise,
    monthChangePct,
    weeklySalesPaise: weeklyRes.rows.map((r) => Number(r.sales_paise || 0)),
    trendPoints,
    bestSellers,
  };
}

module.exports = {
  searchCatalogVariants,
  listProductRequests,
  createProductRequest,
  listStoreCategories,
  findStoreCategoryByName,
  createStoreCategory,
  deleteStoreCategory,
  getStoreAnalytics,
};
