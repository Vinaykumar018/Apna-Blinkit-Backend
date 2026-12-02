/**
 * Delivery partner data access layer placeholder.
 */
async function listAssignedOrders(partnerId = null) {
  return {
    partnerId,
    items: [],
  };
}

async function updateAvailability(partnerId, isOnline) {
  return { partnerId, isOnline };
}

// TODO(delivery): only update orders assigned to this partner.
async function updateDeliveryStatus(orderId, status, partnerId) {
  return { orderId, status, partnerId };
}

module.exports = {
  listAssignedOrders,
  updateAvailability,
  updateDeliveryStatus,
};
