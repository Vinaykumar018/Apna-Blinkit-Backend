// Placing a checkout and cancelling a store order. Docs: 05/01 placement flow,
// 05/03 stock reservation, D-029 (one checkout, one order per shop), D-030.
const ApiError = require("../../utils/ApiError");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { withTransaction } = require("../../config/db");
const auditRepository = require("../audit/audit.repository");
const addressRepository = require("../address/address.repository");
const cartRepository = require("../cart/cart.repository");
const cartService = require("../cart/cart.service");
const deliveryRepository = require("../delivery/delivery.repository");
const deliveryOtp = require("../delivery/otp.service");
const notifications = require("../notification/notification.repository");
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
      await notifications.vendorOrderCreated(db, order.id);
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
  customerId = null,
  allowedStatuses = CANCELLABLE,
  auditAction = "order.cancel",
  expiryMinutes = null,
}) {
  return withTransaction(async (db) => {
    // Dispatch and pickup also take the task lock before changing its orders.
    const task = await deliveryRepository.lockTaskForOrder(orderId, db);
    const before = await repo.findOrder(orderId, db, { lock: true });
    if (!before || (vendorId && before.vendorId !== vendorId) || (customerId && before.customerId !== customerId)) {
      throw new ApiError(404, "Order not found");
    }
    if (expiryMinutes !== null && !(await repo.hasExpired(orderId, expiryMinutes, db))) return null;
    if (!allowedStatuses.includes(before.status)) {
      throw new ApiError(409, `An order that is ${before.status.replaceAll("_", " ")} cannot be cancelled`, [], "CONFLICT");
    }
    if (task?.stopStatus === "picked_up") {
      throw new ApiError(409, "This shop's order has already been picked up", [], "CONFLICT");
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
    if (task) await deliveryRepository.cancelStop(task.id, orderId, actorId, db);
    await repo.addHistory(orderId, { fromStatus: before.status, toStatus: "cancelled", actorId, reason }, db);
    const after = await repo.findOrder(orderId, db);
    await auditRepository.record(db, { actorId, action: auditAction, entityType: "order", entityId: orderId, before, after });
    return after;
  });
}

async function expireUnacceptedOrders() {
  const minutes = env.orders.acceptanceExpiryMinutes;
  const candidates = await repo.expiredPendingOrders(minutes, 50);
  let expired = 0;
  for (const orderId of candidates) {
    try {
      const order = await cancel(orderId, {
        actorId: null,
        allowedStatuses: ["pending_confirmation"],
        reason: `Vendor acceptance window expired after ${minutes} minutes`,
        auditAction: "order.expire",
        expiryMinutes: minutes,
      });
      if (order) expired += 1;
    } catch (error) {
      logger.error("order.expiry_failed", { orderId, errorCode: error.code });
    }
  }
  return expired;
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
    if (transition === "accept" && await repo.hasExpired(orderId, env.orders.acceptanceExpiryMinutes, db)) {
      throw new ApiError(409, "The vendor acceptance window has expired", [], "ORDER_EXPIRED");
    }
    if (transition === "ready") {
      const items = await repo.orderItems(orderId, db);
      const incomplete = items.filter((item) => item.packedQuantity !== item.quantity);
      if (items.length === 0 || incomplete.length > 0) {
        throw new ApiError(409, "Pack every item before marking the order ready",
          incomplete.map((item) => ({
            field: item.id, message: `Pack ${item.quantity} of ${item.productName} (${item.variantName})`,
          })), "NOT_READY");
      }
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

async function savePacking(orderId, itemId, vendorId, actorId, counts) {
  return withTransaction(async (db) => {
    const order = await repo.findOrder(orderId, db, { lock: true });
    if (!order || order.vendorId !== vendorId) throw new ApiError(404, "Order not found");
    if (order.status !== "preparing") {
      throw new ApiError(409, "Start preparing the order before updating packing quantities", [], "CONFLICT");
    }
    const before = (await repo.orderItems(orderId, db)).find((item) => item.id === itemId);
    if (!before) throw new ApiError(404, "Order item not found");
    const violation = counts.pickedQuantity > before.quantity
      ? { field: "pickedQuantity", message: "Picked quantity cannot exceed ordered quantity" }
      : counts.packedQuantity > counts.pickedQuantity
        ? { field: "packedQuantity", message: "Packed quantity cannot exceed picked quantity" }
        : null;
    if (violation) throw new ApiError(400, violation.message, [violation], "VALIDATION_ERROR");
    if (counts.pickedQuantity === before.pickedQuantity && counts.packedQuantity === before.packedQuantity) return before;

    await repo.saveItemPacking(itemId, counts, db);
    const after = { ...before, ...counts };
    await auditRepository.record(db, {
      actorId, action: "order.item_packing", entityType: "order_item", entityId: itemId, before, after,
    });
    return after;
  });
}

async function vendorPickupCode(orderId, vendorId) {
  const stop = await deliveryRepository.findVendorPickup(orderId, vendorId);
  if (!stop) throw new ApiError(404, "Order not found");
  if (stop.orderStatus !== "ready_for_pickup" || stop.stopStatus !== "pending" ||
      !["accepted", "picking_up"].includes(stop.taskStatus)) {
    throw new ApiError(409, "The rider must accept the task and the pickup must be pending", [], "NOT_READY");
  }
  return { stopId: stop.id, pickupCode: deliveryOtp.pickupCodeFor(stop.id, stop.pickupNonce, stop.riderId) };
}

module.exports = { quote, place, cancel, expireUnacceptedOrders, transitionVendor, savePacking, vendorPickupCode, CANCELLABLE, VENDOR_TRANSITIONS };
