const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const auditRepository = require("../audit/audit.repository");
const riderRepository = require("../rider/rider.repository");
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

module.exports = { assign, accept, reject, pickup };
