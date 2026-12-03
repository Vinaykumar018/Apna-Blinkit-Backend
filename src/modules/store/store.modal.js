/**
 * Store rules. A "store" is any place that fulfils orders (docs D-002, hybrid):
 *   hub           platform-owned stock, no vendor
 *   partner_store a vendor's shop
 *
 *   pending   -> active | closed
 *   active    -> suspended | closed
 *   suspended -> active | closed
 *   closed    (final)
 */
const SOURCE_TYPES = ["hub", "partner_store"];
const STORE_STATUSES = ["pending", "active", "suspended", "closed"];

const STORE_STATUS_TRANSITIONS = {
  pending: ["active", "closed"],
  active: ["suspended", "closed"],
  suspended: ["active", "closed"],
  closed: [],
};

const STATUSES_NEEDING_REASON = ["suspended", "closed"];

/**
 * What must be in place before a store goes live (docs: partner onboarding —
 * "Record store address, map location, service zones and operating hours ...
 * Activate only after admin approval"). Returns a list of problems.
 */
function activationProblems(store, { zones, hours }) {
  const problems = [];
  if (store.latitude === null || store.longitude === null) {
    problems.push({ field: "location", message: "Set the store's map location (latitude and longitude)." });
  }
  if (zones.length === 0) {
    problems.push({ field: "zones", message: "Choose at least one zone the store delivers to." });
  }
  if (hours.length === 0) {
    problems.push({ field: "hours", message: "Set the store's opening hours." });
  }
  if (store.sourceType === "partner_store" && store.vendorStatus !== "active") {
    problems.push({ field: "vendor", message: "Approve the vendor before activating its store." });
  }
  return problems;
}

module.exports = {
  SOURCE_TYPES,
  STORE_STATUSES,
  STORE_STATUS_TRANSITIONS,
  STATUSES_NEEDING_REASON,
  activationProblems,
};
