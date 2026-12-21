const { query } = require("../../config/db");
const { toCamel, updateById } = require("../../utils/rows");

const defaultDb = { query };

async function getStoreReviewsSummary(storeId, db = defaultDb) {
  const [statsRes, distRes, deliveryRes] = await Promise.all([
    db.query(
      `
        SELECT COUNT(*)::int AS total_count,
               COALESCE(ROUND(AVG(rating)::numeric, 1), 0)::float8 AS average_rating
        FROM store_reviews
        WHERE store_id = $1;
      `,
      [storeId]
    ),
    db.query(
      `
        WITH stars AS (SELECT generate_series(1, 5) AS s)
        SELECT stars.s AS stars, COUNT(r.id)::int AS count
        FROM stars
        LEFT JOIN store_reviews r ON r.store_id = $1 AND r.rating = stars.s
        GROUP BY stars.s
        ORDER BY stars.s DESC;
      `,
      [storeId]
    ),
    db.query(
      `
        SELECT
          COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered_count,
          COUNT(*) FILTER (WHERE status IN ('delivered', 'delivery_failed'))::int AS completed_attempts
        FROM orders
        WHERE store_id = $1;
      `,
      [storeId]
    ),
  ]);

  const totalCount = Number(statsRes.rows[0]?.total_count || 0);
  const averageRating = Number(statsRes.rows[0]?.average_rating || 0);
  const distribution = distRes.rows.map((row) => {
    const count = Number(row.count || 0);
    return {
      stars: Number(row.stars),
      count,
      percentage: totalCount > 0 ? Math.round((count / totalCount) * 100) : 0,
    };
  });
  const delivered = Number(deliveryRes.rows[0]?.delivered_count || 0);
  const attempts = Number(deliveryRes.rows[0]?.completed_attempts || 0);
  const onTimePercent = attempts > 0 ? Math.round((delivered / attempts) * 100) : 100;

  return { averageRating, totalCount, distribution, onTimePercent };
}

async function listStoreReviews(storeId, { rating = null, page = 1, pageSize = 20 }) {
  const where = ["r.store_id = $1"];
  const params = [storeId];
  if (rating) {
    params.push(rating);
    where.push(`r.rating = $${params.length}`);
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;

  const totalQuery = query(`SELECT COUNT(*)::int AS total FROM store_reviews r ${whereSql};`, [...params]);
  totalQuery.catch(() => {});

  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT r.id, r.store_id, r.order_id, r.customer_id, r.customer_name,
             r.rating, r.comment, r.vendor_reply, r.replied_at, r.created_at, r.updated_at
      FROM store_reviews r
      ${whereSql}
      ORDER BY r.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );

  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findReviewById(reviewId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT r.id, r.store_id, s.vendor_id, r.order_id, r.customer_name,
             r.rating, r.comment, r.vendor_reply, r.replied_at, r.created_at
      FROM store_reviews r
      JOIN stores s ON s.id = r.store_id
      WHERE r.id = $1;
    `,
    [reviewId]
  );
  return toCamel(result.rows[0]);
}

async function saveReviewReply(reviewId, reply, userId, db = defaultDb) {
  const result = await db.query(
    `
      UPDATE store_reviews
      SET vendor_reply = $2, replied_at = NOW(), replied_by_user_id = $3
      WHERE id = $1
      RETURNING id, store_id, order_id, customer_name, rating, comment, vendor_reply, replied_at, created_at;
    `,
    [reviewId, reply, userId]
  );
  return toCamel(result.rows[0]);
}

async function listSupportTickets(vendorId, { page = 1, pageSize = 30 } = {}) {
  const totalQuery = query(
    "SELECT COUNT(*)::int AS total FROM vendor_support_tickets WHERE vendor_id = $1;",
    [vendorId]
  );
  totalQuery.catch(() => {});

  const rows = await query(
    `
      SELECT t.id, t.ticket_code, t.vendor_id, t.store_id, t.category,
             t.reference_text, t.message, t.status, t.created_at, t.updated_at,
             COALESCE(
               (SELECT json_agg(json_build_object(
                 'id', r.id,
                 'authorRole', r.author_role,
                 'message', r.message,
                 'createdAt', r.created_at
               ) ORDER BY r.created_at)
               FROM vendor_support_replies r WHERE r.ticket_id = t.id),
               '[]'::json
             ) AS replies
      FROM vendor_support_tickets t
      WHERE t.vendor_id = $1
      ORDER BY t.created_at DESC
      LIMIT $2 OFFSET $3;
    `,
    [vendorId, pageSize, (page - 1) * pageSize]
  );

  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findSupportTicket(ticketId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT t.id, t.ticket_code, t.vendor_id, t.store_id, t.category,
             t.reference_text, t.message, t.status, t.created_at, t.updated_at,
             COALESCE(
               (SELECT json_agg(json_build_object(
                 'id', r.id,
                 'authorRole', r.author_role,
                 'message', r.message,
                 'createdAt', r.created_at
               ) ORDER BY r.created_at)
               FROM vendor_support_replies r WHERE r.ticket_id = t.id),
               '[]'::json
             ) AS replies
      FROM vendor_support_tickets t
      WHERE t.id = $1;
    `,
    [ticketId]
  );
  return toCamel(result.rows[0]);
}

async function createSupportTicket(ticket, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO vendor_support_tickets (
        ticket_code, vendor_id, store_id, category, reference_text, message, status, created_by_user_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)
      RETURNING id;
    `,
    [
      ticket.ticketCode,
      ticket.vendorId,
      ticket.storeId || null,
      ticket.category,
      ticket.reference || null,
      ticket.message,
      ticket.createdByUserId || null,
    ]
  );
  return findSupportTicket(result.rows[0].id, db);
}

async function addSupportReply(ticketId, { authorUserId, authorRole = "vendor", message }, db = defaultDb) {
  await db.query(
    `
      INSERT INTO vendor_support_replies (ticket_id, author_user_id, author_role, message)
      VALUES ($1, $2, $3, $4);
    `,
    [ticketId, authorUserId || null, authorRole, message]
  );
  return findSupportTicket(ticketId, db);
}

async function listStoreStaff(storeId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT id, vendor_id, store_id, name, phone, access_level, is_enabled, created_at, updated_at
      FROM store_staff
      WHERE store_id = $1
      ORDER BY created_at DESC;
    `,
    [storeId]
  );
  return result.rows.map(toCamel);
}

async function findStoreStaffById(storeId, staffId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT id, vendor_id, store_id, name, phone, access_level, is_enabled, created_at, updated_at
      FROM store_staff
      WHERE id = $1 AND store_id = $2;
    `,
    [staffId, storeId]
  );
  return toCamel(result.rows[0]);
}

async function findStoreStaffByPhone(storeId, phone, db = defaultDb) {
  const result = await db.query(
    "SELECT id FROM store_staff WHERE store_id = $1 AND phone = $2;",
    [storeId, phone]
  );
  return result.rows[0]?.id ?? null;
}

async function createStoreStaff(staff, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO store_staff (vendor_id, store_id, name, phone, access_level, is_enabled, added_by_user_id)
      VALUES ($1, $2, $3, $4, $5, TRUE, $6)
      RETURNING id, vendor_id, store_id, name, phone, access_level, is_enabled, created_at, updated_at;
    `,
    [
      staff.vendorId,
      staff.storeId,
      staff.name,
      staff.phone,
      staff.accessLevel,
      staff.addedByUserId || null,
    ]
  );
  return toCamel(result.rows[0]);
}

async function updateStoreStaff(storeId, staffId, changes, db = defaultDb) {
  await updateById(db, "store_staff", staffId, changes, {
    name: "name",
    accessLevel: "access_level",
    isEnabled: "is_enabled",
  });
  return findStoreStaffById(storeId, staffId, db);
}

async function deleteStoreStaff(storeId, staffId, db = defaultDb) {
  const result = await db.query(
    "DELETE FROM store_staff WHERE id = $1 AND store_id = $2 RETURNING id;",
    [staffId, storeId]
  );
  return Boolean(result.rows[0]);
}

module.exports = {
  getStoreReviewsSummary,
  listStoreReviews,
  findReviewById,
  saveReviewReply,
  listSupportTickets,
  findSupportTicket,
  createSupportTicket,
  addSupportReply,
  listStoreStaff,
  findStoreStaffById,
  findStoreStaffByPhone,
  createStoreStaff,
  updateStoreStaff,
  deleteStoreStaff,
};
