/**
 * Order data access layer placeholder.
 */
async function listOrders(filters = {}) {
  return {
    items: [],
    filters,
  };
}

// Placeholder: there is no orders table yet, so nothing is ever found.
async function findOrderById(id) {
  return null;
}

async function createOrder(payload) {
  return { id: null, ...payload, status: "pending" };
}

async function updateOrderStatus(id, status) {
  return { id, status };
}

module.exports = {
  listOrders,
  findOrderById,
  createOrder,
  updateOrderStatus,
};
