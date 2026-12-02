/**
 * Cart data access layer placeholder.
 */
async function getCart(customerId = null) {
  return {
    customerId,
    vendorId: null,
    items: [],
  };
}

async function addCartItem(payload) {
  return payload;
}

async function removeCartItem(itemId) {
  return { itemId, removed: true };
}

module.exports = { getCart, addCartItem, removeCartItem };
