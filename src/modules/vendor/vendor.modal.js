/**
 * Vendor store model definition placeholder.
 */
const SERVICEABLE_TOWNS = ["Kannauj", "Bilhaur"];

const VendorSchemaFields = {
  shopName: "string",
  ownerName: "string",
  phone: "string",
  town: SERVICEABLE_TOWNS,
  address: "string",
  isOpen: "boolean",
  isActive: "boolean",
};

module.exports = { SERVICEABLE_TOWNS, VendorSchemaFields };
