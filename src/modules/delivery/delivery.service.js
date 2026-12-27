const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const env = require("../../config/env");
const auditRepository = require("../audit/audit.repository");
const riderRepository = require("../rider/rider.repository");
const orderRepository = require("../order/order.repository");
const { recordMovement } = require("../inventory/inventory.service");
const otpService = require("./otp.service");
const repo = require("./delivery.repository");
const exceptions = require("./delivery-exception.repository");
const notifications = require("../notification/notification.repository");
const logger = require("../../utils/logger");

const EXCEPTION_TASK_STATUSES = ["accepted", "picking_up", "out_for_delivery"];

function requireNoOpenException(task) {
  if (task.openExceptionId) {
    throw new ApiError(409, "An admin must review the open delivery exception", [], "DELIVERY_EXCEPTION_OPEN");
  }
}

async function reportException(taskId, riderId, input) {
  return withTransaction(async (db) => {
    const task = await repo.findTask(taskId, db, { lock: true });
    if (!task || task.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    const existing = await exceptions.findByReportId(taskId, input.clientReportId, db);
    if (existing) {
      if (existing.reportedBy !== riderId || existing.reason !== input.reason || existing.notes !== (input.notes ?? null)) {
        throw new ApiError(409, "This report ID already belongs to a different report", [], "CONFLICT");
      }
      return { exception: existing, replayed: true };
    }
    requireNoOpenException(task);
    if (!EXCEPTION_TASK_STATUSES.includes(task.status)) {
      throw new ApiError(409, "An exception can only be reported for an active accepted task", [], "CONFLICT");
    }
    const exception = await exceptions.create(task, riderId, input, db);
    await auditRepository.record(db, {
      actorId: riderId, action: "delivery.exception_reported", entityType: "delivery_exception",
      entityId: exception.id, after: exception,
    });
    return { exception, replayed: false };
  });
}

async function resumeException(taskId, exceptionId, adminId, note) {
  return withTransaction(async (db) => {
    const task = await repo.findTask(taskId, db, { lock: true });
    if (!task) throw new ApiError(404, "Delivery task not found");
    const before = await exceptions.findById(taskId, exceptionId, db);
    if (!before) throw new ApiError(404, "Delivery exception not found");
    if (before.resolution === "resume" && before.resolutionNote === note) return before;
    if (before.resolvedAt || !EXCEPTION_TASK_STATUSES.includes(task.status)) {
      throw new ApiError(409, "This delivery exception can no longer be resumed", [], "CONFLICT");
    }
    const after = await exceptions.resolve(exceptionId, adminId, "resume", note, db);
    await auditRepository.record(db, {
      actorId: adminId, action: "delivery.exception_resumed", entityType: "delivery_exception",
      entityId: exceptionId, before, after,
    });
    return after;
  });
}

async function listRecoverableAssignments({ page, pageSize }) {
  const timeoutMinutes = env.delivery.assignmentTimeoutMinutes;
  return { ...(await repo.listStaleAssignments({ page, pageSize, timeoutMinutes })), timeoutMinutes };
}

async function recoverAssignment(taskId, actorId, reason) {
  return withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before) throw new ApiError(404, "Delivery task not found");
    const eligible = await repo.isStaleUnacceptedAssignment(
      taskId,
      env.delivery.assignmentTimeoutMinutes,
      db
    );
    if (!eligible) {
      throw new ApiError(
        409,
        `Only assignments unaccepted for at least ${env.delivery.assignmentTimeoutMinutes} minutes and with no picked-up items can be recovered`,
        [],
        "ASSIGNMENT_NOT_RECOVERABLE"
      );
    }
    await repo.recoverAssignment(taskId, { riderId: before.riderId, actorId, reason }, db);
    const after = await repo.findTask(taskId, db);
    await auditRepository.record(db, {
      actorId,
      action: "delivery.assignment_recovered",
      entityType: "delivery_task",
      entityId: taskId,
      before,
      after: { ...after, previousRiderId: before.riderId, recoveryReason: reason },
    });
    return after;
  });
}

async function requireRiderCapacity(riderId, taskId, db) {
  const active = await repo.countActiveTasksForRider(riderId, taskId, db);
  if (active >= env.delivery.maxActiveTasksPerRider) {
    throw new ApiError(
      409,
      `Rider has reached the active delivery limit (${env.delivery.maxActiveTasksPerRider})`,
      [],
      "RIDER_CAPACITY_REACHED"
    );
  }
}

async function assign(taskId, riderId, actorId, reason, { onlyIfUnassigned = false } = {}) {
  return withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before) throw new ApiError(404, "Delivery task not found");
    // Automatic dispatch never overrides a rider someone else assigned in the meantime.
    if (onlyIfUnassigned && before.status !== "unassigned") {
      throw new ApiError(409, "This delivery task already has a rider", [], "CONFLICT");
    }
    await repo.lockCheckoutOrders(before.checkoutId, db);
    const current = await repo.findTask(taskId, db);
    if (!["unassigned", "assigned"].includes(before.status)) {
      throw new ApiError(409, "This delivery task can no longer be reassigned", [], "CONFLICT");
    }
    if (!current.canDispatch) {
      throw new ApiError(409, "Every shop must mark its order ready before dispatch", [], "NOT_READY");
    }

    const rider = await riderRepository.findById(riderId, db, { lock: true });
    if (!rider || rider.status !== "active" || !rider.isOnline) {
      throw new ApiError(409, "Choose an active rider who is online", [], "NOT_READY");
    }
    if (rider.serviceAreaId !== before.serviceAreaId) {
      throw new ApiError(409, "The rider does not serve this delivery area", [], "NOT_SERVICEABLE");
    }
    if (before.riderId === riderId) throw new ApiError(409, "This rider is already assigned", [], "CONFLICT");
    await requireRiderCapacity(riderId, taskId, db);
    if (before.riderId && (!reason || reason.trim().length < 3)) {
      throw new ApiError(400, "A reason is required when reassigning a delivery", [
        { field: "reason", message: "Write why the rider is being changed" },
      ], "VALIDATION_ERROR");
    }

    await repo.setAssignment(
      taskId,
      {
        riderId,
        assignedBy: actorId,
        previousRiderId: before.riderId,
        action: before.riderId ? "reassigned" : "assigned",
        reason,
      },
      db
    );
    await notifications.riderAssigned(db, taskId, riderId);
    const after = await repo.findTask(taskId, db);
    await auditRepository.record(db, {
      actorId,
      action: before.riderId ? "delivery.reassign" : "delivery.assign",
      entityType: "delivery_task",
      entityId: taskId,
      before,
      after,
    });
    return after;
  });
}

async function accept(taskId, riderId) {
  return withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before || before.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    if (before.status !== "assigned") {
      throw new ApiError(409, "This delivery task is not waiting for your acceptance", [], "CONFLICT");
    }
    const rider = await riderRepository.findById(riderId, db, { lock: true });
    if (!rider || rider.status !== "active") {
      throw new ApiError(409, "Your rider account is not active", [], "RIDER_NOT_ELIGIBLE");
    }
    await requireRiderCapacity(riderId, taskId, db);
    await repo.acceptAssignment(taskId, { riderId }, db);
    return repo.findTask(taskId, db);
  });
}

async function reject(taskId, riderId, reason) {
  return withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before || before.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    if (before.status !== "assigned") {
      throw new ApiError(409, "Only a newly assigned delivery task can be rejected", [], "CONFLICT");
    }
    await repo.rejectAssignment(taskId, { riderId, actorId: riderId, reason }, db);
    return repo.findTask(taskId, db);
  });
}

async function pickup(taskId, stopId, riderId, pickupCode) {
  const outcome = await withTransaction(async (db) => {
    const task = await repo.findTask(taskId, db, { lock: true });
    if (!task || task.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    requireNoOpenException(task);
    if (!["accepted", "picking_up"].includes(task.status)) {
      throw new ApiError(409, "This delivery task is not ready for pickup", [], "CONFLICT");
    }

    const stop = await repo.findStop(taskId, stopId, db, { lock: true });
    if (!stop) throw new ApiError(404, "Pickup stop not found");
    if (stop.status === "cancelled") {
      throw new ApiError(409, "This pickup stop was cancelled", [], "CONFLICT");
    }
    if (stop.status !== "pending") {
      throw new ApiError(409, "This pickup stop is already confirmed", [], "CONFLICT");
    }
    if (stop.orderStatus !== "ready_for_pickup") {
      throw new ApiError(409, "This shop's order is no longer ready for pickup", [], "CONFLICT");
    }
    const verification = await repo.readPickupVerification(stopId, db);
    if (verification.locked) return { locked: true };
    if (!otpService.matchesPickupCode(stopId, verification.pickupNonce, riderId, pickupCode)) {
      return { locked: await repo.recordPickupFailure(stopId, env.delivery, db), wrong: true };
    }

    await repo.pickupStop(stopId, db);
    await repo.setPickingUp(taskId, db);
    if ((await repo.remainingStops(taskId, db)) === 0) {
      await repo.markOutForDelivery(taskId, riderId, db);
    }

    const after = await repo.findTask(taskId, db);
    await auditRepository.record(db, {
      actorId: riderId,
      action: "delivery.pickup",
      entityType: "delivery_stop",
      entityId: stopId,
      before: stop,
      after: after.stops.find((candidate) => candidate.id === stopId),
    });
    return { task: after };
  });
  if (outcome.locked) {
    throw new ApiError(429, "Too many wrong pickup codes. Try again when the pickup unlocks.", [], "TOO_MANY_ATTEMPTS");
  }
  if (outcome.wrong) {
    throw new ApiError(400, "The pickup code is not correct", [], "INVALID_PICKUP_CODE");
  }
  return outcome.task;
}

/**
 * The rider hands over the goods and types the customer's delivery code.
 * Held stock becomes a sale here (provisional deduction point: confirmed delivery).
 */
async function deliver(taskId, riderId, otp) {
  if (!otpService.isEnabled()) {
    throw new ApiError(409, "Delivery confirmation is switched off on the server", [], "NOT_READY");
  }

  const outcome = await withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before || before.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    requireNoOpenException(before);
    if (before.status !== "out_for_delivery") {
      throw new ApiError(409, "Collect every shop's order before completing the delivery", [], "CONFLICT");
    }
    if (before.otpLocked) return { locked: true };
    // A wrong code returns instead of throwing, so the attempt count is committed.
    const material = await repo.findOtpMaterial(taskId, db);
    if (!otpService.matches(before.checkoutId, { ...material, otpMode: before.otpMode }, otp)) {
      return { locked: await repo.recordOtpFailure(taskId, env.delivery, db), wrong: true };
    }

    for (const hold of await repo.lockHeldReservations(taskId, db)) {
      await recordMovement(db, {
        storeId: hold.storeId,
        variantId: hold.variantId,
        type: "sale_deduction",
        onHandChange: -hold.quantity,
        reservedChange: -hold.quantity,
        reason: `Delivered with order ${hold.orderNumber}`,
        referenceType: "order",
        referenceId: hold.orderId,
        actorId: riderId,
      });
      await orderRepository.closeReservation(hold.id, "consumed", db);
    }
    await repo.markDelivered(taskId, riderId, otpService.proofMethod(before.otpMode), db);

    const after = await repo.findTask(taskId, db);
    await auditRepository.record(db, {
      actorId: riderId,
      action: "delivery.deliver",
      entityType: "delivery_task",
      entityId: taskId,
      before,
      after,
    });
    return { task: after };
  });

  if (outcome.locked) {
    const message = `Too many wrong codes. Try again in ${env.delivery.otpLockMinutes} minutes or call support.`;
    throw new ApiError(429, message, [{ field: "otp", message }], "TOO_MANY_ATTEMPTS");
  }
  if (outcome.wrong) {
    const message = "The delivery code is not correct";
    throw new ApiError(400, message, [{ field: "otp", message }], "INVALID_OTP");
  }
  return outcome.task;
}

const AUTO_BATCH = 20;
const AUTO_ASSIGN_REASON = "Automatic: longest-idle free rider (D-035)";

/**
 * One automatic-dispatch pass (D-035), when AUTO_DISPATCH is on.
 * 1. Assignments not accepted within the timeout go back to the queue; that rider is skipped next time.
 * 2. Each packed, unassigned task goes to the longest-idle free rider whose app was seen recently.
 * Every step reuses the manual checks, so a task or rider that changed meanwhile is simply skipped.
 */
async function autoDispatch() {
  if (!env.delivery.autoDispatch) return { recovered: 0, assigned: 0 };
  const { assignmentTimeoutMinutes, riderSeenMinutes, maxActiveTasksPerRider } = env.delivery;
  let recovered = 0;
  let assigned = 0;

  for (const taskId of await repo.listStaleAssignmentIds(assignmentTimeoutMinutes, AUTO_BATCH)) {
    try {
      await recoverAssignment(taskId, null, `Not accepted within ${assignmentTimeoutMinutes} minutes; offering it to the next rider`);
      recovered += 1;
      logger.info("delivery.auto_recovered", { taskId });
    } catch (error) {
      logger.info("delivery.auto_recover_skipped", { taskId, errorCode: error.code });
    }
  }

  for (const taskId of await repo.listDispatchableTaskIds(AUTO_BATCH)) {
    const riderId = await repo.pickLongestIdleRider(taskId, {
      seenMinutes: riderSeenMinutes,
      maxActive: maxActiveTasksPerRider,
    });
    if (!riderId) continue;
    try {
      await assign(taskId, riderId, null, AUTO_ASSIGN_REASON, { onlyIfUnassigned: true });
      assigned += 1;
      logger.info("delivery.auto_assigned", { taskId, riderId });
    } catch (error) {
      logger.info("delivery.auto_assign_skipped", { taskId, riderId, errorCode: error.code });
    }
  }
  return { recovered, assigned };
}

module.exports = {
  assign, accept, reject, pickup, deliver, reportException, resumeException,
  listRecoverableAssignments, recoverAssignment, autoDispatch,
};
