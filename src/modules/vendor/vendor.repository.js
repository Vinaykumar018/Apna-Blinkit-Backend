/**
 * Vendor data access layer placeholder.
 */
async function listVendors(filters = {}) {
  return {
    items: [],
    filters,
  };
}

async function findVendorById(id) {
  return { id };
}

async function createVendor(payload) {
  return { id: null, ...payload, isOpen: true, isActive: true };
}

async function updateVendorAvailability(id, isOpen) {
  return { id, isOpen };
}

module.exports = {
  listVendors,
  findVendorById,
  createVendor,
  updateVendorAvailability,
};
