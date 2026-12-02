/**
 * Delivery partner model definition placeholder.
 */
const DELIVERY_STATUSES = [
  "accepted",
  "rejected",
  "reached_store",
  "picked_up",
  "out_for_delivery",
  "reached_customer",
  "delivered",
];

const DeliveryPartnerSchemaFields = {
  userId: "string",
  isOnline: "boolean",
  vehicleType: "string",
};

module.exports = { DELIVERY_STATUSES, DeliveryPartnerSchemaFields };
