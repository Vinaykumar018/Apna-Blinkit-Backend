const { sendSuccess } = require("../../utils/apiResponse");
const orderRepository = require("./order.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Order module is ready" });
}

async function list(req, res) {
  const { status, vendorId, customerId } = req.query;
  const result = await orderRepository.listOrders({ status, vendorId, customerId });
  return sendSuccess(res, {
    message: "Orders endpoint initialized",
    data: result,
  });
}

async function getById(req, res) {
  const order = await orderRepository.findOrderById(req.params.id);
  return sendSuccess(res, {
    message: "Order detail endpoint initialized",
    data: order,
  });
}

async function create(req, res) {
  const order = await orderRepository.createOrder(req.body);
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
