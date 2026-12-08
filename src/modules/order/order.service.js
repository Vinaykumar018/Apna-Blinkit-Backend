// Placing a checkout and cancelling a store order. Docs: 05/01 placement flow,
// 05/03 stock reservation, D-029 (one checkout, one order per shop), D-030.
const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const auditRepository = require("../audit/audit.repository");
const addressRepository = require("../address/address.repository");
const cartRepository = require("../cart/cart.repository");
const cartService = require("../cart/cart.service");
const deliveryRepository = require("../delivery/delivery.repository");
const deliveryOtp = require("../delivery/otp.service");
const { recordMovement } = require("../inventory/inventory.service");
const repo = require("./order.repository");

// A store order can be cancelled until it leaves with the rider.
const CANCELLABLE = ["pending_confirmation", "confirmed", "preparing", "ready_for_pickup"];
const VENDOR_TRANSITIONS = {
  accept: { from: "pending_confirmation", to: "confirmed" },
  prepare: { from: "confirmed", to: "preparing" },
  ready: { from: "preparing", to: "ready_for_pickup" },
};

/** The customer's own address, and only if it can be delivered to. */
async function deliverableAddress(customerId, addressId, db) {
  const address = await addressRepository.findOwn(customerId, addressId, db);
  if (!address) {
    throw new ApiError(404, "Address not found", [{ field: "addressId", message: "Address not found" }], "NOT_FOUND");
  }
  if (!address.isServiceable) throw new ApiError(409, "We do not deliver to this address yet", [], "NOT_SERVICEABLE");
  return address;
}

/** POST /customer/checkout/quote — what an order would cost now, and what blocks it. */
async function quote(customerId, addressId) {
  const address = await deliverableAddress(customerId, addressId);
  const lines = await cartRepository.lines(customerId, { zoneId: address.zoneId });
  return { addressId: address.id, ...cartService.quote(lines) };
}

/**
 * Place the cart as one checkout with one order per shop. Runs in one
 * transaction: if any item's stock cannot be held, nothing is created.
 * A repeat with the same idempotency key returns the first checkout.
 * Returns { checkoutId, replayed }.
 */
async function place(customerId, { addressId, paymentMethod, expectedTotalPaise, idempotencyKey }) {
  return withTransaction(async (db) => {
    // One placement per customer at a time; a double tap waits here.
    const cartId = await cartRepository.lockCart(customerId, db);
    const existing = await repo.findCheckoutByKey(customerId, idempotencyKey, db);
    if (existing) return { checkoutId: existing, replayed: true };

    const address = await deliverableAddress(customerId, addressId, db);
    const lines = await cartRepository.lines(customerId, { zoneId: address.zoneId }, db);
    const q = cartService.quote(lines);
    if (!q.canPlace) {
      const [first] = q.blockers;
      throw new ApiError(409, first.message, q.blockers.map((b) => ({ field: b.code, message: b.message })), first.code);
    }
    if (!q.paymentMethods.includes(paymentMethod)) {
      const message = "This payment method is not available";
      throw new ApiError(400, message, [{ field: "paymentMethod", message }], "VALIDATION_ERROR");
    }
    if (expectedTotalPaise !== q.totalPaise) {
      const message = "Prices or items changed. Check the new total and place the order again.";
      throw new ApiError(409, message, [{ field: "expectedTotalPaise", message, totalPaise: q.totalPaise }], "PRICE_CHANGED");
    }

    const checkoutId = await repo.createCheckout(
      {
        customerId,
        idempotencyKey,
        address,
        itemsTotalPaise: q.itemsTotalPaise,
        deliveryFeePaise: q.deliveryFeePaise,
        paymentMethod,
      },
      db
    );

    const holds = [];
    for (const store of q.stores) {
      const order = await repo.createOrder(
        { checkoutId, customerId, storeId: store.storeId, storeName: store.storeName, itemsTotalPaise: store.subtotalPaise },
        db
      );
      await repo.addHistory(order.id, { toStatus: "pending_confirmation", actorId: customerId, reason: "Order placed" }, db);
      for (const line of lines.filter((l) => l.storeId === store.storeId)) {
        await repo.addItem(order.id, line, db);
        if (line.stockMode === "tracked") holds.push({ order, line });
      }
    }

    // Hold stock in a fixed order (store, pack) so two checkouts never wait on each other in a circle.
    holds.sort((a, b) =>
      a.line.storeId === b.line.storeId
        ? a.line.variantId.localeCompare(b.line.variantId)
        : a.line.storeId.localeCompare(b.line.storeId)
    );
    for (const { order, line } of holds) {
      await recordMovement(db, {
        storeId: line.storeId,
        variantId: line.variantId,
        type: "reservation",
        reservedChange: line.quantity,
        reason: `Held for order ${order.orderNumber}`,
        referenceType: "order",
        referenceId: order.id,
        actorId: customerId,
      });
      await repo.addReservation(order.id, { storeId: line.storeId, variantId: line.variantId, quantity: line.quantity }, db);
    }

    await deliveryRepository.createForCheckout(checkoutId, deliveryOtp.createForCheckout(checkoutId), db);
    await cartRepository.clear(cartId, db);
    return { checkoutId, replayed: false };
  });
}

/** Cancel one store order and give back the stock held for it. */
async function cancel(orderId, {
  actorId,
  reason,
  vendorId = null,
  allowedStatuses = CANCELLABLE,
  auditAction = "order.cancel",
}) {
  return withTransaction(async (db) => {
    const before = await repo.findOrder(orderId, db, { lock: true });
    if (!before || (vendorId && before.vendorId !== vendorId)) throw new ApiError(404, "Order not found");
    if (!allowedStatuses.includes(before.status)) {
      throw new ApiError(409, `An order that is ${before.status.replaceAll("_", " ")} cannot be cancelled`, [], "CONFLICT");
    }
    for (const hold of await repo.lockHeldReservations(orderId, db)) {
      await recordMovement(db, {
        storeId: hold.storeId,
        variantId: hold.variantId,
        type: "reservation_release",
        reservedChange: -hold.quantity,
        reason: `Order ${before.orderNumber} cancelled`,
        referenceType: "order",
        referenceId: orderId,
        actorId,
      });
      await repo.closeReservation(hold.id, "released", db);
    }
    await repo.setStatus(orderId, "cancelled", { cancelReason: reason }, db);
    await repo.addHistory(orderId, { fromStatus: before.status, toStatus: "cancelled", actorId, reason }, db);
    const after = await repo.findOrder(orderId, db);
    await auditRepository.record(db, { actorId, action: auditAction, entityType: "order", entityId: orderId, before, after });
    return after;
  });
}

/** A vendor may move only their own order through the permitted shop lifecycle. */
async function transitionVendor(orderId, vendorId, actorId, transition) {
  const rule = VENDOR_TRANSITIONS[transition];
  if (!rule) throw new ApiError(400, "Unknown order transition");

  return withTransaction(async (db) => {
    const before = await repo.findOrder(orderId, db, { lock: true });
    if (!before || before.vendorId !== vendorId) throw new ApiError(404, "Order not found");
    if (before.status !== rule.from) {
      throw new ApiError(
        409,
        `An order that is ${before.status.replaceAll("_", " ")} cannot be ${transition}ed`,
        [],
        "CONFLICT"
      );
    }

    await repo.setStatus(orderId, rule.to, {}, db);
    await repo.addHistory(
      orderId,
      { fromStatus: before.status, toStatus: rule.to, actorId, reason: `Vendor ${transition}` },
      db
    );
    const after = await repo.findOrder(orderId, db);
    await auditRepository.record(db, {
      actorId,
      action: `order.vendor.${transition}`,
      entityType: "order",
      entityId: orderId,
      before,
      after,
    });
    return after;
  });
}

module.exports = { quote, place, cancel, transitionVendor, CANCELLABLE, VENDOR_TRANSITIONS };
