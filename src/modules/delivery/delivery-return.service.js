const ApiError = require("../../utils/ApiError");
const { withTransaction } = require("../../config/db");
const audit = require("../audit/audit.repository");
const delivery = require("./delivery.repository");
const exceptions = require("./delivery-exception.repository");
const order = require("../order/order.repository");
const { recordMovement } = require("../inventory/inventory.service");
const repo = require("./delivery-return.repository");

async function lockTaskAndException(taskId, exceptionId, db) {
  const task = await delivery.findTask(taskId, db, { lock: true });
  if (!task) throw new ApiError(404, "Delivery task not found");
  const exception = await exceptions.findById(taskId, exceptionId, db);
  if (!exception) throw new ApiError(404, "Delivery exception not found");
  return { task, exception };
}

function sortedItems(items) {
  return [...items].sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
}

async function getReturn(taskId, exceptionId) {
  return withTransaction(async (db) => {
    const { task, exception } = await lockTaskAndException(taskId, exceptionId, db);
    return {
      taskStatus: task.status,
      exception,
      pickedItems: await repo.listPickedItems(taskId, db),
      inspection: await repo.findInspection(taskId, db),
      cashObservation: await repo.findCashObservation(taskId, db),
    };
  });
}

function inspectItems(pickedItems, provided) {
  const counts = new Map(provided.map((item) => [item.orderItemId, item]));
  if (counts.size !== provided.length || counts.size !== pickedItems.length) {
    const message = "Provide exactly one inspection for each picked-up order item";
    throw new ApiError(400, message, [{ field: "items", message }], "VALIDATION_ERROR");
  }
  for (const item of pickedItems) {
    const result = counts.get(item.orderItemId);
    if (!result || result.sellableQuantity + result.damagedQuantity + result.missingQuantity !== item.quantity) {
      const message = `Sellable, damaged, and missing quantities must total ${item.quantity}`;
      throw new ApiError(400, message, [{ field: item.orderItemId, message }], "VALIDATION_ERROR");
    }
  }
  return counts;
}

async function settleReturnedStock(taskId, inspectionId, actorId, pickedItems, counts, db) {
  const lines = new Map(pickedItems.map((item) => [`${item.orderId}:${item.variantId}`, item]));
  const holds = await delivery.lockHeldReservations(taskId, db);
  if (holds.length !== pickedItems.filter((item) => item.stockHeld).length) {
    throw new ApiError(409, "Held stock no longer matches the picked-up items", [], "CONFLICT");
  }
  for (const hold of holds) {
    const item = lines.get(`${hold.orderId}:${hold.variantId}`);
    if (!item?.stockHeld || item.quantity !== hold.quantity) {
      throw new ApiError(409, "Held stock no longer matches the picked-up items", [], "CONFLICT");
    }
    const result = counts.get(item.orderItemId);
    const movement = { storeId: hold.storeId, variantId: hold.variantId, referenceType: "delivery_return",
      referenceId: inspectionId, actorId };
    await recordMovement(db, { ...movement, type: "reservation_release", reservedChange: -hold.quantity,
      reason: `Return inspected for ${hold.orderNumber}` });
    if (result.damagedQuantity > 0) {
      await recordMovement(db, { ...movement, type: "damage", onHandChange: -result.damagedQuantity,
        reason: `Damaged items from return for ${hold.orderNumber}` });
    }
    if (result.missingQuantity > 0) {
      await recordMovement(db, { ...movement, type: "manual_adjustment", onHandChange: -result.missingQuantity,
        reason: `Missing items from return for ${hold.orderNumber}` });
    }
    await order.closeReservation(hold.id, "released", db);
  }
}

async function confirmReturn(taskId, exceptionId, actorId, { note, items }) {
  return withTransaction(async (db) => {
    const { task, exception } = await lockTaskAndException(taskId, exceptionId, db);
    const existing = await repo.findInspection(taskId, db);
    const normalized = sortedItems(items);
    if (existing) {
      const sameItems = JSON.stringify(sortedItems(existing.items)) === JSON.stringify(normalized);
      if (existing.exceptionId === exceptionId && existing.note === note && sameItems) return existing;
      throw new ApiError(409, "A different inspection is already recorded for this delivery", [], "CONFLICT");
    }
    if (exception.resolvedAt || task.openExceptionId !== exceptionId || task.status !== "out_for_delivery") {
      throw new ApiError(409, "An open exception and no uncollected pickup stops are required", [], "NOT_READY");
    }
    const pickedItems = await repo.listPickedItems(taskId, db);
    if (!pickedItems.length) throw new ApiError(409, "The task has no picked-up items to return", [], "NOT_READY");
    const counts = inspectItems(pickedItems, normalized);
    const inspection = await repo.saveInspection(taskId, exceptionId, actorId, note, normalized, db);
    await settleReturnedStock(taskId, inspection.id, actorId, pickedItems, counts, db);
    await repo.markReturned(taskId, actorId, note, db);
    await exceptions.resolve(exceptionId, actorId, "returned", note, db);
    await audit.record(db, {
      actorId, action: "delivery.return_confirmed", entityType: "delivery_task", entityId: taskId, after: inspection,
    });
    return inspection;
  });
}

async function recordCod(taskId, exceptionId, actorId, input) {
  return withTransaction(async (db) => {
    const { task, exception } = await lockTaskAndException(taskId, exceptionId, db);
    const existing = await repo.findCashObservation(taskId, db);
    if (existing) {
      if (existing.exceptionId === exceptionId && existing.amountPaise === input.amountPaise && existing.note === input.note) {
        return existing;
      }
      throw new ApiError(409, "A different cash observation is already recorded for this delivery", [], "CONFLICT");
    }
    if (task.paymentMethod !== "cod" || (exception.resolvedAt && exception.resolution !== "returned") ||
        (task.status !== "out_for_delivery" && task.status !== "failed")) {
      throw new ApiError(409, "An open delivery exception or confirmed return is required for this COD record", [], "NOT_READY");
    }
    const cash = await repo.saveCashObservation(taskId, exceptionId, actorId, input, db);
    await audit.record(db, {
      actorId, action: "delivery.cod_observed", entityType: "delivery_task", entityId: taskId, after: cash,
    });
    return cash;
  });
}

module.exports = { getReturn, confirmReturn, recordCod };
