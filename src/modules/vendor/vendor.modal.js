/**
 * Vendor rules. A vendor is the business behind one or more partner stores.
 * Its status follows the shared approval life cycle in src/utils/approval.js.
 */
const { APPROVAL_STATUSES, APPROVAL_TRANSITIONS, STATUSES_NEEDING_REASON } = require("../../utils/approval");

module.exports = {
  VENDOR_STATUSES: APPROVAL_STATUSES,
  VENDOR_STATUS_TRANSITIONS: APPROVAL_TRANSITIONS,
  STATUSES_NEEDING_REASON,
};
