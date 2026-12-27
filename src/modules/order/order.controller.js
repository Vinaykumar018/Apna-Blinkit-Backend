const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { pageMeta } = require("../../utils/rows");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./order.repository");
const service = require("./order.service");
const deliveryRepository = require("../delivery/delivery.repository");
const deliveryOtp = require("../delivery/otp.service");

const OTP_HIDDEN_STATUSES = ["delivered", "failed", "cancelled"];

/** A checkout with its address, totals and every store order with items. */
async function checkoutDetail(checkoutId) {
  const checkout = await repo.findCheckout(checkoutId);
  const orders = await repo.checkoutOrders(checkoutId);
  const withItems = await Promise.all(orders.map(async (o) => ({ ...o, items: await repo.orderItems(o.id) })));
  const task = await deliveryRepository.findByCheckout(checkoutId);
  // The customer tells this code to the rider at the door; it is never shown to riders.
  const delivery = task && {
    status: task.status,
    riderName: task.riderName,
    deliveredAt: task.status === "delivered" ? task.completedAt : null,
    otp: OTP_HIDDEN_STATUSES.includes(task.status)
      ? null
      : deliveryOtp.codeFor(checkoutId, await deliveryRepository.findOtpMaterial(task.id)),
  };
  return { ...checkout, orders: withItems, delivery: delivery || null };
}

// ---------------------------------------------------------------- customer

async function quote(req, res) {
  const data = await service.quote(req.user.id, req.body.addressId);
  return sendSuccess(res, { message: "Checkout quote", data });
}

async function place(req, res) {
  const { checkoutId, replayed } = await service.place(req.user.id, req.body);
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: replayed ? "Order already placed" : "Order placed",
    data: await checkoutDetail(checkoutId),
  });
}

async function listMine(req, res) {
  const { items, total } = await repo.listCheckouts(req.user.id, req.validQuery);
  return sendSuccess(res, { message: "Your orders", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getMine(req, res) {
  const checkout = await repo.findCheckout(req.params.id);
  // Someone else's checkout looks like it does not exist.
  if (!checkout || checkout.customerId !== req.user.id) throw new ApiError(404, "Order not found");
  return sendSuccess(res, { message: "Order fetched", data: await checkoutDetail(checkout.id) });
}

async function cancelMine(req, res) {
  const order = await service.cancel(req.params.id, {
    actorId: req.user.id,
    customerId: req.user.id,
    reason: req.body.reason,
    allowedStatuses: service.CANCELLABLE,
    auditAction: "order.customer.cancel",
  });
  return sendSuccess(res, { message: "Order cancelled", data: order });
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await repo.listOrders(req.validQuery);
  return sendSuccess(res, { message: "Orders fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const order = await repo.findOrder(req.params.id);
  if (!order) throw new ApiError(404, "Order not found");
  const [items, history, checkout] = await Promise.all([
    repo.orderItems(order.id),
    repo.orderHistory(order.id),
    repo.findCheckout(order.checkoutId),
  ]);
  const otherOrders = (await repo.checkoutOrders(order.checkoutId)).filter((o) => o.id !== order.id);
  return sendSuccess(res, { message: "Order fetched", data: { ...order, items, history, checkout, otherOrders } });
}

async function cancel(req, res) {
  const order = await service.cancel(req.params.id, { actorId: req.user.id, reason: req.body.reason });
  return sendSuccess(res, { message: "Order cancelled", data: order });
}

// ---------------------------------------------------------------- vendor

async function currentVendor(req) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function listVendor(req, res) {
  const vendor = await currentVendor(req);
  const { items, total } = await repo.listOrders({ ...req.validQuery, vendorId: vendor.id });
  return sendSuccess(res, { message: "Your orders fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getVendorOrder(req, res) {
  const vendor = await currentVendor(req);
  const order = await repo.findOrder(req.params.id);
  if (!order || order.vendorId !== vendor.id) throw new ApiError(404, "Order not found");
  const [items, history, checkout, deliveryTask] = await Promise.all([
    repo.orderItems(order.id),
    repo.orderHistory(order.id),
    repo.findCheckout(order.checkoutId),
    repo.findOrderDeliveryTracking(order.id),
  ]);
  return sendSuccess(res, {
    message: "Order fetched",
    data: { ...order, items, history, checkout, deliveryTask },
  });
}

async function getVendorOrderTracking(req, res) {
  const vendor = await currentVendor(req);
  const order = await repo.findOrder(req.params.id);
  if (!order || order.vendorId !== vendor.id) throw new ApiError(404, "Order not found");
  const [history, deliveryTask] = await Promise.all([
    repo.orderHistory(order.id),
    repo.findOrderDeliveryTracking(order.id),
  ]);
  return sendSuccess(res, {
    message: "Order tracking fetched",
    data: { order, history, deliveryTask },
  });
}

async function transitionVendor(req, res) {
  const vendor = await currentVendor(req);
  const order = await service.transitionVendor(req.params.id, vendor.id, req.user.id, req.params.transition);
  const messages = { accept: "Order accepted", prepare: "Order preparation started", ready: "Order ready for pickup" };
  return sendSuccess(res, { message: messages[req.params.transition], data: order });
}

async function savePacking(req, res) {
  const vendor = await currentVendor(req);
  const data = await service.savePacking(req.params.id, req.params.itemId, vendor.id, req.user.id, req.body);
  return sendSuccess(res, { message: "Packing quantities saved", data });
}

async function getPickupCode(req, res) {
  const vendor = await currentVendor(req);
  const data = await service.vendorPickupCode(req.params.id, vendor.id);
  res.set("Cache-Control", "no-store");
  return sendSuccess(res, { message: "Pickup code fetched", data });
}

async function rejectVendor(req, res) {
  const vendor = await currentVendor(req);
  const order = await service.cancel(req.params.id, {
    actorId: req.user.id,
    reason: req.body.reason,
    vendorId: vendor.id,
    allowedStatuses: ["pending_confirmation"],
    auditAction: "order.vendor.reject",
  });
  return sendSuccess(res, { message: "Order rejected", data: order });
}

module.exports = {
  quote,
  place,
  listMine,
  getMine,
  cancelMine,
  list,
  getById,
  cancel,
  listVendor,
  getVendorOrder,
  getVendorOrderTracking,
  transitionVendor,
  savePacking,
  getPickupCode,
  rejectVendor,
};
