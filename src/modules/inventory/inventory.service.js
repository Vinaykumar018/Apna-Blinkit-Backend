const ApiError = require("../../utils/ApiError");
const repo = require("./inventory.repository");

/**
 * Change the stock of one store + pack size and record the movement, inside
 * the caller's transaction `db`. The balance row is locked first, so two
 * changes to the same item run one after the other and can never take stock
 * below zero or below what is held for orders (docs 03_DATABASE_DESIGN §4).
 * The table constraints enforce the same rule as a last line of defence.
 *
 * Give either `onHandChange` (and/or `reservedChange`) or, for a physical
 * count, `countedOnHand`. Returns the new movement's id.
 */
async function recordMovement(
  db,
  { storeId, variantId, type, onHandChange = 0, reservedChange = 0, countedOnHand, reason, referenceType, referenceId, referenceText, actorId }
) {
  const balance = await repo.lockBalance(db, storeId, variantId);
  const onHandDelta = countedOnHand === undefined ? onHandChange : countedOnHand - balance.onHand;
  const onHand = balance.onHand + onHandDelta;
  const reserved = balance.reserved + reservedChange;

  if (onHand < 0 || reserved < 0 || reserved > onHand) {
    const message =
      countedOnHand !== undefined
        ? `${balance.reserved} are held for orders, so the count cannot be lower than that`
        : `Not enough stock: ${balance.onHand} in stock, ${balance.reserved} held for orders`;
    throw new ApiError(
      409,
      message,
      [{ field: "quantity", message, onHand: balance.onHand, reserved: balance.reserved }],
      "INSUFFICIENT_STOCK"
    );
  }

  await repo.setBalance(db, storeId, variantId, { onHand, reserved });
  return repo.insertMovement(db, {
    storeId,
    variantId,
    type,
    onHandChange: onHandDelta,
    reservedChange,
    onHandAfter: onHand,
    reservedAfter: reserved,
    reason,
    referenceType,
    referenceId,
    referenceText,
    actorId,
  });
}

module.exports = { recordMovement };
