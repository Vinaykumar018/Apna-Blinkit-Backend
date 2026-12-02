/**
 * Delivery partner data access layer placeholder.
 */
async function listAssignedOrders(partnerId = null) {
  return {
    partnerId,
    items: [],
  };
}

async function updateAvailability(isOnline) {
  return { isOnline };
}

async function updateDeliveryStatus(orderId, status) {
  return { orderId, status };
}

module.exports = {
  listAssignedOrders,
  updateAvailability,
  updateDeliveryStatus,
};
