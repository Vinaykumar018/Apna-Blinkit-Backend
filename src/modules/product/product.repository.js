/**
 * Product data access layer placeholder.
 */
async function listProducts(filters = {}) {
  return {
    items: [],
    filters,
  };
}

async function findProductById(id) {
  return { id };
}

async function createProduct(payload) {
  return { id: null, ...payload, isAvailable: true };
}

module.exports = { listProducts, findProductById, createProduct };
