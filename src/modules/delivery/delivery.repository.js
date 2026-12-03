/**
 * Delivery partner data access layer placeholder.
 */
async function listAssignedOrders(partnerId = null) {
  return {
    partnerId,
    items: [],
  };
}

// TODO(delivery): only update orders assigned to this partner.
async function updateDeliveryStatus(orderId, status, partnerId) {
  return { orderId, status, partnerId };
}

module.exports = {
  listAssignedOrders,
  updateDeliveryStatus,
};
