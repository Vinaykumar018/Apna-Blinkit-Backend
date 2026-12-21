const { query } = require("../../config/db");
const { toCamel, updateById } = require("../../utils/rows");

const defaultDb = { query };

const OFFER_SELECT = `
  SELECT o.id, o.store_id, s.name AS store_name, s.vendor_id,
         o.discount_type, o.discount_value, o.applies_to, o.min_order_paise,
         o.starts_at, o.ends_at, o.is_active,
         COALESCE(
           (SELECT json_agg(sol.listing_id ORDER BY sol.listing_id)
            FROM store_offer_listings sol
            WHERE sol.offer_id = o.id),
           '[]'::json
         ) AS listing_ids,
         o.created_by, o.updated_by, o.created_at, o.updated_at
  FROM store_offers o
  JOIN stores s ON s.id = o.store_id
`;

async function list({ storeId, vendorId, status, appliesTo, page, pageSize }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace(/\?/g, `$${params.length}`));
  };

  if (storeId) add("o.store_id = ?", storeId);
  if (vendorId) add("s.vendor_id = ?", vendorId);
  if (appliesTo) add("o.applies_to = ?", appliesTo);

  if (status === "upcoming") {
    where.push("o.starts_at > NOW()");
  } else if (status === "expired") {
    where.push("o.ends_at < NOW()");
  } else if (status === "active") {
    where.push("o.starts_at <= NOW() AND o.ends_at >= NOW() AND o.is_active");
  } else if (status === "paused") {
    where.push("o.starts_at <= NOW() AND o.ends_at >= NOW() AND NOT o.is_active");
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalQuery = query(
    `SELECT COUNT(*)::int AS total FROM store_offers o JOIN stores s ON s.id = o.store_id ${whereSql};`,
    [...params]
  );
  totalQuery.catch(() => {});

  params.push(pageSize, (page - 1) * pageSize);
  const rows = await query(
    `${OFFER_SELECT} ${whereSql} ORDER BY o.created_at DESC, o.id DESC LIMIT $${params.length - 1} OFFSET $${params.length};`,
    params
  );

  return { items: rows.rows.map(toCamel), total: (await totalQuery).rows[0].total };
}

async function findById(id, db = defaultDb, { lock = false } = {}) {
  if (lock) await db.query("SELECT id FROM store_offers WHERE id = $1 FOR UPDATE;", [id]);
  const result = await db.query(`${OFFER_SELECT} WHERE o.id = $1;`, [id]);
  return toCamel(result.rows[0]);
}

async function findStoreListingIds(storeId, listingIds, db = defaultDb) {
  if (!listingIds.length) return [];
  const result = await db.query(
    "SELECT id FROM store_listings WHERE store_id = $1 AND id = ANY($2::uuid[]);",
    [storeId, listingIds]
  );
  return result.rows.map((row) => row.id);
}

async function replaceOfferListings(offerId, listingIds, db) {
  await db.query("DELETE FROM store_offer_listings WHERE offer_id = $1;", [offerId]);
  if (!listingIds.length) return;
  await db.query(
    `INSERT INTO store_offer_listings (offer_id, listing_id)
     SELECT $1, UNNEST($2::uuid[]);`,
    [offerId, listingIds]
  );
}

async function create(offer, listingIds, db) {
  const result = await db.query(
    `
      INSERT INTO store_offers (
        store_id, discount_type, discount_value, applies_to,
        min_order_paise, starts_at, ends_at, is_active, created_by, updated_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id;
    `,
    [
      offer.storeId,
      offer.discountType,
      offer.discountValue,
      offer.appliesTo,
      offer.minOrderPaise ?? null,
      offer.startsAt,
      offer.endsAt,
      offer.isActive ?? true,
      offer.actorId,
      offer.actorId,
    ]
  );
  const id = result.rows[0].id;
  if (offer.appliesTo === "selected_products" && listingIds.length) {
    await replaceOfferListings(id, listingIds, db);
  }
  return id;
}

async function update(id, changes, listingIds, db) {
  await updateById(db, "store_offers", id, changes, {
    discountType: "discount_type",
    discountValue: "discount_value",
    appliesTo: "applies_to",
    minOrderPaise: "min_order_paise",
    startsAt: "starts_at",
    endsAt: "ends_at",
    isActive: "is_active",
    updatedBy: "updated_by",
  });
  if (changes.appliesTo === "all_products") {
    await replaceOfferListings(id, [], db);
  } else if (listingIds !== undefined) {
    await replaceOfferListings(id, listingIds, db);
  }
}

async function remove(id, db) {
  const result = await db.query("DELETE FROM store_offers WHERE id = $1 RETURNING id;", [id]);
  return result.rows[0]?.id ?? null;
}

module.exports = { list, findById, findStoreListingIds, create, update, remove };
