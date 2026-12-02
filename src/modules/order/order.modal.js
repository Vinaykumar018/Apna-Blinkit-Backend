/**
 * Order model definition placeholder.
 */
const ORDER_STATUSES = [
  "pending",
  "accepted",
  "rejected",
  "preparing",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivered",
  "cancelled",
];

const PAYMENT_METHODS = ["cod", "online"];

const OrderSchemaFields = {
  customerId: "string",
  vendorId: "string",
  deliveryPartnerId: "string | null",
  address: "string",
  paymentMethod: PAYMENT_METHODS,
  status: ORDER_STATUSES,
  totalAmount: "number",
};

module.exports = { ORDER_STATUSES, PAYMENT_METHODS, OrderSchemaFields };
