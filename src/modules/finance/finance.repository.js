const { query } = require("../../config/db");
const { toCamel } = require("../../utils/rows");

const defaultDb = { query };

function periodStartSql(period) {
  if (period === "week") {
    return "date_trunc('week', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
  }
  if (period === "month") {
    return "date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
  }
  return "date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
}

async function getVendorFinanceTotals(vendorId, { storeId = null, period = "today" } = {}, db = defaultDb) {
  const storeClause = storeId ? "AND o.store_id = $2" : "";
  const params = storeId ? [vendorId, storeId] : [vendorId];
  const startSql = periodStartSql(period);

  const periodRes = await db.query(
    `
      SELECT COUNT(*)::int AS order_count,
             COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
      FROM orders o
      JOIN stores s ON s.id = o.store_id
      WHERE s.vendor_id = $1
        AND o.status = 'delivered'
        AND o.created_at >= (${startSql})
        ${storeClause};
    `,
    params
  );
  const lifetimeRes = await db.query(
    `
      SELECT COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
      FROM orders o
      JOIN stores s ON s.id = o.store_id
      WHERE s.vendor_id = $1
        AND o.status = 'delivered';
    `,
    [vendorId]
  );
  const trendsRes = await db.query(
    `
      WITH days AS (
        SELECT generate_series(
          ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 6),
          (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
          interval '1 day'
        )::date AS day
      )
      SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
             TRIM(TO_CHAR(d.day, 'Dy')) AS label,
             COUNT(o.id)::int AS order_count,
             COALESCE(SUM(o.items_total_paise), 0)::bigint AS sales_paise
      FROM days d
      LEFT JOIN orders o
        ON (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = d.day
       AND o.status = 'delivered'
       AND EXISTS (
         SELECT 1 FROM stores s
         WHERE s.id = o.store_id AND s.vendor_id = $1 ${storeId ? "AND s.id = $2" : ""}
       )
      GROUP BY d.day
      ORDER BY d.day;
    `,
    params
  );
  const settlementsRes = await db.query(
    `
      SELECT
        COALESCE(SUM(amount_paise) FILTER (WHERE status = 'completed'), 0)::bigint AS completed_paise,
        COALESCE(SUM(amount_paise) FILTER (WHERE status = 'processing'), 0)::bigint AS processing_paise
      FROM vendor_settlements
      WHERE vendor_id = $1;
    `,
    [vendorId]
  );

  const orderCount = Number(periodRes.rows[0]?.order_count || 0);
  const salesPaise = Number(periodRes.rows[0]?.sales_paise || 0);
  const commissionPaise = Math.round(salesPaise * 0.1);
  const deductionsPaise = 0;
  const netPaise = salesPaise - commissionPaise - deductionsPaise;

  const lifetimeSalesPaise = Number(lifetimeRes.rows[0]?.sales_paise || 0);
  const lifetimeNetPaise = lifetimeSalesPaise - Math.round(lifetimeSalesPaise * 0.1);
  const completedPaise = Number(settlementsRes.rows[0]?.completed_paise || 0);
  const processingPaise = Number(settlementsRes.rows[0]?.processing_paise || 0);
  const availableForSettlementPaise = Math.max(0, lifetimeNetPaise - completedPaise - processingPaise);

  const trends = trendsRes.rows.map((row) => {
    const daySales = Number(row.sales_paise || 0);
    const dayNet = daySales - Math.round(daySales * 0.1);
    return {
      date: row.date,
      label: row.label,
      orderCount: Number(row.order_count || 0),
      salesPaise: daySales,
      netPaise: dayNet,
    };
  });

  return {
    period,
    orderCount,
    salesPaise,
    commissionPaise,
    deductionsPaise,
    netPaise,
    availableForSettlementPaise,
    totalSettledPaise: completedPaise,
    pendingSettlementPaise: processingPaise,
    trends,
  };
}

async function listTransactions(vendorId, { storeId = null, status = null, page = 1, pageSize = 20 }) {
  const where = ["s.vendor_id = $1"];
  const params = [vendorId];
  if (storeId) {
    params.push(storeId);
    where.push(`o.store_id = $${params.length}`);
  }
  if (status === "completed") {
    where.push("o.status = 'delivered'");
  } else if (status === "failed") {
    where.push("o.status IN ('cancelled', 'delivery_failed')");
  } else if (status === "pending") {
    where.push("o.status NOT IN ('delivered', 'cancelled', 'delivery_failed')");
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;
  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM orders o JOIN stores s ON s.id = o.store_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});

  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `
      SELECT o.id, o.order_number, o.store_id, o.store_name, o.status AS order_status,
             o.items_total_paise, c.delivery_fee_paise, c.payment_method, c.payment_status,
             o.created_at,
             CASE
               WHEN o.status = 'delivered' THEN 'completed'
               WHEN o.status IN ('cancelled', 'delivery_failed') THEN 'failed'
               ELSE 'pending'
             END AS transaction_status
      FROM orders o
      JOIN checkouts c ON c.id = o.checkout_id
      JOIN stores s ON s.id = o.store_id
      ${whereSql}
      ORDER BY o.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length};
    `,
    params
  );

  const items = rows.rows.map((row) => {
    const item = toCamel(row);
    const itemsTotalPaise = Number(item.itemsTotalPaise || 0);
    const deliveryFeePaise = Number(item.deliveryFeePaise || 0);
    const commissionPaise = Math.round(itemsTotalPaise * 0.1);
    return {
      ...item,
      itemsTotalPaise,
      deliveryFeePaise,
      totalPaise: itemsTotalPaise + deliveryFeePaise,
      commissionPaise,
      netEarningsPaise: itemsTotalPaise - commissionPaise,
    };
  });

  return { items, total: (await totalQuery).rows[0].total };
}

async function listSettlements(vendorId, { page = 1, pageSize = 20 }) {
  const totalQuery = query(
    "SELECT COUNT(*)::int AS total FROM vendor_settlements WHERE vendor_id = $1;",
    [vendorId]
  );
  totalQuery.catch(() => {});

  const rows = await query(
    `
      SELECT id, settlement_code, vendor_id, store_id, amount_paise, status,
             bank_account_last4, ifsc_code, bank_name, holder_name,
             failure_reason, requested_at, settled_at, created_at
      FROM vendor_settlements
      WHERE vendor_id = $1
      ORDER BY requested_at DESC, created_at DESC
      LIMIT $2 OFFSET $3;
    `,
    [vendorId, pageSize, (page - 1) * pageSize]
  );

  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function createSettlement(settlement, db = defaultDb) {
  const result = await db.query(
    `
      INSERT INTO vendor_settlements (
        settlement_code, vendor_id, store_id, amount_paise, status,
        bank_account_last4, ifsc_code, bank_name, holder_name, requested_by_user_id
      )
      VALUES ($1, $2, $3, $4, 'processing', $5, $6, $7, $8, $9)
      RETURNING id, settlement_code, vendor_id, store_id, amount_paise, status,
                bank_account_last4, ifsc_code, bank_name, holder_name,
                failure_reason, requested_at, settled_at, created_at;
    `,
    [
      settlement.settlementCode,
      settlement.vendorId,
      settlement.storeId || null,
      settlement.amountPaise,
      settlement.bankAccountLast4,
      settlement.ifscCode,
      settlement.bankName || null,
      settlement.holderName || null,
      settlement.requestedByUserId || null,
    ]
  );
  return toCamel(result.rows[0]);
}

async function getBankAccount(vendorId, db = defaultDb) {
  const result = await db.query(
    `
      SELECT id, owner_name, business_name, bank_holder_name, bank_name,
             bank_account_number, ifsc_code, bank_verified
      FROM vendors
      WHERE id = $1;
    `,
    [vendorId]
  );
  const row = result.rows[0];
  if (!row) return null;
  const rawAccount = row.bank_account_number || "";
  const last4 = rawAccount ? rawAccount.slice(-4) : "";
  return {
    holderName: row.bank_holder_name || row.owner_name || "",
    bankName: row.bank_name || "",
    accountNumberMasked: last4 ? `•••• ${last4}` : "",
    last4,
    ifscCode: row.ifsc_code || "",
    verified: Boolean(row.bank_verified && rawAccount && row.ifsc_code),
    hasAccount: Boolean(rawAccount && row.ifsc_code),
  };
}

async function updateBankAccount(vendorId, { holderName, bankName, accountNumber, ifscCode, verified = true }, db = defaultDb) {
  const sets = [
    "bank_holder_name = $1",
    "bank_name = $2",
    "ifsc_code = $3",
    "bank_verified = $4",
  ];
  const params = [holderName, bankName, ifscCode, verified];
  if (accountNumber !== undefined) {
    params.push(accountNumber);
    sets.push(`bank_account_number = $${params.length}`);
  }
  params.push(vendorId);
  await db.query(`UPDATE vendors SET ${sets.join(", ")} WHERE id = $${params.length};`, params);
  return getBankAccount(vendorId, db);
}

module.exports = {
  getVendorFinanceTotals,
  listTransactions,
  listSettlements,
  createSettlement,
  getBankAccount,
  updateBankAccount,
};
