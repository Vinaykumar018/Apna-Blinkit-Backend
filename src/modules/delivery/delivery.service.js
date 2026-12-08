const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const env = require("../../config/env");
const auditRepository = require("../audit/audit.repository");
const riderRepository = require("../rider/rider.repository");
const orderRepository = require("../order/order.repository");
const { recordMovement } = require("../inventory/inventory.service");
const otpService = require("./otp.service");
const repo = require("./delivery.repository");

async function assign(taskId, riderId, actorId, reason) {
  return withTransaction(async (db) => {
    const before = await repo.findTask(taskId, db, { lock: true });
    if (!before) throw new ApiError(404, "Delivery task not found");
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

async function pickup(taskId, stopId, riderId) {
  return withTransaction(async (db) => {
    const task = await repo.findTask(taskId, db, { lock: true });
    if (!task || task.riderId !== riderId) throw new ApiError(404, "Delivery task not found");
    if (!["accepted", "picking_up"].includes(task.status)) {
      throw new ApiError(409, "This delivery task is not ready for pickup", [], "CONFLICT");
    }

    const stop = await repo.findStop(taskId, stopId, db, { lock: true });
    if (!stop) throw new ApiError(404, "Pickup stop not found");
    if (stop.status !== "pending") {
      throw new ApiError(409, "This pickup stop is already confirmed", [], "CONFLICT");
    }
    if (stop.orderStatus !== "ready_for_pickup") {
      throw new ApiError(409, "This shop's order is no longer ready for pickup", [], "CONFLICT");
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
    return after;
  });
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

module.exports = { assign, accept, reject, pickup, deliver };
