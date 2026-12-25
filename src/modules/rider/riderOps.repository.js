const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");

const defaultDb = { query };

function periodSql(period) {
  if (period === "today") return "date_trunc('day', NOW())";
  if (period === "week") return "NOW() - INTERVAL '7 days'";
  if (period === "month") return "NOW() - INTERVAL '30 days'";
  return "TIMESTAMPTZ '1970-01-01T00:00:00Z'";
}

async function getFinanceSummary(riderId, period = "today", db = defaultDb) {
  const sinceExpr = periodSql(period);
  const [taskRes, settleRes, codRes] = await Promise.all([
    db.query(
      `
        SELECT
          COUNT(*) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${sinceExpr}
          )::int AS deliveries_completed,
          COALESCE(SUM(totals.current_delivery_fee_paise) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${sinceExpr}
          ), 0)::bigint AS period_fee_paise,
          COALESCE(SUM(totals.current_total_paise) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${sinceExpr}
          ), 0)::bigint AS period_order_value_paise,
          COALESCE(SUM(
            GREATEST(0, EXTRACT(EPOCH FROM (dt.completed_at - COALESCE(dt.accepted_at, dt.assigned_at, dt.created_at)))) / 60.0
          ) FILTER (
            WHERE dt.status = 'delivered'
              AND COALESCE(dt.completed_at, dt.created_at) >= ${sinceExpr}
              AND dt.completed_at IS NOT NULL
          ), 0)::float8 AS active_minutes,
          COALESCE(SUM(totals.current_delivery_fee_paise) FILTER (
            WHERE dt.status = 'delivered'
          ), 0)::bigint AS lifetime_earnings_paise,
          COALESCE(SUM(totals.current_total_paise) FILTER (
            WHERE dt.status = 'delivered' AND ck.payment_method = 'cod'
          ), 0)::bigint AS cod_collected_paise
        FROM delivery_tasks dt
        JOIN checkouts ck ON ck.id = dt.checkout_id
        JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
        WHERE dt.rider_id = $1;
      `,
      [riderId]
    ),
    db.query(
      `
        SELECT
          COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::bigint AS total_settled_paise,
          COALESCE(SUM(amount_paise) FILTER (WHERE status = 'processing'), 0)::bigint AS pending_settlement_paise
        FROM rider_settlements
        WHERE rider_id = $1;
      `,
      [riderId]
    ),
    db.query(
      `
        SELECT COALESCE(SUM(amount_paise), 0)::bigint AS cod_deposited_paise
        FROM rider_cod_deposits
        WHERE rider_id = $1;
      `,
      [riderId]
    ),
  ]);

  const t = taskRes.rows[0] || {};
  const s = settleRes.rows[0] || {};
  const c = codRes.rows[0] || {};

  const deliveriesCompleted = Number(t.deliveries_completed || 0);
  const deliveryFeePaise = Number(t.period_fee_paise || 0);
  const incentivePaise = 0;
  const bonusPaise = 0;
  const adjustmentPaise = 0;
  const totalEarningsPaise = deliveryFeePaise + incentivePaise + bonusPaise + adjustmentPaise;
  const orderValueDeliveredPaise = Number(t.period_order_value_paise || 0);
  const onlineHours = Math.round((Number(t.active_minutes || 0) / 60) * 10) / 10;

  const lifetimeEarningsPaise = Number(t.lifetime_earnings_paise || 0);
  const totalSettledPaise = Number(s.total_settled_paise || 0);
  const pendingSettlementPaise = Number(s.pending_settlement_paise || 0);
  const availableForSettlementPaise = Math.max(
    0,
    lifetimeEarningsPaise - totalSettledPaise - pendingSettlementPaise
  );

  const codCollectedPaise = Number(t.cod_collected_paise || 0);
  const codDepositedPaise = Number(c.cod_deposited_paise || 0);
  const pendingCodPaise = Math.max(0, codCollectedPaise - codDepositedPaise);

  return {
    period,
    deliveriesCompleted,
    totalEarningsPaise,
    deliveryFeePaise,
    incentivePaise,
    bonusPaise,
    adjustmentPaise,
    orderValueDeliveredPaise,
    onlineHours,
    lifetimeEarningsPaise,
    totalSettledPaise,
    pendingSettlementPaise,
    availableForSettlementPaise,
    codCollectedPaise,
    codDepositedPaise,
    pendingCodPaise,
  };
}

async function listTransactions(riderId, { type = "all", page = 1, pageSize = 20 }) {
  const filterSql = type !== "all" ? "WHERE tx.kind = $2" : "";
  const baseCte = `
    WITH ledger AS (
      SELECT
        dt.id::text AS id,
        'earnings'::text AS kind,
        '#' || ck.checkout_number AS reference_code,
        'Delivery earnings' AS title,
        totals.current_delivery_fee_paise::bigint AS amount_paise,
        TRUE AS is_credit,
        'completed'::text AS status,
        COALESCE(dt.completed_at, dt.created_at) AS occurred_at
      FROM delivery_tasks dt
      JOIN checkouts ck ON ck.id = dt.checkout_id
      JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
      WHERE dt.rider_id = $1 AND dt.status = 'delivered'

      UNION ALL

      SELECT
        dt.id::text || '-cod' AS id,
        'cod'::text AS kind,
        '#' || ck.checkout_number AS reference_code,
        'COD collected' AS title,
        totals.current_total_paise::bigint AS amount_paise,
        TRUE AS is_credit,
        'completed'::text AS status,
        COALESCE(dt.completed_at, dt.created_at) AS occurred_at
      FROM delivery_tasks dt
      JOIN checkouts ck ON ck.id = dt.checkout_id
      JOIN checkout_current_totals totals ON totals.checkout_id = ck.id
      WHERE dt.rider_id = $1 AND dt.status = 'delivered' AND ck.payment_method = 'cod'

      UNION ALL

      SELECT
        d.id::text AS id,
        'cod'::text AS kind,
        d.deposit_code AS reference_code,
        'COD deposited' AS title,
        d.amount_paise::bigint AS amount_paise,
        FALSE AS is_credit,
        d.status::text AS status,
        d.deposited_at AS occurred_at
      FROM rider_cod_deposits d
      WHERE d.rider_id = $1

      UNION ALL

      SELECT
        s.id::text AS id,
        'payouts'::text AS kind,
        s.settlement_code AS reference_code,
        'Payout to bank' AS title,
        s.amount_paise::bigint AS amount_paise,
        FALSE AS is_credit,
        s.status::text AS status,
        s.requested_at AS occurred_at
      FROM rider_settlements s
      WHERE s.rider_id = $1
    )
    SELECT * FROM ledger tx ${filterSql}
  `;
  const params = type !== "all" ? [riderId, type] : [riderId];
  const countQuery = query(`SELECT COUNT(*)::int AS total FROM (${baseCte}) sub;`, params);
  countQuery.catch(() => {});
  const limitParam = `$${params.length + 1}`;
  const offsetParam = `$${params.length + 2}`;
  const rows = await query(
    `${baseCte} ORDER BY occurred_at DESC LIMIT ${limitParam} OFFSET ${offsetParam};`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  return {
    items: rows.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      referenceCode: r.reference_code,
      title: r.title,
      amountPaise: Number(r.amount_paise || 0),
      isCredit: Boolean(r.is_credit),
      status: r.status,
      occurredAt: r.occurred_at,
    })),
    total: (await countQuery).rows[0].total,
  };
}

async function listCodDeposits(riderId, { page = 1, pageSize = 20 }, db = defaultDb) {
  const countRes = await db.query(
    "SELECT COUNT(*)::int AS total FROM rider_cod_deposits WHERE rider_id = $1;",
    [riderId]
  );
  const rows = await db.query(
    `SELECT id, deposit_code, amount_paise, note, status, deposited_at
     FROM rider_cod_deposits
     WHERE rider_id = $1
     ORDER BY deposited_at DESC
     LIMIT $2 OFFSET $3;`,
    [riderId, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: countRes.rows[0].total };
}

async function createCodDeposit({ depositCode, riderId, amountPaise, note = null }, db = defaultDb) {
  const { rows } = await db.query(
    `
      INSERT INTO rider_cod_deposits (deposit_code, rider_id, amount_paise, note)
      VALUES ($1, $2, $3, $4)
      RETURNING id, deposit_code, amount_paise, note, status, deposited_at;
    `,
    [depositCode, riderId, amountPaise, note]
  );
  return toCamel(rows[0]);
}

async function listSettlements(riderId, { page = 1, pageSize = 20 }, db = defaultDb) {
  const countRes = await db.query(
    "SELECT COUNT(*)::int AS total FROM rider_settlements WHERE rider_id = $1;",
    [riderId]
  );
  const rows = await db.query(
    `SELECT id, settlement_code, amount_paise, status, bank_account_last4, ifsc_code, bank_name, holder_name, requested_at, settled_at
     FROM rider_settlements
     WHERE rider_id = $1
     ORDER BY requested_at DESC
     LIMIT $2 OFFSET $3;`,
    [riderId, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: countRes.rows[0].total };
}

async function createSettlement(
  { settlementCode, riderId, amountPaise, bankAccountLast4, ifscCode, bankName, holderName },
  db = defaultDb
) {
  const { rows } = await db.query(
    `
      INSERT INTO rider_settlements (
        settlement_code, rider_id, amount_paise, bank_account_last4, ifsc_code, bank_name, holder_name
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, settlement_code, amount_paise, status, bank_account_last4, ifsc_code, bank_name, holder_name, requested_at, settled_at;
    `,
    [settlementCode, riderId, amountPaise, bankAccountLast4, ifscCode, bankName, holderName]
  );
  return toCamel(rows[0]);
}

async function listSupportTickets(riderId, { page = 1, pageSize = 20 }) {
  const countRes = await query(
    "SELECT COUNT(*)::int AS total FROM rider_support_tickets WHERE rider_id = $1;",
    [riderId]
  );
  const rows = await query(
    `SELECT id, ticket_code, rider_id, category, reference_text, message, status, created_at, updated_at
     FROM rider_support_tickets
     WHERE rider_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3;`,
    [riderId, pageSize, (page - 1) * pageSize]
  );
  return { items: rows.rows.map(toCamel), total: countRes.rows[0].total };
}

async function findSupportTicket(ticketId, riderId, db = defaultDb) {
  const ticketRes = await db.query(
    `SELECT id, ticket_code, rider_id, category, reference_text, message, status, created_at, updated_at
     FROM rider_support_tickets
     WHERE id = $1 AND rider_id = $2;`,
    [ticketId, riderId]
  );
  const ticket = toCamel(ticketRes.rows[0]);
  if (!ticket) return null;
  const repliesRes = await db.query(
    `SELECT id, ticket_id, author_user_id, author_role, message, created_at
     FROM rider_support_replies
     WHERE ticket_id = $1
     ORDER BY created_at;`,
    [ticketId]
  );
  ticket.replies = repliesRes.rows.map(toCamel);
  return ticket;
}

async function createSupportTicket({ ticketCode, riderId, category, referenceText = null, message }, db = defaultDb) {
  const { rows } = await db.query(
    `
      INSERT INTO rider_support_tickets (ticket_code, rider_id, category, reference_text, message)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id;
    `,
    [ticketCode, riderId, category, referenceText, message]
  );
  return findSupportTicket(rows[0].id, riderId, db);
}

async function addSupportReply({ ticketId, authorUserId, authorRole = "rider", message }, db = defaultDb) {
  const { rows } = await db.query(
    `
      INSERT INTO rider_support_replies (ticket_id, author_user_id, author_role, message)
      VALUES ($1, $2, $3, $4)
      RETURNING id, ticket_id, author_user_id, author_role, message, created_at;
    `,
    [ticketId, authorUserId, authorRole, message]
  );
  return toCamel(rows[0]);
}

module.exports = {
  getFinanceSummary,
  listTransactions,
  listCodDeposits,
  createCodDeposit,
  listSettlements,
  createSettlement,
  listSupportTickets,
  findSupportTicket,
  createSupportTicket,
  addSupportReply,
};
