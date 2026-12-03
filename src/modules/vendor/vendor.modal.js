/**
 * Vendor rules. A vendor is the business behind one or more partner stores.
 *
 *   pending   -> active (approved) | rejected
 *   active    -> suspended
 *   suspended -> active
 *   rejected  -> pending (re-opened for review)
 */
const VENDOR_STATUSES = ["pending", "active", "suspended", "rejected"];

const VENDOR_STATUS_TRANSITIONS = {
  pending: ["active", "rejected"],
  active: ["suspended"],
  suspended: ["active"],
  rejected: ["pending"],
};

// Saying why protects the business in a dispute, and goes in the audit log.
const STATUSES_NEEDING_REASON = ["suspended", "rejected"];

module.exports = { VENDOR_STATUSES, VENDOR_STATUS_TRANSITIONS, STATUSES_NEEDING_REASON };
