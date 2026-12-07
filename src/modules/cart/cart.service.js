// Turns raw cart lines into the cart customers see and the checkout quote:
// grouped by shop, with every problem that would stop an order named.
const env = require("../../config/env");

const PROBLEMS = {
  unavailable: "This item is no longer available.",
  not_enough_stock: "Not enough stock for this quantity.",
  store_closed: "This shop is not taking orders right now.",
  not_delivering_here: "This shop does not deliver to the chosen address.",
};

function lineProblem(line) {
  if (!line.onShelf || !line.storeVisible) return "unavailable";
  if (line.stockMode === "tracked" && line.availableQuantity < line.quantity) return "not_enough_stock";
  return null;
}

/** Group lines by store, with subtotals and problems. */
function groupByStore(lines) {
  const stores = new Map();
  for (const line of lines) {
    if (!stores.has(line.storeId)) {
      stores.set(line.storeId, {
        storeId: line.storeId,
        storeName: line.storeName,
        canOrderNow: line.canOrderNow,
        servesZone: line.servesZone,
        problems: [],
        items: [],
        subtotalPaise: 0,
      });
    }
    const store = stores.get(line.storeId);
    const problem = lineProblem(line);
    const lineTotalPaise = line.pricePaise * line.quantity;
    store.items.push({
      listingId: line.listingId,
      productId: line.productId,
      productName: line.productName,
      brand: line.brand,
      variantName: line.variantName,
      imageUrl: line.imageUrl,
      pricePaise: line.pricePaise,
      mrpPaise: line.mrpPaise,
      quantity: line.quantity,
      lineTotalPaise,
      availableQuantity: line.availableQuantity,
      problem,
      problemMessage: problem ? PROBLEMS[problem] : null,
    });
    store.subtotalPaise += lineTotalPaise;
  }
  for (const store of stores.values()) {
    if (!store.canOrderNow) store.problems.push({ code: "store_closed", message: PROBLEMS.store_closed });
    if (store.servesZone === false) {
      store.problems.push({ code: "not_delivering_here", message: PROBLEMS.not_delivering_here });
    }
  }
  return [...stores.values()];
}

function summary(lines) {
  const stores = groupByStore(lines);
  return {
    stores,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    itemsTotalPaise: stores.reduce((n, s) => n + s.subtotalPaise, 0),
  };
}

/**
 * The checkout quote: totals from server-side rules, and every reason the order
 * cannot be placed yet (`blockers`). Pending business values (fee, payment)
 * block ordering instead of being guessed.
 */
function quote(lines) {
  const cart = summary(lines);
  const { deliveryFeePaise, minOrderPaise, maxShopsPerCheckout } = env.orders;
  const paymentMethods = env.orders.paymentMethods.filter((method) => method === "cod");
  const blockers = [];
  const block = (code, message) => blockers.push({ code, message });

  if (lines.length === 0) block("CART_EMPTY", "Your cart is empty.");
  if (cart.stores.some((s) => s.items.some((i) => i.problem) || s.problems.length > 0)) {
    block("CART_HAS_PROBLEMS", "Some items cannot be ordered. Remove or change them first.");
  }
  if (cart.stores.length > maxShopsPerCheckout) {
    block("TOO_MANY_SHOPS", `One order can include at most ${maxShopsPerCheckout} shops.`);
  }
  if (minOrderPaise !== null && cart.itemsTotalPaise < minOrderPaise) {
    block("BELOW_MINIMUM", `The minimum order is ₹${(minOrderPaise / 100).toFixed(2)}.`);
  }
  if (deliveryFeePaise === null) block("DELIVERY_FEE_NOT_SET", "Ordering is not open yet: the delivery fee is not set.");
  if (paymentMethods.length === 0) block("PAYMENT_NOT_SET", "Ordering is not open yet: no payment method is enabled.");

  return {
    ...cart,
    deliveryFeePaise,
    totalPaise: deliveryFeePaise === null ? null : cart.itemsTotalPaise + deliveryFeePaise,
    minOrderPaise,
    paymentMethods,
    canPlace: blockers.length === 0,
    blockers,
  };
}

module.exports = { summary, quote };
