// Admin views of what vendors and riders send from their apps: support
// requests, catalogue product requests, payout requests, COD cash deposits and
// store reviews. Each list is read-only SQL; changes go through the controller,
// which records an audit entry in the same transaction.
const { query } = require("../../config/db");
const { toCamel, likePattern } = require("../../utils/rows");

const defaultDb = { query };

/** Adds `column = $n` / ILIKE filters and returns { whereSql, params }. */
function filters(conditions) {
  const where = [];
  const params = [];
  for (const [sql, value] of conditions) {
    if (value === undefined || value === null || value === "") continue;
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  }
  return { whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

async function paged(baseSql, conditions, orderSql, { page = 1, pageSize = 20 }) {
  const { whereSql, params } = filters(conditions);
  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*)::int AS total FROM (${baseSql}) x ${whereSql};`, params),
    query(
      `SELECT * FROM (${baseSql}) x ${whereSql} ORDER BY ${orderSql}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2};`,
      [...params, pageSize, (page - 1) * pageSize]
    ),
  ]);
  return { items: rows.rows.map(toCamel), total: count.rows[0].total };
}

// ---------------------------------------------------------------- Support requests

const TICKETS_SQL = `
  SELECT t.id, 'vendor' AS party, t.ticket_code, t.category, t.reference_text, t.message, t.status,
         t.created_at, t.updated_at, v.id AS party_id, v.business_name AS party_name, u.phone AS party_phone,
         s.name AS store_name,
         (SELECT COUNT(*)::int FROM vendor_support_replies r WHERE r.ticket_id = t.id) AS reply_count
  FROM vendor_support_tickets t
  JOIN vendors v ON v.id = t.vendor_id
  LEFT JOIN users u ON u.id = v.user_id
  LEFT JOIN stores s ON s.id = t.store_id
  UNION ALL
  SELECT t.id, 'rider' AS party, t.ticket_code, t.category, t.reference_text, t.message, t.status,
         t.created_at, t.updated_at, t.rider_id AS party_id, u.name AS party_name, u.phone AS party_phone,
         NULL AS store_name,
         (SELECT COUNT(*)::int FROM rider_support_replies r WHERE r.ticket_id = t.id) AS reply_count
  FROM rider_support_tickets t
  JOIN users u ON u.id = t.rider_id
`;

function listSupportTickets({ party, status, search, page, pageSize }) {
  const like = search ? likePattern(search) : null;
  return paged(
    TICKETS_SQL,
    [
      ["party = ?", party],
      ["status = ?", status],
      ["(ticket_code ILIKE ? OR party_name ILIKE ? OR message ILIKE ?)", like],
    ],
    "CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, created_at DESC",
    { page, pageSize }
  );
}

const TICKET_TABLES = {
  vendor: { tickets: "vendor_support_tickets", replies: "vendor_support_replies" },
  rider: { tickets: "rider_support_tickets", replies: "rider_support_replies" },
};

async function findSupportTicket(party, id, db = defaultDb) {
  const { rows } = await db.query(`SELECT * FROM (${TICKETS_SQL}) x WHERE party = $1 AND id = $2;`, [party, id]);
  const ticket = toCamel(rows[0]);
  if (!ticket) return null;
  const replies = await db.query(
    `SELECT r.id, r.author_role, r.message, r.created_at, u.name AS author_name
     FROM ${TICKET_TABLES[party].replies} r
     LEFT JOIN users u ON u.id = r.author_user_id
     WHERE r.ticket_id = $1 ORDER BY r.created_at;`,
    [id]
  );
  ticket.replies = replies.rows.map(toCamel);
  return ticket;
}

async function addSupportReply(party, id, { authorUserId, message }, db = defaultDb) {
  await db.query(
    `INSERT INTO ${TICKET_TABLES[party].replies} (ticket_id, author_user_id, author_role, message)
     VALUES ($1, $2, 'support', $3);`,
    [id, authorUserId, message]
  );
}

async function setSupportTicketStatus(party, id, status, db = defaultDb) {
  await db.query(`UPDATE ${TICKET_TABLES[party].tickets} SET status = $2 WHERE id = $1;`, [id, status]);
}

// ---------------------------------------------------------------- Product requests

const PRODUCT_REQUESTS_SQL = `
  SELECT pr.id, pr.product_name, pr.pack_size, pr.category_name, pr.notes, pr.status, pr.admin_note,
         pr.created_at, pr.updated_at, pr.vendor_id, v.business_name AS vendor_name,
         pr.store_id, s.name AS store_name
  FROM vendor_product_requests pr
  JOIN vendors v ON v.id = pr.vendor_id
  LEFT JOIN stores s ON s.id = pr.store_id
`;

function listProductRequests({ status, vendorId, search, page, pageSize }) {
  const like = search ? likePattern(search) : null;
  return paged(
    PRODUCT_REQUESTS_SQL,
    [
      ["status = ?", status],
      ["vendor_id = ?", vendorId],
      ["(product_name ILIKE ? OR vendor_name ILIKE ?)", like],
    ],
    "CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC",
    { page, pageSize }
  );
}

async function findProductRequest(id, db = defaultDb) {
  const { rows } = await db.query(`SELECT * FROM (${PRODUCT_REQUESTS_SQL}) x WHERE id = $1;`, [id]);
  return toCamel(rows[0]);
}

async function reviewProductRequest(id, { status, adminNote }, db = defaultDb) {
  await db.query(`UPDATE vendor_product_requests SET status = $2, admin_note = $3 WHERE id = $1;`, [
    id,
    status,
    adminNote,
  ]);
  return findProductRequest(id, db);
}

// ---------------------------------------------------------------- Payout requests

const PAYOUTS_SQL = `
  SELECT vs.id, 'vendor' AS party, vs.settlement_code, vs.amount_paise, vs.status, vs.bank_account_last4,
         vs.ifsc_code, vs.bank_name, vs.holder_name, vs.failure_reason, vs.requested_at, vs.settled_at,
         vs.vendor_id AS party_id, v.business_name AS party_name, s.name AS store_name
  FROM vendor_settlements vs
  JOIN vendors v ON v.id = vs.vendor_id
  LEFT JOIN stores s ON s.id = vs.store_id
  UNION ALL
  SELECT rs.id, 'rider' AS party, rs.settlement_code, rs.amount_paise, rs.status, rs.bank_account_last4,
         rs.ifsc_code, rs.bank_name, rs.holder_name, rs.failure_reason, rs.requested_at, rs.settled_at,
         rs.rider_id AS party_id, u.name AS party_name, NULL AS store_name
  FROM rider_settlements rs
  JOIN users u ON u.id = rs.rider_id
`;

const PAYOUT_TABLES = { vendor: "vendor_settlements", rider: "rider_settlements" };

function listPayouts({ party, status, search, page, pageSize }) {
  const like = search ? likePattern(search) : null;
  return paged(
    PAYOUTS_SQL,
    [
      ["party = ?", party],
      ["status = ?", status],
      ["(settlement_code ILIKE ? OR party_name ILIKE ?)", like],
    ],
    "CASE status WHEN 'processing' THEN 0 ELSE 1 END, requested_at DESC",
    { page, pageSize }
  );
}

async function findPayout(party, id, db = defaultDb) {
  const { rows } = await db.query(`SELECT * FROM (${PAYOUTS_SQL}) x WHERE party = $1 AND id = $2;`, [party, id]);
  return toCamel(rows[0]);
}

/** Locks the payout row so two staff cannot close it at once. */
async function lockPayout(party, id, db) {
  const { rows } = await db.query(`SELECT id, status FROM ${PAYOUT_TABLES[party]} WHERE id = $1 FOR UPDATE;`, [id]);
  return rows[0] || null;
}

async function closePayout(party, id, { status, failureReason }, db = defaultDb) {
  await db.query(
    `UPDATE ${PAYOUT_TABLES[party]}
     SET status = $2, failure_reason = $3, settled_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE NULL END
     WHERE id = $1;`,
    [id, status, failureReason]
  );
  return findPayout(party, id, db);
}

// ---------------------------------------------------------------- COD deposits

const COD_DEPOSITS_SQL = `
  SELECT d.id, d.deposit_code, d.amount_paise, d.note, d.status, d.deposited_at,
         d.rider_id, u.name AS rider_name, u.phone AS rider_phone
  FROM rider_cod_deposits d
  JOIN users u ON u.id = d.rider_id
`;

function listCodDeposits({ status, riderId, search, page, pageSize }) {
  const like = search ? likePattern(search) : null;
  return paged(
    COD_DEPOSITS_SQL,
    [
      ["status = ?", status],
      ["rider_id = ?", riderId],
      ["(deposit_code ILIKE ? OR rider_name ILIKE ?)", like],
    ],
    "CASE status WHEN 'deposited' THEN 0 ELSE 1 END, deposited_at DESC",
    { page, pageSize }
  );
}

async function findCodDeposit(id, db = defaultDb) {
  const { rows } = await db.query(`SELECT * FROM (${COD_DEPOSITS_SQL}) x WHERE id = $1;`, [id]);
  return toCamel(rows[0]);
}

async function verifyCodDeposit(id, db = defaultDb) {
  const { rowCount } = await db.query(
    `UPDATE rider_cod_deposits SET status = 'verified' WHERE id = $1 AND status = 'deposited';`,
    [id]
  );
  return rowCount === 1;
}

// ---------------------------------------------------------------- Reviews

const REVIEWS_SQL = `
  SELECT r.id, r.store_id, s.name AS store_name, r.order_id, o.order_number, r.customer_name,
         r.rating, r.comment, r.vendor_reply, r.replied_at, r.created_at
  FROM store_reviews r
  JOIN stores s ON s.id = r.store_id
  LEFT JOIN orders o ON o.id = r.order_id
`;

function listReviews({ storeId, rating, page, pageSize }) {
  return paged(
    REVIEWS_SQL,
    [
      ["store_id = ?", storeId],
      ["rating = ?", rating],
    ],
    "created_at DESC",
    { page, pageSize }
  );
}

module.exports = {
  listSupportTickets,
  findSupportTicket,
  addSupportReply,
  setSupportTicketStatus,
  listProductRequests,
  findProductRequest,
  reviewProductRequest,
  listPayouts,
  findPayout,
  lockPayout,
  closePayout,
  listCodDeposits,
  findCodDeposit,
  verifyCodDeposit,
  listReviews,
};
