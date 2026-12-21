/**
 * Development seeder for Apna Blinkit Vendor App integration.
 * Builds on `seedDemo` by adding:
 *   - Pending and rejected vendor accounts (for approval/rejection screens)
 *   - Low-stock, out-of-stock, unavailable listings, and sample stock movements
 *   - Sample orders across every vendor lifecycle stage + delivery stops + notifications
 *
 * Refuses production and is safe to run repeatedly.
 */
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const env = require("../config/env");
const { getPool } = require("../config/db");
const { assertSchemaUpToDate } = require("../database/migrate");
const { normalizePhone } = require("../utils/phone");
const { recordMovement } = require("../modules/inventory/inventory.service");
const deliveryOtp = require("../modules/delivery/otp.service");
const { seedDemo } = require("./demo");

function newNumber(prefix) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  return `${prefix}-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

async function one(db, sql, params = []) {
  const result = await db.query(sql, params);
  return result.rows[0] || null;
}

async function seedApprovalStateVendors(db, areaId, passwordHash) {
  const specs = [
    {
      slug: "pending",
      email: "demo.pending@vendors.example.test",
      phone: "7000000105",
      owner: "Anil Tiwari",
      businessName: "Demo Pending Store",
      address: "Subhash Nagar, Bilhaur",
      vendorStatus: "pending",
      storeStatus: "pending",
    },
    {
      slug: "rejected",
      email: "demo.rejected@vendors.example.test",
      phone: "7000000106",
      owner: "Manoj Shukla",
      businessName: "Demo Rejected Store",
      address: "Station Crossing, Bilhaur",
      vendorStatus: "rejected",
      storeStatus: "closed",
    },
  ];

  for (const spec of specs) {
    const phone = normalizePhone(spec.phone);
    let user = await one(db, "SELECT id FROM users WHERE LOWER(email) = LOWER($1);", [spec.email]);
    if (!user) {
      user = await one(
        db,
        `INSERT INTO users (name, email, phone, password_hash, role, is_active, password_changed_at)
         VALUES ($1, $2, $3, $4, 'vendor', FALSE, NOW()) RETURNING id;`,
        [spec.owner, spec.email, phone, passwordHash]
      );
    } else {
      await db.query(
        "UPDATE users SET name = $2, phone = $3, password_hash = $4, is_active = FALSE WHERE id = $1;",
        [user.id, spec.owner, phone, passwordHash]
      );
    }

    let vendor = await one(db, "SELECT id FROM vendors WHERE user_id = $1;", [user.id]);
    if (!vendor) {
      vendor = await one(
        db,
        `INSERT INTO vendors (user_id, business_name, owner_name, phone, email, status)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id;`,
        [user.id, spec.businessName, spec.owner, phone, spec.email, spec.vendorStatus]
      );
    } else {
      await db.query(
        `UPDATE vendors SET business_name = $2, owner_name = $3, phone = $4, email = $5, status = $6
         WHERE id = $1;`,
        [vendor.id, spec.businessName, spec.owner, phone, spec.email, spec.vendorStatus]
      );
    }

    const existingStore = await one(db, "SELECT id FROM stores WHERE vendor_id = $1;", [vendor.id]);
    if (!existingStore) {
      await db.query(
        `INSERT INTO stores (source_type, vendor_id, service_area_id, name, phone, address_line, status, is_accepting_orders)
         VALUES ('partner_store', $1, $2, $3, $4, $5, $6, FALSE);`,
        [vendor.id, areaId, spec.businessName, phone, spec.address, spec.storeStatus]
      );
    } else {
      await db.query(
        "UPDATE stores SET status = $2, is_accepting_orders = FALSE WHERE id = $1;",
        [existingStore.id, spec.storeStatus]
      );
    }
  }
}

async function seedInventoryEdgeStates(db, storeId, vendorUserId) {
  const getListing = async (slug) =>
    one(
      db,
      `SELECT sl.id AS listing_id, sl.variant_id, sl.stock_mode, sl.price_paise, sl.mrp_paise,
              p.name AS product_name, pv.name AS variant_name, pv.sku,
              COALESCE(ib.on_hand, 0) AS on_hand, COALESCE(ib.reserved, 0) AS reserved
       FROM store_listings sl
       JOIN product_variants pv ON pv.id = sl.variant_id
       JOIN products p ON p.id = pv.product_id
       LEFT JOIN inventory_balances ib ON ib.store_id = sl.store_id AND ib.variant_id = sl.variant_id
       WHERE sl.store_id = $1 AND p.slug = $2
       ORDER BY pv.sort_order ASC LIMIT 1;`,
      [storeId, slug]
    );

  const hasSeedMovement = async (refText) =>
    Boolean(
      await one(
        db,
        "SELECT 1 FROM stock_movements WHERE store_id = $1 AND reference_text = $2 LIMIT 1;",
        [storeId, refText]
      )
    );

  let movementsAdded = 0;

  // 1) Rich stock movement history (purchase receipt + damage) on Atta
  const atta = await getListing("demo-atta");
  if (atta && atta.stock_mode === "tracked" && !(await hasSeedMovement("DEMO-VENDOR-HIST-1"))) {
    await recordMovement(db, {
      storeId,
      variantId: atta.variant_id,
      type: "purchase_receipt",
      onHandChange: 10,
      reason: "Morning wholesale restock",
      referenceType: "manual",
      referenceText: "DEMO-VENDOR-HIST-1",
      actorId: vendorUserId,
    });
    await recordMovement(db, {
      storeId,
      variantId: atta.variant_id,
      type: "damage",
      onHandChange: -2,
      reason: "Torn outer sack during storage",
      referenceType: "manual",
      referenceText: "DEMO-VENDOR-HIST-2",
      actorId: vendorUserId,
    });
    movementsAdded += 2;
  }

  // 2) Low-stock item (target on_hand = 3, threshold = 5) on Mustard Oil
  const oil = await getListing("demo-mustard-oil");
  if (oil && oil.stock_mode === "tracked" && !(await hasSeedMovement("DEMO-VENDOR-LOW-STOCK"))) {
    const target = Math.max(oil.reserved + 3, 3);
    const delta = target - oil.on_hand;
    if (delta !== 0) {
      await recordMovement(db, {
        storeId,
        variantId: oil.variant_id,
        type: "manual_adjustment",
        onHandChange: delta,
        reason: "Demo low-stock threshold test",
        referenceType: "demo_seed",
        referenceText: "DEMO-VENDOR-LOW-STOCK",
        actorId: vendorUserId,
      });
      movementsAdded += 1;
    }
  }

  // 3) Out-of-stock tracked item (target on_hand = 0) on Potato
  const potato = await getListing("demo-potato");
  if (potato && potato.stock_mode === "tracked" && !(await hasSeedMovement("DEMO-VENDOR-OUT-OF-STOCK"))) {
    const delta = potato.reserved - potato.on_hand;
    if (delta !== 0) {
      await recordMovement(db, {
        storeId,
        variantId: potato.variant_id,
        type: "manual_adjustment",
        onHandChange: delta,
        reason: "Demo out-of-stock test item",
        referenceType: "demo_seed",
        referenceText: "DEMO-VENDOR-OUT-OF-STOCK",
        actorId: vendorUserId,
      });
      movementsAdded += 1;
    }
  }

  // 4) Temporarily unavailable untracked item on Banana
  const banana = await getListing("demo-banana");
  if (banana) {
    await db.query("UPDATE store_listings SET is_available = FALSE WHERE id = $1;", [banana.listing_id]);
  }

  return movementsAdded;
}

async function seedVendorOrders(db, { store, vendorUser, customer, rider, address }) {
  const listingsRes = await db.query(
    `SELECT sl.id AS listing_id, sl.variant_id, sl.price_paise, sl.mrp_paise, sl.stock_mode,
            p.slug, p.name AS product_name, pv.name AS variant_name, pv.sku,
            COALESCE(ib.on_hand, 0) AS on_hand, COALESCE(ib.reserved, 0) AS reserved
     FROM store_listings sl
     JOIN product_variants pv ON pv.id = sl.variant_id
     JOIN products p ON p.id = pv.product_id
     LEFT JOIN inventory_balances ib ON ib.store_id = sl.store_id AND ib.variant_id = sl.variant_id
     WHERE sl.store_id = $1 AND sl.is_available = TRUE AND sl.is_active = TRUE
     ORDER BY p.slug, pv.sort_order;`,
    [store.id]
  );

  const bySlug = new Map();
  for (const row of listingsRes.rows) {
    if (!bySlug.has(row.slug)) bySlug.set(row.slug, row);
  }

  const pickItems = (itemsSpec) =>
    itemsSpec
      .map(({ slug, quantity, packed = false }) => {
        const l = bySlug.get(slug);
        if (!l) return null;
        return { ...l, quantity, packed };
      })
      .filter(Boolean);

  const orderSpecs = [
    {
      key: "demo-vendor-order-new-1",
      status: "pending_confirmation",
      paymentMethod: "cod",
      paymentStatus: "pending",
      notifyVendor: true,
      items: pickItems([
        { slug: "demo-milk", quantity: 2 },
        { slug: "demo-atta", quantity: 1 },
      ]),
    },
    {
      key: "demo-vendor-order-confirmed-1",
      status: "confirmed",
      paymentMethod: "cod",
      paymentStatus: "pending",
      notifyVendor: true,
      items: pickItems([
        { slug: "demo-rice", quantity: 1 },
        { slug: "demo-sugar", quantity: 2 },
      ]),
    },
    {
      key: "demo-vendor-order-preparing-1",
      status: "preparing",
      paymentMethod: "cod",
      paymentStatus: "pending",
      notifyVendor: false,
      items: pickItems([
        { slug: "demo-curd", quantity: 2, packed: true },
        { slug: "demo-bread", quantity: 1, packed: false },
      ]),
    },
    {
      key: "demo-vendor-order-ready-1",
      status: "ready_for_pickup",
      paymentMethod: "cod",
      paymentStatus: "pending",
      assignRider: "accepted",
      notifyVendor: false,
      items: pickItems([
        { slug: "demo-paneer", quantity: 1, packed: true },
        { slug: "demo-tomato", quantity: 2, packed: true },
      ]),
    },
    {
      key: "demo-vendor-order-delivered-1",
      status: "delivered",
      paymentMethod: "cod",
      paymentStatus: "paid",
      assignRider: "delivered",
      notifyVendor: false,
      items: pickItems([
        { slug: "demo-tea", quantity: 1, packed: true },
        { slug: "demo-biscuits", quantity: 3, packed: true },
      ]),
    },
    {
      key: "demo-vendor-order-cancelled-1",
      status: "cancelled",
      paymentMethod: "cod",
      paymentStatus: "pending",
      cancelReason: "Customer requested cancellation",
      notifyVendor: false,
      items: pickItems([{ slug: "demo-onion", quantity: 2 }]),
    },
  ];

  let createdCount = 0;
  let notificationsAdded = 0;

  for (const spec of orderSpecs) {
    if (!spec.items.length) continue;

    const existingCheckout = await one(
      db,
      "SELECT id FROM checkouts WHERE customer_id = $1 AND idempotency_key = $2;",
      [customer.id, spec.key]
    );
    if (existingCheckout) {
      if (spec.status === "pending_confirmation") {
        await db.query(
          "UPDATE orders SET created_at = NOW() WHERE checkout_id = $1 AND status = 'pending_confirmation';",
          [existingCheckout.id]
        );
      }
      continue;
    }

    const itemsTotalPaise = spec.items.reduce(
      (sum, item) => sum + item.price_paise * item.quantity,
      0
    );
    const deliveryFeePaise = 1500;
    const checkoutRes = await one(
      db,
      `INSERT INTO checkouts (
         checkout_number, customer_id, idempotency_key, address_id, zone_id,
         recipient_name, recipient_phone, address_line, landmark, latitude, longitude,
         items_total_paise, delivery_fee_paise, total_paise, payment_method, payment_status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id;`,
      [
        newNumber("CK"),
        customer.id,
        spec.key,
        address.id,
        address.zone_id,
        address.recipient_name,
        address.phone,
        address.address_line,
        address.landmark,
        address.latitude,
        address.longitude,
        itemsTotalPaise,
        deliveryFeePaise,
        itemsTotalPaise + deliveryFeePaise,
        spec.paymentMethod,
        spec.paymentStatus,
      ]
    );

    const order = await one(
      db,
      `INSERT INTO orders (order_number, checkout_id, customer_id, store_id, store_name, status, items_total_paise, cancel_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, order_number;`,
      [
        newNumber("OD"),
        checkoutRes.id,
        customer.id,
        store.id,
        store.name,
        spec.status,
        itemsTotalPaise,
        spec.cancelReason || null,
      ]
    );

    const holdsToConsume = [];
    for (const item of spec.items) {
      const packedQty = item.packed ? item.quantity : 0;
      const shouldHold =
        item.stock_mode === "tracked" &&
        ["pending_confirmation", "confirmed", "preparing", "ready_for_pickup"].includes(spec.status);
      const shouldConsume = item.stock_mode === "tracked" && spec.status === "delivered";

      await db.query(
        `INSERT INTO order_items (
           order_id, listing_id, variant_id, product_name, variant_name, sku,
           unit_price_paise, mrp_paise, quantity, line_total_paise, stock_held,
           picked_quantity, packed_quantity
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);`,
        [
          order.id,
          item.listing_id,
          item.variant_id,
          item.product_name,
          item.variant_name,
          item.sku,
          item.price_paise,
          item.mrp_paise,
          item.quantity,
          item.price_paise * item.quantity,
          shouldHold || shouldConsume,
          packedQty,
          packedQty,
        ]
      );

      if (shouldHold) {
        await recordMovement(db, {
          storeId: store.id,
          variantId: item.variant_id,
          type: "reservation",
          reservedChange: item.quantity,
          reason: `Held for demo order ${order.order_number}`,
          referenceType: "order",
          referenceId: order.id,
          actorId: customer.id,
        });
        await db.query(
          `INSERT INTO stock_reservations (order_id, store_id, variant_id, quantity, status)
           VALUES ($1, $2, $3, $4, 'held');`,
          [order.id, store.id, item.variant_id, item.quantity]
        );
      } else if (shouldConsume) {
        holdsToConsume.push(item);
      }
    }

    for (const item of holdsToConsume) {
      await recordMovement(db, {
        storeId: store.id,
        variantId: item.variant_id,
        type: "sale_deduction",
        onHandChange: -item.quantity,
        reason: `Sold in demo order ${order.order_number}`,
        referenceType: "order",
        referenceId: order.id,
        actorId: rider.id,
      });
      await db.query(
        `INSERT INTO stock_reservations (order_id, store_id, variant_id, quantity, status, closed_at)
         VALUES ($1, $2, $3, $4, 'consumed', NOW());`,
        [order.id, store.id, item.variant_id, item.quantity]
      );
    }

    const historySteps = [
      { from: null, to: "pending_confirmation", actor: customer.id, reason: "Order placed" },
    ];
    if (["confirmed", "preparing", "ready_for_pickup", "delivered"].includes(spec.status)) {
      historySteps.push({ from: "pending_confirmation", to: "confirmed", actor: vendorUser.id, reason: "Vendor accept" });
    }
    if (["preparing", "ready_for_pickup", "delivered"].includes(spec.status)) {
      historySteps.push({ from: "confirmed", to: "preparing", actor: vendorUser.id, reason: "Vendor prepare" });
    }
    if (["ready_for_pickup", "delivered"].includes(spec.status)) {
      historySteps.push({ from: "preparing", to: "ready_for_pickup", actor: vendorUser.id, reason: "Vendor ready" });
    }
    if (spec.status === "delivered") {
      historySteps.push({ from: "ready_for_pickup", to: "out_for_delivery", actor: rider.id, reason: "Picked up by rider" });
      historySteps.push({ from: "out_for_delivery", to: "delivered", actor: rider.id, reason: "Delivered to customer" });
    }
    if (spec.status === "cancelled") {
      historySteps.push({
        from: "pending_confirmation",
        to: "cancelled",
        actor: customer.id,
        reason: spec.cancelReason,
      });
    }

    for (const step of historySteps) {
      await db.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
         VALUES ($1, $2, $3, $4, $5);`,
        [order.id, step.from, step.to, step.actor, step.reason]
      );
    }

    const otpMaterial = deliveryOtp.createForCheckout(checkoutRes.id);
    const taskStatus =
      spec.status === "cancelled"
        ? "cancelled"
        : spec.assignRider === "accepted"
          ? "accepted"
          : spec.assignRider === "delivered"
            ? "delivered"
            : "unassigned";
    const taskRiderId = spec.assignRider ? rider.id : null;
    const stopStatus =
      spec.status === "cancelled"
        ? "cancelled"
        : spec.assignRider === "delivered"
          ? "picked_up"
          : "pending";

    const now = new Date();
    const assignedAt = taskRiderId ? now : null;
    const acceptedAt = taskRiderId ? now : null;
    const pickupCompletedAt = taskStatus === "delivered" ? now : null;
    const completedAt = taskStatus === "delivered" || taskStatus === "cancelled" ? now : null;
    const proofMethod = taskStatus === "delivered" ? deliveryOtp.proofMethod(otpMaterial.mode) : null;
    const pickedUpAt = stopStatus === "picked_up" ? now : null;
    const pickupVerifiedAt = stopStatus === "picked_up" ? now : null;

    const task = await one(
      db,
      `INSERT INTO delivery_tasks (
         checkout_id, rider_id, status, otp_mode, otp_code_nonce, otp_code_hash,
         assigned_at, accepted_at, pickup_completed_at, completed_at, proof_method
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id;`,
      [
        checkoutRes.id,
        taskRiderId,
        taskStatus,
        otpMaterial.mode,
        otpMaterial.nonce,
        otpMaterial.hash,
        assignedAt,
        acceptedAt,
        pickupCompletedAt,
        completedAt,
        proofMethod,
      ]
    );

    await db.query(
      `INSERT INTO delivery_stops (
         task_id, order_id, store_id, store_name, pickup_address, latitude, longitude, stop_order, status,
         picked_up_at, pickup_verified_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9, $10);`,
      [
        task.id,
        order.id,
        store.id,
        store.name,
        store.address_line,
        store.latitude,
        store.longitude,
        stopStatus,
        pickedUpAt,
        pickupVerifiedAt,
      ]
    );

    if (spec.assignRider) {
      await db.query(
        `INSERT INTO delivery_assignment_history (task_id, rider_id, actor_id, action, reason)
         VALUES ($1, $2, $2, 'assigned', 'Demo rider assignment'),
                ($1, $2, $2, 'accepted', 'Demo rider accepted');`,
        [task.id, rider.id]
      );
    }

    if (spec.notifyVendor) {
      await db.query(
        "INSERT INTO app_notifications (user_id, kind, entity_id) VALUES ($1, 'vendor_order_created', $2);",
        [vendorUser.id, order.id]
      );
      notificationsAdded += 1;
    }

    createdCount += 1;
  }

  return { ordersCreated: createdCount, notificationsAdded };
}

async function seedVendorOffers(db, storeId, vendorUserId) {
  const existing = await one(
    db,
    "SELECT COUNT(*)::int AS total FROM store_offers WHERE store_id = $1;",
    [storeId]
  );
  if (existing && existing.total > 0) {
    return 0;
  }

  const listingsRes = await db.query(
    `SELECT id FROM store_listings WHERE store_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 2;`,
    [storeId]
  );
  const selectedListingIds = listingsRes.rows.map((row) => row.id);
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const offerSpecs = [
    {
      discountType: "percentage",
      discountValue: 10,
      appliesTo: "all_products",
      minOrderPaise: 29900,
      startsAt: new Date(now - dayMs).toISOString(),
      endsAt: new Date(now + 10 * dayMs).toISOString(),
      isActive: true,
      listingIds: [],
    },
    ...(selectedListingIds.length
      ? [
          {
            discountType: "percentage",
            discountValue: 15,
            appliesTo: "selected_products",
            minOrderPaise: 49900,
            startsAt: new Date(now - dayMs).toISOString(),
            endsAt: new Date(now + 7 * dayMs).toISOString(),
            isActive: true,
            listingIds: selectedListingIds,
          },
        ]
      : []),
    {
      discountType: "fixed_amount",
      discountValue: 5000,
      appliesTo: "all_products",
      minOrderPaise: 49900,
      startsAt: new Date(now + 2 * dayMs).toISOString(),
      endsAt: new Date(now + 20 * dayMs).toISOString(),
      isActive: true,
      listingIds: [],
    },
    {
      discountType: "percentage",
      discountValue: 15,
      appliesTo: "all_products",
      minOrderPaise: 19900,
      startsAt: new Date(now - 15 * dayMs).toISOString(),
      endsAt: new Date(now - 5 * dayMs).toISOString(),
      isActive: true,
      listingIds: [],
    },
  ];

  for (const spec of offerSpecs) {
    const inserted = await one(
      db,
      `INSERT INTO store_offers (
         store_id, discount_type, discount_value, applies_to,
         min_order_paise, starts_at, ends_at, is_active, created_by, updated_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
       RETURNING id;`,
      [
        storeId,
        spec.discountType,
        spec.discountValue,
        spec.appliesTo,
        spec.minOrderPaise,
        spec.startsAt,
        spec.endsAt,
        spec.isActive,
        vendorUserId,
      ]
    );
    if (spec.listingIds.length) {
      await db.query(
        `INSERT INTO store_offer_listings (offer_id, listing_id)
         SELECT $1, UNNEST($2::uuid[]);`,
        [inserted.id, spec.listingIds]
      );
    }
  }

  return offerSpecs.length;
}

async function seedVendorDemo(db) {
  const baseSummary = await seedDemo(db);
  const passwordHash = await bcrypt.hash(process.env.DEMO_SEED_PASSWORD, 10);

  const area = await one(db, "SELECT id FROM service_areas WHERE slug = 'bilhaur';");
  await seedApprovalStateVendors(db, area.id, passwordHash);

  const vendorUser = await one(
    db,
    "SELECT id FROM users WHERE LOWER(email) = 'demo.general@vendors.example.test';"
  );
  const store = await one(
    db,
    `SELECT st.id, st.name, st.address_line, st.latitude, st.longitude
     FROM stores st
     JOIN vendors v ON v.id = st.vendor_id
     WHERE v.user_id = $1
     LIMIT 1;`,
    [vendorUser.id]
  );
  const customer = await one(
    db,
    "SELECT id FROM users WHERE LOWER(email) = 'demo.customer@example.test';"
  );
  const rider = await one(
    db,
    "SELECT id FROM users WHERE LOWER(email) = 'demo.rider@example.test';"
  );
  const address = await one(
    db,
    "SELECT * FROM customer_addresses WHERE user_id = $1 AND is_default = TRUE LIMIT 1;",
    [customer.id]
  );

  const movementsAdded = await seedInventoryEdgeStates(db, store.id, vendorUser.id);
  const orderSummary = await seedVendorOrders(db, {
    store,
    vendorUser,
    customer,
    rider,
    address,
  });
  const offersAdded = await seedVendorOffers(db, store.id, vendorUser.id);

  return {
    ...baseSummary,
    approvalTestAccounts: [
      "demo.pending@vendors.example.test (7000000105)",
      "demo.rejected@vendors.example.test (7000000106)",
    ],
    inventoryEdgeMovementsAdded: movementsAdded,
    ...orderSummary,
    offersAdded,
  };
}

async function main() {
  if (env.nodeEnv === "production") {
    throw new Error("Vendor demo seeding is disabled in production.");
  }
  if (env.nodeEnv !== "development") {
    throw new Error("Set NODE_ENV=development to run the vendor demo seeder.");
  }
  await assertSchemaUpToDate();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const summary = await seedVendorDemo(client);
    await client.query("COMMIT");
    console.log("Vendor demo data seeded:", summary);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
    await getPool().end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Vendor demo seeder failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { seedVendorDemo };
