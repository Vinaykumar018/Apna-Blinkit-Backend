/**
 * Cart model definition placeholder.
 * Initial version assumes one vendor per order/cart.
 */
const CartSchemaFields = {
  customerId: "string",
  vendorId: "string | null",
  items: "array",
};

module.exports = { CartSchemaFields };
