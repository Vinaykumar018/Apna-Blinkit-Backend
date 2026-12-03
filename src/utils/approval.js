/**
 * Shared approval life cycle for partners who sign up and need Super Admin
 * approval (vendors, delivery partners):
 *
 *   pending   -> active (approved) | rejected
 *   active    -> suspended
 *   suspended -> active
 *   rejected  -> pending (re-opened for review)
 *
 * Rejecting or suspending needs a reason (kept in the audit log).
 */
const ApiError = require("./ApiError");

const APPROVAL_STATUSES = ["pending", "active", "suspended", "rejected"];

const APPROVAL_TRANSITIONS = {
  pending: ["active", "rejected"],
  active: ["suspended"],
  suspended: ["active"],
  rejected: ["pending"],
};

const STATUSES_NEEDING_REASON = ["suspended", "rejected"];

/** Throw a clear error if `from -> to` is not allowed. `label` is e.g. "vendor". */
function assertApprovalChange(label, from, to, reason) {
  if (from === to) throw new ApiError(409, `The ${label} is already ${to}`);
  if (!APPROVAL_TRANSITIONS[from].includes(to)) {
    throw new ApiError(409, `A ${from} ${label} cannot be changed to ${to}`);
  }
  if (STATUSES_NEEDING_REASON.includes(to) && !reason) {
    throw new ApiError(400, `A reason is required to mark a ${label} ${to}`, [
      { field: "reason", message: "reason is required" },
    ], "VALIDATION_ERROR");
  }
}

module.exports = { APPROVAL_STATUSES, APPROVAL_TRANSITIONS, STATUSES_NEEDING_REASON, assertApprovalChange };
