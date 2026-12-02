const { sendSuccess } = require("../../utils/apiResponse");
const deliveryRepository = require("./delivery.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Delivery module is ready" });
}

async function getAssigned(req, res) {
  const result = await deliveryRepository.listAssignedOrders(req.query.partnerId || null);
  return sendSuccess(res, {
    message: "Assigned deliveries endpoint initialized",
    data: result,
  });
}

async function updateAvailability(req, res) {
  const result = await deliveryRepository.updateAvailability(req.body.isOnline);
  return sendSuccess(res, {
    message: "Delivery availability updated",
    data: result,
  });
}

async function updateOrderStatus(req, res) {
  const result = await deliveryRepository.updateDeliveryStatus(
    req.params.orderId,
    req.body.status
  );
  return sendSuccess(res, {
    message: "Delivery order status updated",
    data: result,
  });
}

module.exports = { health, getAssigned, updateAvailability, updateOrderStatus };
