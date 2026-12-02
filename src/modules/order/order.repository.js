/**
 * Order data access layer placeholder.
 */
async function listOrders(filters = {}) {
  return {
    items: [],
    filters,
  };
}

async function findOrderById(id) {
  return { id };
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
