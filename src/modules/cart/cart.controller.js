const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const env = require("../../config/env");
const repo = require("./cart.repository");
const service = require("./cart.service");

async function current(customerId) {
  return service.summary(await repo.lines(customerId));
}

/** GET /customer/cart — grouped by shop, with any problems marked. */
async function get(req, res) {
  return sendSuccess(res, { message: "Cart fetched", data: await current(req.user.id) });
}

/** PUT /customer/cart/items/:listingId {quantity} — set a line; 0 removes it. */
async function setItem(req, res) {
  const { listingId } = req.params;
  const { quantity } = req.body;
  const { maxQuantityPerItem, maxShopsPerCheckout } = env.orders;
  if (quantity > maxQuantityPerItem) {
    throw new ApiError(400, `At most ${maxQuantityPerItem} of one item`, [
      { field: "quantity", message: `At most ${maxQuantityPerItem} of one item` },
    ], "VALIDATION_ERROR");
  }

  await withTransaction(async (db) => {
    const cartId = await repo.lockCart(req.user.id, db);
    if (quantity === 0) {
      await repo.removeItem(cartId, listingId, db);
      return;
    }
    const listing = await repo.findListing(listingId, db);
    if (!listing) throw new ApiError(404, "Item not found");
    if (!listing.canAdd) throw new ApiError(409, "This item is not available right now", [], "NOT_AVAILABLE");
    if (listing.stockMode === "tracked" && listing.availableQuantity < quantity) {
      const message = `Only ${listing.availableQuantity} left`;
      throw new ApiError(
        409,
        message,
        [{ field: "quantity", message, available: listing.availableQuantity }],
        "INSUFFICIENT_STOCK"
      );
    }
    const others = await repo.otherStoreIds(cartId, listing.storeId, db);
    if (others.length >= maxShopsPerCheckout) {
      throw new ApiError(
        409,
        `Your cart already has items from ${others.length} shops, the most one order can include`,
        [],
        "TOO_MANY_SHOPS"
      );
    }
    await repo.setQuantity(cartId, listingId, quantity, db);
  });
  return sendSuccess(res, { message: "Cart updated", data: await current(req.user.id) });
}

async function removeItem(req, res) {
  await withTransaction(async (db) => {
    const cartId = await repo.lockCart(req.user.id, db);
    await repo.removeItem(cartId, req.params.listingId, db);
  });
  return sendSuccess(res, { message: "Item removed", data: await current(req.user.id) });
}

async function clear(req, res) {
  await withTransaction(async (db) => repo.clear(await repo.lockCart(req.user.id, db), db));
  return sendSuccess(res, { message: "Cart cleared", data: await current(req.user.id) });
}

module.exports = { get, setItem, removeItem, clear };
