const { sendSuccess } = require("../../utils/apiResponse");
const deliveryRepository = require("./delivery.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Delivery module is ready" });
}

async function getAssigned(req, res) {
  const result = await deliveryRepository.listAssignedOrders(req.user.id);
  return sendSuccess(res, {
    message: "Assigned deliveries endpoint initialized",
    data: result,
  });
}

async function updateAvailability(req, res) {
  const result = await deliveryRepository.updateAvailability(req.user.id, req.body.isOnline);
  return sendSuccess(res, {
    message: "Delivery availability updated",
    data: result,
  });
}

async function updateOrderStatus(req, res) {
  const result = await deliveryRepository.updateDeliveryStatus(
    req.params.orderId,
    req.body.status,
    req.user.id
  );
  return sendSuccess(res, {
    message: "Delivery order status updated",
    data: result,
  });
}

module.exports = { health, getAssigned, updateAvailability, updateOrderStatus };
