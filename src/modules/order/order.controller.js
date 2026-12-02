const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const orderRepository = require("./order.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Order module is ready" });
}

async function list(req, res) {
  const { status, vendorId } = req.query;
  // A customer can only list their own orders, whatever customerId they send.
  const customerId = req.user.role === "customer" ? req.user.id : req.query.customerId;
  const result = await orderRepository.listOrders({ status, vendorId, customerId });
  return sendSuccess(res, {
    message: "Orders endpoint initialized",
    data: result,
  });
}

async function getById(req, res) {
  const order = await orderRepository.findOrderById(req.params.id);
  // Same answer for "not found" and "not yours", so order IDs cannot be probed.
  if (!order || (req.user.role === "customer" && order.customerId !== req.user.id)) {
    throw new ApiError(404, "Order not found");
  }
  return sendSuccess(res, {
    message: "Order detail endpoint initialized",
    data: order,
  });
}

async function create(req, res) {
  const order = await orderRepository.createOrder({ ...req.body, customerId: req.user.id });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Order create endpoint initialized",
    data: order,
  });
}

async function updateStatus(req, res) {
  const order = await orderRepository.updateOrderStatus(req.params.id, req.body.status);
  return sendSuccess(res, {
    message: "Order status updated",
    data: order,
  });
}

module.exports = { health, list, getById, create, updateStatus };
