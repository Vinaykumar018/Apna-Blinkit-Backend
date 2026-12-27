module.exports = function buildFolders({ folder, request, uuid, failure, conflict, missing, invalid, otpDisabled, paged }) {
  const at = "2026-12-15T06:00:00.000Z";
  const [areaId, zoneId, storeId, productId, variantId, listingId, addressId, checkoutId, orderId,
    taskId, stopId, vendorId, riderId, customerId, categoryId, sessionId] =
    Array.from({ length: 16 }, (_, index) => uuid(index + 1));
  const zone = { id: zoneId, name: "Demo Ward", zoneType: "town", deliveryMode: "on_demand", pincode: null };
  const category = { id: categoryId, name: "Staples", parentId: null, imageUrl: null };
  const store = { id: storeId, name: "Demo General Store", isAcceptingOrders: true };
  const pack = { listingId, variantId, name: "1 kg", pricePaise: 4500, mrpPaise: 5000 };
  const product = { id: productId, name: "Wheat Atta", brand: null, categoryId, categoryName: category.name,
    imageUrl: null, imageUrls: [], packs: [pack] };
  const address = { id: addressId, label: "Home", recipientName: "Demo Customer", phone: "+919000000001",
    addressLine: "12 Demo Street", landmark: null, latitude: null, longitude: null, zoneId, zoneName: zone.name,
    serviceAreaId: areaId, serviceAreaName: "Bilhaur", deliveryMode: "on_demand", isServiceable: true, isDefault: true };
  const cart = { stores: [{ storeId, storeName: store.name, canOrderNow: true, servesZone: true, problems: [],
    subtotalPaise: 4500, items: [{ listingId, productId, productName: product.name, brand: null, variantName: pack.name,
      imageUrl: null, pricePaise: 4500, mrpPaise: 5000, quantity: 1, lineTotalPaise: 4500,
      availableQuantity: 8, problem: null, problemMessage: null }] }], itemCount: 1, itemsTotalPaise: 4500 };
  const emptyCart = { stores: [], itemCount: 0, itemsTotalPaise: 0 };
  const quote = { addressId, ...cart, deliveryFeePaise: 3000, totalPaise: 7500, minOrderPaise: null,
    paymentMethods: ["cod"], canPlace: true, blockers: [] };
  const order = { id: orderId, checkoutId, storeId, storeName: store.name, orderNumber: "ORD-1001",
    status: "pending_confirmation", itemsTotalPaise: 4500, itemCount: 1, paymentMethod: "cod", paymentStatus: "pending", createdAt: at };
  const items = [{ id: uuid(17), listingId, variantId, productName: product.name, variantName: pack.name,
    sku: "ATTA-1KG", unitPricePaise: 4500, mrpPaise: 5000, quantity: 1, pickedQuantity: 0,
    packedQuantity: 0, lineTotalPaise: 4500, stockHeld: true }];
  const history = [{ fromStatus: null, toStatus: order.status, reason: "Order placed", actorId: customerId,
    actorName: "Demo Customer", createdAt: at }];
  const checkout = { id: checkoutId, checkoutNumber: "CHK-1001", customerId, recipientName: address.recipientName,
    recipientPhone: address.phone, addressLine: address.addressLine, zoneId, zoneName: zone.name, itemsTotalPaise: 4500,
    deliveryFeePaise: 3000, totalPaise: 7500, paymentMethod: "cod", paymentStatus: "pending", createdAt: at };
  const currentTotals = { currentItemsTotalPaise: 4500, currentDeliveryFeePaise: 3000, currentTotalPaise: 7500 };
  Object.assign(checkout, currentTotals);
  const detail = { ...checkout, orders: [{ ...order, items }],
    delivery: { status: "unassigned", riderName: null, deliveredAt: null, otp: "123456" } };
  const cancelledOrder = { id: uuid(21), storeId: uuid(22), storeName: "Demo Dairy", status: "cancelled",
    itemsTotalPaise: 2000 };
  const stop = { id: stopId, orderId, storeId, storeName: store.name, pickupAddress: "7 Demo Market",
    latitude: null, longitude: null, stopOrder: 1, status: "pending", pickedUpAt: null, pickupVerifiedAt: null };
  const task = { id: taskId, checkoutId, checkoutNumber: checkout.checkoutNumber, status: "assigned",
    riderId, riderName: "Demo Rider", recipientName: address.recipientName, addressLine: address.addressLine,
    serviceAreaId: areaId, canDispatch: true, proofMethod: null, paymentMethod: "cod", paymentStatus: "pending",
    ...currentTotals, stops: [stop] };
  const cancelledStop = { ...stop, id: uuid(23), orderId: cancelledOrder.id, storeId: cancelledOrder.storeId,
    storeName: cancelledOrder.storeName, stopOrder: 2, status: "cancelled" };
  const pickedUp = { ...task, status: "out_for_delivery",
    stops: [{ ...stop, status: "picked_up", pickedUpAt: at, pickupVerifiedAt: at }] };
  const listing = { id: listingId, storeId, productId, variantId, productName: product.name, variantName: pack.name,
    pricePaise: 4500, mrpPaise: 5000, stockMode: "tracked", isAvailable: true, isActive: true, onHand: 8,
    reserved: 0, availableQuantity: 8, lowStockThreshold: 2, isLowStock: false, isSellable: true };
  const movement = { id: uuid(18), type: "purchase_receipt", onHandChange: 2, reservedChange: 0,
    onHandAfter: 8, reservedAfter: 0, reason: "Demo restock", referenceText: null };
  const rider = {
    id: riderId, serviceAreaId: areaId, vehicleType: "bicycle", status: "active", isOnline: false,
    activeDeliveryTasks: 0, maxActiveDeliveryTasks: 1,
  };
  const vendor = { id: vendorId, businessName: store.name, ownerName: "Demo Vendor", status: "active" };
  const tokens = { tokenType: "Bearer", accessToken: "example-access-token", expiresIn: 900, refreshToken: "example-refresh-token" };
  const users = {
    customer: { id: customerId, name: "Demo Customer", email: "demo.customer@example.test", phone: address.phone, role: "customer" },
    vendor: { id: uuid(19), name: "Demo Vendor", email: "demo.general@vendors.example.test", phone: "+919000000002", role: "vendor" },
    rider: { id: riderId, name: "Demo Rider", email: "demo.rider@example.test", phone: "+919000000003", role: "delivery_partner" },
    admin: { id: uuid(20), name: "Demo Admin", email: "admin@example.test", phone: "+919000000004", role: "super_admin" },
  };
  for (const user of Object.values(users)) Object.assign(user, {
    isActive: true, phoneVerified: false, lastLoginAt: at, createdAt: at,
  });

  function call(name, signature, message, data, options = {}) {
    return request(name, signature, { message, data, ...options });
  }
  function as(role) {
    return (name, signature, message, data, options) => call(name, signature, message, data, { role, ...options });
  }
  const customer = as("customer");
  const seller = as("vendor");
  const courier = as("rider");
  const admin = as("admin");
  const shared = as("selected");
  const ids = (name) => ({ id: name });
  const page = { meta: paged };
  const tokenCapture = (app) => ({
    [app + "AccessToken"]: "payload.data.accessToken",
    [app + "RefreshToken"]: "payload.data.refreshToken",
  });
  const credentialsError = failure(401, "INVALID_CREDENTIALS", "Invalid credentials");
  const approvalError = failure(403, "ACCOUNT_PENDING",
    "Your registration is waiting for approval. We will let you know once it is approved.");
  const wrongApp = failure(403, "WRONG_APP", "This account cannot sign in to this app.");
  const badTransition = conflict("This delivery task is not ready for pickup");
  const taskMissing = missing("Delivery task not found");
  const orderMissing = missing("Order not found");
  const exceptionOpen = conflict("An admin must review the open delivery exception", "DELIVERY_EXCEPTION_OPEN");
  const deliveryException = {
    id: uuid(24), taskId, clientReportId: uuid(25), reportedBy: riderId, taskStatusAtReport: "out_for_delivery",
    reason: "customer_unreachable", notes: "Called twice at the destination", reportedAt: at,
    resolution: null, resolutionNote: null, resolvedBy: null, resolvedAt: null,
  };
  const resumeNote = "Customer reached and available";
  const resolvedException = {
    ...deliveryException, resolution: "resume", resolutionNote: resumeNote, resolvedBy: users.admin.id,
    resolvedAt: "2026-12-15T06:10:00.000Z",
  };
  const inspectedItem = { orderItemId: items[0].id, sellableQuantity: 1, damagedQuantity: 0, missingQuantity: 0 };
  const returnInspection = {
    id: uuid(26), taskId, exceptionId: deliveryException.id, inspectedBy: users.admin.id,
    note: "Inspected the returned parcel", inspectedAt: "2026-12-15T06:10:00.000Z", items: [inspectedItem],
  };
  const cashObservation = {
    taskId, exceptionId: deliveryException.id, amountPaise: 0, note: "Rider confirmed no cash was collected",
    recordedBy: users.admin.id, recordedAt: "2026-12-15T06:12:00.000Z",
  };
  const deliveryLock = failure(429, "TOO_MANY_ATTEMPTS", "Too many wrong codes. Try again in 15 minutes or call support.",
    [{ field: "otp", message: "Too many wrong codes. Try again in 15 minutes or call support." }]);

  function authentication(app) {
    const user = users[app];
    const pending = app !== "customer";
    const phone = { customer: "+919000001101", vendor: "+919000001102", rider: "+919000001103" }[app];
    const registration = {
      customer: ["Welcome! Your account is ready.", { user, ...tokens }, {}],
      vendor: ["Registration received. You can sign in once our team approves your shop.",
        { user: { ...user, isActive: false, lastLoginAt: null }, vendor: { ...vendor, status: "pending" } },
        { businessName: "Demo Partner Shop" }],
      rider: ["Registration received. You can sign in once our team approves you.",
        { user: { ...user, isActive: false, lastLoginAt: null }, deliveryPartner: { ...rider, status: "pending" } },
        { serviceAreaId: "{{serviceAreaId}}", vehicleType: "bicycle" }],
    }[app];
    const profile = { ...user, ...(app === "vendor" && { vendor }), ...(app === "rider" && { deliveryPartner: rider }) };
    return folder("Account", [
      call("Sign in with password", "POST /auth/login", "Signed in", { user, ...tokens }, {
        body: { email: `{{${app}Email}}`, password: "{{demoPassword}}", app },
        capture: { ...tokenCapture(app), ...(app === "rider" && { riderId: "payload.data.user.id" }) },
        errors: [credentialsError, wrongApp, ...(pending ? [approvalError] : [])],
      }),
      call("Renew session", "POST /auth/refresh", "Session renewed", tokens, {
        body: { refreshToken: `{{${app}RefreshToken}}` }, capture: tokenCapture(app),
        notes: "Send once at a time. The old refresh token is consumed when the request succeeds.",
        errors: [failure(401, "INVALID_REFRESH_TOKEN", "Please sign in again")],
      }),
      as(app)("Get my profile", "GET /auth/me", "Profile fetched", profile),
      call("Register an account", `POST /auth/register/${app}`, registration[0], registration[1], {
        status: 201, body: { name: user.name, phone, password: "{{demoPassword}}", ...registration[2] },
        capture: pending ? {} : tokenCapture(app), notes: "Use a fresh phone number for each registration.",
        errors: [failure(409, "CONFLICT", "This phone number is already registered",
          [{ field: "phone", message: "This phone number is already registered" }])],
      }),
      call("Sign in with a phone code", "POST /auth/otp/login", "Signed in", { user, ...tokens }, {
        body: { phone: `{{${app}Phone}}`, code: "{{authCode}}", app }, errors: [otpDisabled],
        capture: tokenCapture(app),
      }),
    ]);
  }

  const browsing = folder("Service areas and catalogue", [
    call("List towns and zones", "GET /service-areas", "Service areas fetched",
      [{ id: areaId, name: "Bilhaur", slug: "bilhaur", state: "Uttar Pradesh", zones: [zone] }]),
    call("List shops in a zone", "GET /stores", "Stores fetched", [{ ...store, canOrderNow: true, itemCount: 4 }], {
      query: { zoneId: "{{zoneId}}" }, errors: [invalid("zoneId", "Pass zoneId or serviceAreaId")],
      notes: "Copy a zone ID from List towns and zones. You may instead enable serviceAreaId and disable zoneId.",
    }),
    call("Get shop details", "GET /stores/{id}", "Store fetched", { ...store, hours: [], categories: [category] },
      { ids: ids("catalogueStoreId"), errors: [missing("Store not found")] }),
    call("Browse a shop’s products", "GET /stores/{id}/products", "Products fetched", [product], {
      ids: ids("catalogueStoreId"), meta: { ...paged, canOrderNow: true }, errors: [missing("Store not found")],
      notes: "Copy a pack’s listingId for the cart. A variantId identifies the pack in the central catalogue.",
    }),
    call("Search shops in a zone", "GET /search", "Search results", [{ productId, productName: product.name,
      brand: null, categoryName: category.name, imageUrl: null, imageUrls: [], storeId, storeName: store.name,
      canOrderNow: true, packs: [pack], fromPricePaise: 4500 }], {
      ...page, query: { q: "atta", zoneId: "{{zoneId}}" }, errors: [invalid("zoneId", "zoneId does not match a delivery zone")],
    }),
    call("List active categories", "GET /categories", "Categories fetched", [category]),
  ]);
  const addresses = folder("Addresses", [
    customer("List my addresses", "GET /customer/addresses", "Addresses fetched", [address], {
      capture: { addressId: "(payload.data.find((address) => address.isDefault) || payload.data[0])?.id",
        zoneId: "(payload.data.find((address) => address.isDefault) || payload.data[0])?.zoneId" },
    }),
    customer("Add an address", "POST /customer/addresses", "Address saved", address, {
      body: { label: "Home", addressLine: address.addressLine, zoneId: "{{zoneId}}", isDefault: true },
      status: 201, capture: { addressId: "payload.data.id" },
      errors: [conflict("We do not deliver to this area yet", "NOT_SERVICEABLE")],
    }),
    ...[
      ["Get saved address", "GET /customer/addresses/{id}", "Address fetched", address],
      ["Edit saved address", "PATCH /customer/addresses/{id}", "Address updated", { ...address, label: "Work" }, { label: "Work" }],
      ["Make address the default", "POST /customer/addresses/{id}/default", "Default address changed", address],
      ["Delete saved address", "DELETE /customer/addresses/{id}", "Address deleted", null],
    ].map(([name, signature, message, data, body]) => customer(name, signature, message, data,
      { ids: ids("addressId"), body, errors: [missing("Address not found")] })),
  ]);
  const cartAndCheckout = folder("Cart and checkout", [
    customer("Get current cart", "GET /customer/cart", "Cart fetched", cart),
    customer("Set item quantity", "PUT /customer/cart/items/{listingId}", "Cart updated", cart, {
      ids: { listingId: "cartListingId" }, body: { quantity: 1 },
      errors: [failure(409, "INSUFFICIENT_STOCK", "Only 0 left",
        [{ field: "quantity", message: "Only 0 left", available: 0 }])],
    }),
    customer("Remove cart item", "DELETE /customer/cart/items/{listingId}", "Item removed", emptyCart,
      { ids: { listingId: "cartListingId" } }),
    customer("Empty cart", "DELETE /customer/cart", "Cart cleared", emptyCart),
    customer("Quote checkout", "POST /customer/checkout/quote", "Checkout quote", quote, {
      body: { addressId: "{{addressId}}" }, capture: { expectedTotalPaise: "payload.data.canPlace ? payload.data.totalPaise : null" },
      clear: ["expectedTotalPaise"],
      also: [{ status: 200, message: "Checkout quote", data: { ...quote, ...emptyCart, totalPaise: 3000,
        canPlace: false, blockers: [{ code: "CART_EMPTY", message: "Your cart is empty." }] } }],
      notes: "Inspect data.canPlace and data.blockers. Enter a new checkoutKey before placing a new checkout.",
      errors: [missing("Address not found")],
    }),
    customer("Place COD checkout", "POST /customer/checkout", "Order placed", detail, {
      status: 201, body: { addressId: "{{addressId}}", paymentMethod: "cod", expectedTotalPaise: "{{expectedTotalPaise}}",
        idempotencyKey: "{{checkoutKey}}" },
      capture: { checkoutId: "payload.data.id", orderId: "payload.data.orders[0]?.id" },
      also: [{ status: 200, message: "Order already placed", data: detail }],
      errors: [failure(409, "PRICE_CHANGED", "Prices or items changed. Check the new total and place the order again.",
        [{ field: "expectedTotalPaise", message: "Prices or items changed. Check the new total and place the order again.", totalPaise: 7600 }])],
      notes: "Use a unique checkoutKey of 8–100 characters per checkout. Keep the same key and body when retrying.",
    }),
  ]);
  const customerOrders = folder("Orders", [
    customer("List my checkouts", "GET /customer/orders", "Your orders", [{ ...checkout,
      orders: [{ id: orderId, status: order.status, orderNumber: order.orderNumber, storeName: store.name,
        itemsTotalPaise: order.itemsTotalPaise }] }], page),
    customer("Get checkout and delivery code", "GET /customer/orders/{id}", "Order fetched", detail, {
      ids: ids("checkoutId"), errors: [orderMissing],
      also: [{ status: 200, name: "Checkout after one shop cancels", message: "Order fetched", data: { ...detail, itemsTotalPaise: 6500, totalPaise: 9500,
        orders: [...detail.orders, cancelledOrder] } }],
      notes: "The customer sees the code to read to the rider at delivery. Use this checkout ID, which differs from the vendor’s store-order ID.",
    }),
  ]);

  const vendorStores = folder("Stores and stock", [
    seller("List my stores", "GET /vendor/stores", "Your stores fetched", [store]),
    seller("Pause or resume orders", "PATCH /vendor/stores/{id}/accepting", "Store has paused orders",
      { ...store, isAcceptingOrders: false }, { ids: ids("vendorStoreId"), body: { isAcceptingOrders: false },
        also: [{ status: 200, message: "Store is taking orders", data: store }], errors: [missing("Store not found")] }),
    seller("List my listings", "GET /vendor/listings", "Your listings fetched", [listing], page),
    seller("Add a store listing", "POST /vendor/stores/{id}/listings", "Listing added", listing, {
      status: 201, ids: ids("vendorStoreId"), body: { variantId: "{{variantId}}", pricePaise: 4500, mrpPaise: 5000 },
      capture: { vendorListingId: "payload.data.id" }, errors: [missing("Store not found")],
    }),
    seller("Edit listing price or availability", "PATCH /vendor/listings/{id}", "Listing updated",
      { ...listing, pricePaise: 4600 }, { ids: ids("vendorListingId"), body: { pricePaise: 4600 },
        errors: [missing("Listing not found")] }),
    seller("List stock movements", "GET /vendor/listings/{id}/stock-movements", "Stock movements fetched", [movement],
      { ids: ids("vendorListingId"), ...page, errors: [missing("Listing not found")] }),
    seller("Record a stock adjustment", "POST /vendor/listings/{id}/stock-movements", "Stock updated",
      { movement, listing }, { ids: ids("vendorListingId"), status: 201,
        body: { type: "purchase_receipt", quantity: 2, reason: "Demo restock" },
        errors: [failure(409, "NOT_READY", "This listing is marked available by hand, so its stock is not counted",
          [{ field: "stockMode", message: "This listing is marked available by hand, so its stock is not counted" }])] }),
  ]);
  const vendorOrders = folder("Fulfilment", [
    seller("List my store orders", "GET /vendor/orders", "Your orders fetched", [order], page),
    seller("Get store order and history", "GET /vendor/orders/{id}", "Order fetched", { ...order, items, history, checkout },
      { ids: ids("orderId"), errors: [orderMissing],
        capture: { itemId: "payload.data.items[0]?.id", packingQuantity: "payload.data.items[0]?.quantity" } }),
    ...[
      ["Accept store order", "accept", "Order accepted", "confirmed", "confirmed"],
      ["Start preparing", "prepare", "Order preparation started", "preparing", "preparing"],
    ].map(([name, action, message, state, stateLabel]) =>
      seller(name, `POST /vendor/orders/{id}/${action}`, message, { ...order, status: state }, {
        ids: ids("orderId"), errors: [orderMissing, conflict(`An order that is ${stateLabel} cannot be ${action}ed`),
          ...(action === "accept" ? [conflict("The vendor acceptance window has expired", "ORDER_EXPIRED")] : [])],
      })),
    seller("Save picked and packed quantities", "PUT /vendor/orders/{id}/items/{itemId}/packing", "Packing quantities saved",
      { ...items[0], pickedQuantity: 1, packedQuantity: 1 }, {
        ids: { id: "orderId", itemId: "itemId" }, body: { pickedQuantity: "{{packingQuantity}}", packedQuantity: "{{packingQuantity}}" },
        notes: "Start preparing first. For every item, set itemId to the order item ID, then send both counts. Send lower counts for progress updates. The defaults mark the selected line fully packed.",
        errors: [orderMissing, missing("Order item not found"), invalid("packedQuantity", "Packed quantity cannot exceed picked quantity")],
      }),
    seller("Mark ready for pickup", "POST /vendor/orders/{id}/ready", "Order ready for pickup",
      { ...order, status: "ready_for_pickup" }, {
        ids: ids("orderId"), errors: [orderMissing, failure(409, "NOT_READY", "Pack every item before marking the order ready",
          [{ field: items[0].id, message: "Pack 1 of Wheat Atta (1 kg)" }])],
      }),
    seller("Get pickup handover code", "GET /vendor/orders/{id}/pickup-code", "Pickup code fetched",
      { stopId, pickupCode: "492731" }, {
        ids: ids("orderId"), capture: { stopId: "payload.data.stopId", pickupCode: "payload.data.pickupCode" },
        notes: "Run after the assigned rider accepts and arrives at this shop. The code is for this stop only.",
        errors: [orderMissing, conflict("The rider must accept the task and the pickup must be pending", "NOT_READY")],
      }),
    seller("Reject pending store order", "POST /vendor/orders/{id}/reject", "Order rejected",
      { ...order, status: "cancelled" }, {
        ids: ids("orderId"), body: { reason: "Demo item unavailable" },
        errors: [orderMissing, conflict("An order that is confirmed cannot be cancelled")],
      }),
  ]);
  const deliveries = folder("Assignments and delivery", [
    courier("Go online or offline", "PATCH /delivery/availability", "You are online", { id: riderId, isOnline: true }, {
      body: { isOnline: true }, also: [{ status: 200, message: "You are offline", data: { id: riderId, isOnline: false } }],
      errors: [conflict("Your rider profile is not active")],
    }),
    courier("List my assigned deliveries", "GET /delivery/assigned", "Assigned deliveries fetched", [task], page),
    courier("Accept assignment", "POST /delivery/tasks/{id}/accept", "Delivery task accepted", { ...task, status: "accepted" },
      { ids: ids("taskId"), errors: [taskMissing, conflict("This delivery task is not waiting for your acceptance")] }),
    courier("Reject assignment", "POST /delivery/tasks/{id}/reject", "Delivery task rejected",
      { ...task, status: "unassigned", riderId: null, riderName: null },
      { ids: ids("taskId"), body: { reason: "Demo rider unavailable" },
        errors: [taskMissing, conflict("Only a newly assigned delivery task can be rejected")] }),
    courier("Confirm one pickup stop", "POST /delivery/tasks/{id}/stops/{stopId}/pickup", "Pickup confirmed", pickedUp,
      { ids: { id: "taskId", stopId: "stopId" }, body: { pickupCode: "{{pickupCode}}" }, clear: ["pickupCode"],
        errors: [taskMissing, badTransition, exceptionOpen, conflict("This pickup stop was cancelled"),
          failure(400, "INVALID_PICKUP_CODE", "The pickup code is not correct"),
          failure(429, "TOO_MANY_ATTEMPTS", "Too many wrong pickup codes. Try again when the pickup unlocks.")],
        notes: "Use the code provided by the vendor for each pending stop. Skip cancelled stops. The example shows the last pickup, when the task moves to out_for_delivery." }),
    courier("Complete delivery with customer code", "POST /delivery/tasks/{id}/deliver", "Delivered",
      { ...pickedUp, status: "delivered", proofMethod: "otp", completedAt: at }, {
        ids: ids("taskId"), body: { otp: "{{deliveryOtp}}" },
        errors: [taskMissing, exceptionOpen, conflict("Collect every shop's order before completing the delivery"),
          failure(400, "INVALID_OTP", "The delivery code is not correct", [{ field: "otp", message: "The delivery code is not correct" }]),
          deliveryLock],
      }),
    courier("Report delivery exception", "POST /delivery/tasks/{id}/exceptions", "Delivery exception reported", deliveryException, {
      ids: ids("taskId"), status: 201,
      body: { clientReportId: "{{exceptionReportId}}", reason: "customer_unreachable", notes: "Called twice at the destination" },
      capture: { exceptionId: "payload.data.id" },
      also: [{ status: 200, message: "Delivery exception already reported", data: deliveryException }],
      notes: "Set exceptionReportId to a fresh UUID for a new report. Reuse the UUID and body only when retrying the same report.",
      errors: [taskMissing, exceptionOpen, conflict("This report ID already belongs to a different report")],
    }),
  ]);
  const auth = folder("Shared authentication", [
    call("Request sign-in or reset code", "POST /auth/otp/request", "If this number has an account, a code has been sent to it.", null,
      { body: { phone: "{{authPhone}}", purpose: "login" }, errors: [otpDisabled] }),
    call("Reset password", "POST /auth/password/reset", "Password changed. Please sign in with your new password.", null,
      { body: { phone: "{{authPhone}}", code: "{{authCode}}", newPassword: "{{newPassword}}" }, errors: [otpDisabled] }),
    shared("Edit my profile", "PATCH /auth/me", "Profile updated", { ...users.customer, name: "Updated Demo Name" },
      { body: { name: "Updated Demo Name" } }),
    shared("Change password", "POST /auth/password/change", "Password changed. Other devices have been signed out.", null,
      { body: { currentPassword: "{{demoPassword}}", newPassword: "{{newPassword}}" } }),
    shared("Request phone verification", "POST /auth/phone/verify/request", "A code has been sent to your phone.", null, { errors: [otpDisabled] }),
    shared("Verify phone with code", "POST /auth/phone/verify", "Phone number verified", { ...users.customer, phoneVerified: true },
      { body: { code: "{{authCode}}" }, errors: [otpDisabled] }),
    shared("List active sessions", "GET /auth/sessions", "Signed-in devices fetched", [{
      id: sessionId, app: "customer", userAgent: "Postman", ipAddress: null, createdAt: at, lastUsedAt: at,
      expiresAt: "2027-01-14T06:00:00.000Z", isCurrent: true,
    }]),
    shared("Revoke a session", "DELETE /auth/sessions/{id}", "Device signed out", null,
      { ids: ids("sessionId"), errors: [missing("Session not found")] }),
    shared("Sign out this session", "POST /auth/logout", "Signed out", null),
    shared("Sign out all sessions", "POST /auth/logout-all", "Signed out on all devices", { sessionsEnded: 1 }),
  ], "Set authApp to choose a saved customer, vendor or rider session. The local console OTP provider can support account-code tests; SMS is off by default.");
  const notifications = folder("Vendor and rider notifications", [
    shared("Read my notification inbox", "GET /notifications", "Notifications fetched", [{
      id: uuid(30), kind: "vendor_order_created", entityId: orderId, createdAt: at,
    }], {
      ...page,
      notes: "Set authApp to vendor or rider. Rider events use kind rider_assignment and refer to a delivery task.",
    }),
    shared("Register this push device", "PUT /notifications/devices", "Push device registered", { id: uuid(31) }, {
      body: { token: "{{expoPushToken}}" },
      capture: { pushDeviceId: "payload.data.id" },
      notes: "Set authApp to vendor or rider. Use a token from your test mobile build.",
      errors: [invalid("token", "token is not valid")],
    }),
    shared("Disable push on this device", "DELETE /notifications/devices/{id}", "Push device removed", null, {
      ids: ids("pushDeviceId"),
      notes: "Use the same app and session that registered the device.",
    }),
  ], "Use the inbox and current work queue to catch up after downtime or missed push delivery.");
  const adminWorkflow = folder("Admin setup and dispatch", [
    call("Sign in as admin", "POST /admin/login", "Admin login successful", { user: users.admin, ...tokens }, {
      body: { email: "{{adminEmail}}", password: "{{adminPassword}}" }, capture: tokenCapture("admin"), errors: [credentialsError],
    }),
    admin("List vendors for approval", "GET /admin/vendors", "Vendors fetched", [vendor], page),
    admin("View dashboard work queues", "GET /admin/dashboard", "Admin dashboard stats fetched", {
      pendingOrders: 2, overdueOrders: 1, staleAssignments: 1, openDeliveryExceptions: 1,
      orderAcceptanceWindowMinutes: 15, assignmentRecoveryWindowMinutes: 5,
    }),
    admin("View push delivery summary", "GET /admin/notifications/summary", "Push notification summary fetched", {
      provider: "expo", queued: 2, awaitingReceipt: 1, providerAccepted: 8, failed: 0, skipped: 1,
    }),
    admin("Approve a vendor", "POST /admin/vendors/{id}/status", "Vendor is now active", vendor,
      { ids: ids("vendorId"), body: { status: "active" }, errors: [missing("Vendor not found")] }),
    admin("List riders", "GET /admin/delivery-partners", "Delivery partners fetched", [rider], page),
    admin("Approve a rider", "POST /admin/delivery-partners/{id}/status", "Delivery partner is now active", rider,
      { ids: ids("riderId"), body: { status: "active" }, errors: [missing("Delivery partner not found")] }),
    admin("Find a catalogue variant", "GET /admin/variants", "Pack sizes fetched", [{ id: variantId, productName: product.name,
      name: pack.name, baseUnit: "kg", unitQuantity: 1, isActive: true }], page),
    admin("List delivery tasks", "GET /admin/delivery-tasks", "Delivery tasks fetched", [{
      ...task, status: "unassigned", riderId: null, riderName: null,
    }], { ...page, notes: "Match the task’s checkoutId to the customer checkout before copying its ID." }),
    admin("List assignments ready for recovery", "GET /admin/delivery-tasks/recovery", "Recoverable assignments fetched", [{
      id: taskId, riderId, riderName: "Demo Rider", riderPhone: "+919000000003",
      checkoutNumber: checkout.checkoutNumber, status: "assigned", assignedAt: at, assignedMinutes: 6,
    }], {
      meta: { ...paged, timeoutMinutes: 5 }, capture: { recoverableTaskId: "payload.data[0]?.id" },
      notes: "Only tasks unaccepted for at least five minutes and with no picked-up stops appear here.",
    }),
    admin("Recover a stale assignment", "POST /admin/delivery-tasks/{id}/recover-assignment", "Delivery assignment recovered", {
      ...task, status: "unassigned", riderId: null, riderName: null,
    }, {
      ids: { id: "recoverableTaskId" }, body: { reason: "Rider did not accept within the dispatch window" },
      notes: "Recovery releases this rider and returns the task to the unassigned dispatch queue. The action is audited.",
      errors: [taskMissing, conflict("Only assignments unaccepted for at least 5 minutes and with no picked-up items can be recovered", "ASSIGNMENT_NOT_RECOVERABLE")],
    }),
    admin("Cancel an uncollected shop order", "POST /admin/orders/{id}/cancel", "Order cancelled",
      { ...order, status: "cancelled", cancelReason: "Delivery abandoned before this shop was collected" }, {
        ids: ids("adminStoreOrderId"), body: { reason: "Delivery abandoned before this shop was collected" },
        notes: "Use the uncollected stop’s orderId as adminStoreOrderId. Use the return checklist for shops already picked up.",
        errors: [orderMissing, conflict("This shop's order has already been picked up")],
      }),
    admin("Get task and pickup stops", "GET /admin/delivery-tasks/{id}", "Delivery task fetched", task,
      { ids: ids("taskId"), errors: [taskMissing] }),
    admin("List delivery exceptions", "GET /admin/delivery-tasks/exceptions", "Delivery exceptions fetched",
      [{ ...deliveryException, taskStatus: "out_for_delivery", checkoutNumber: checkout.checkoutNumber }], page),
    admin("Resume delivery after review", "POST /admin/delivery-tasks/{id}/exceptions/{exceptionId}/resume",
      "Delivery resumed", resolvedException, {
        ids: { id: "taskId", exceptionId: "exceptionId" }, body: { note: resumeNote },
        errors: [taskMissing, missing("Delivery exception not found"),
          conflict("This delivery exception can no longer be resumed")],
      }),
    admin("Get physical return checklist", "GET /admin/delivery-tasks/{id}/exceptions/{exceptionId}/return",
      "Delivery return fetched", {
        taskStatus: "out_for_delivery", exception: deliveryException,
        pickedItems: [{ orderItemId: items[0].id, orderId, variantId, productName: product.name,
          variantName: pack.name, quantity: 1, stockHeld: true, storeName: store.name }],
        inspection: null, cashObservation: null,
      }, {
        ids: { id: "taskId", exceptionId: "exceptionId" },
        capture: { returnItemId: "payload.data.pickedItems[0]?.orderItemId", returnQuantity: "payload.data.pickedItems[0]?.quantity" },
        errors: [taskMissing, missing("Delivery exception not found")],
      }),
    admin("Confirm physical return after inspection", "PUT /admin/delivery-tasks/{id}/exceptions/{exceptionId}/return",
      "Delivery return confirmed", returnInspection, {
        ids: { id: "taskId", exceptionId: "exceptionId" },
        body: { note: returnInspection.note, items: [{ orderItemId: "{{returnItemId}}",
          sellableQuantity: "{{returnQuantity}}", damagedQuantity: 0, missingQuantity: 0 }] },
        notes: "The sample covers a one-line, fully sellable return. Copy each picked order item ID from the checklist and enter actual inspected counts.",
        errors: [taskMissing, invalid("items", "Provide exactly one inspection for each picked-up order item"),
          conflict("An open exception and no uncollected pickup stops are required", "NOT_READY")],
      }),
    admin("Record COD observed separately", "PUT /admin/delivery-tasks/{id}/exceptions/{exceptionId}/cod-collected",
      "COD observation recorded", cashObservation, {
        ids: { id: "taskId", exceptionId: "exceptionId" }, body: { amountPaise: 0, note: cashObservation.note },
        errors: [taskMissing, conflict("A different cash observation is already recorded for this delivery")],
      }),
    admin("Assign or reassign an online rider", "POST /admin/delivery-tasks/{id}/assign", "Delivery task assigned", task, {
      ids: ids("taskId"), body: { riderId: "{{riderId}}", reason: "Demo dispatch" },
      also: [{ status: 200, name: "Assigned with a cancelled stop", message: "Delivery task assigned", data: { ...task, stops: [stop, cancelledStop] } }],
      capture: { stopId: "payload.data.stops.find((stop) => stop.status === 'pending')?.id" }, errors: [taskMissing,
        conflict("Every shop must mark its order ready before dispatch", "NOT_READY"),
        conflict("Choose an active rider who is online", "NOT_READY"),
        conflict("Rider has reached the active delivery limit (1)", "RIDER_CAPACITY_REACHED")],
    }),
  ], "Admin calls used to support the three-app workflows.");

  // Self-service routes for the vendor and rider apps.
  const [offerId, ticketId, staffId, reviewId, requestId, documentId, settlementId, storeCategoryId] =
    Array.from({ length: 8 }, (_, index) => uuid(index + 40));
  const upload = (kind) => ({ key: `onboarding/${kind}-example.jpg`, url: `https://storage.example.test/onboarding/${kind}-example.jpg` });
  const fileNote = "Send the file as a raw binary body with its image or PDF Content-Type. Copy the returned key into the application.";
  const onboardingNote = (app) => `Use the onboarding token returned by POST /auth/register/${app} or a rejected sign-in, saved as ${app}OnboardingAccessToken.`;
  const tokenExpired = failure(401, "UNAUTHORIZED", "Your onboarding link has expired. Please start again.");
  const bank = { holderName: "Demo Holder", bankName: "Demo Bank", accountNumberLast4: "4321", ifscCode: "SBIN0001234", verified: true };
  const bankBody = { holderName: "Demo Holder", bankName: "Demo Bank", accountNumber: "123456784321", ifscCode: "SBIN0001234" };
  const earnings = { period: "today", totalPaise: 4500, orderCount: 1, pendingPaise: 0, availablePaise: 4500 };
  const transaction = { id: uuid(48), type: "earning", amountPaise: 4500, status: "completed", reference: order.orderNumber, createdAt: at };
  const settlement = { id: settlementId, amountPaise: 4500, status: "processing", requestedAt: at, paidAt: null };
  const ticket = (category) => ({ id: ticketId, category, reference: null, status: "open", message: "Demo support question",
    replies: [], createdAt: at });
  const offer = { id: offerId, storeId, discountType: "percentage", discountValue: 10, appliesTo: "all_products", listingIds: [],
    minOrderPaise: null, startsAt: at, endsAt: "2026-12-31T18:29:59.000Z", isActive: true, status: "active" };
  const staff = { id: staffId, storeId, name: "Demo Helper", phone: "+919000000005", accessLevel: "orders_only", isEnabled: true };
  const review = { id: reviewId, orderId, rating: 5, comment: "Fast and fresh", reply: null, createdAt: at };
  const offerMissing = missing("Offer not found");
  const storeMissing = missing("Store not found");
  const ticketMissing = missing("Support request not found");

  function onboarding(app) {
    const tokenRole = `${app}Onboarding`;
    const step = as(tokenRole);
    const kinds = app === "vendor" ? "store_photo" : "profile_photo";
    const status = { status: "rejected", rejectionReason: "The document photo is blurred", canResubmit: true, submittedAt: at };
    const resubmit = app === "vendor"
      ? { name: "Demo Vendor", businessName: "Demo Partner Shop", storePhotoKeys: [upload("store_photo").key],
        aadhaarDocKey: upload("aadhaar").key, businessProofDocKey: upload("business_proof").key }
      : { name: "Demo Rider", vehicleType: "bicycle", serviceAreaId: "{{serviceAreaId}}", identityDocKey: upload("identity").key };
    return folder("Onboarding", [
      step("Check application status", `GET /auth/${app}/onboarding/status`, "Application status fetched", status,
        { notes: onboardingNote(app), errors: [tokenExpired] }),
      step("Upload an onboarding document", `POST /auth/${app}/onboarding/uploads`, "Document uploaded", upload(kinds), {
        status: 201, query: { kind: kinds }, notes: `${onboardingNote(app)} ${fileNote}`,
        errors: [tokenExpired, invalid("file", "Upload a JPG, PNG, WebP or PDF up to 5 MB")],
      }),
      step("Resubmit a rejected application", `PUT /auth/${app}/onboarding`,
        "Application resubmitted. We will review it shortly.", { ...status, status: "pending", rejectionReason: null }, {
          body: resubmit, notes: `${onboardingNote(app)} Only a resubmission token can change the application.`,
          errors: [tokenExpired, conflict("Only a rejected application can be resubmitted")],
        }),
      step("Sign in after approval", `POST /auth/${app}/onboarding/session`, "Signed in", tokens, {
        capture: tokenCapture(app), notes: `${onboardingNote(app)} Use the status token once the application is approved.`,
        errors: [tokenExpired, failure(403, "ACCOUNT_PENDING", "Your registration is still waiting for approval.")],
      }),
    ], "Registration returns a short-lived onboarding token instead of a session. These routes accept only that token.");
  }

  const vendorProfile = folder("Store profile and catalogue", [
    seller("Edit store details", "PATCH /vendor/stores/{id}", "Store updated", { ...store, description: "Daily staples" },
      { ids: ids("vendorStoreId"), body: { description: "Daily staples", isAcceptingOrders: true }, errors: [storeMissing] }),
    seller("Upload a store photo", "POST /vendor/stores/{id}/photos", "Store photo uploaded", { ...store, photoUrls: [upload("store").url] },
      { status: 201, ids: ids("vendorStoreId"), notes: fileNote, capture: { storePhotoKey: "payload.data.photoKeys?.slice(-1)[0]" },
        errors: [storeMissing] }),
    seller("Remove a store photo", "DELETE /vendor/stores/{id}/photos", "Store photo removed", { ...store, photoUrls: [] },
      { ids: ids("vendorStoreId"), query: { key: "{{storePhotoKey}}" }, errors: [storeMissing] }),
    seller("Store analytics", "GET /vendor/stores/{id}/analytics", "Store analytics fetched",
      { period: "today", orderCount: 1, revenuePaise: 4500, averageOrderPaise: 4500, cancelledCount: 0 },
      { ids: ids("vendorStoreId"), query: { period: "today" }, errors: [storeMissing] }),
    seller("List store categories", "GET /vendor/stores/{id}/categories", "Store categories fetched",
      [{ id: storeCategoryId, name: "Staples" }], { ids: ids("vendorStoreId"), errors: [storeMissing] }),
    seller("Add a store category", "POST /vendor/stores/{id}/categories", "Category added", { id: storeCategoryId, name: "Staples" }, {
      status: 201, ids: ids("vendorStoreId"), body: { name: "Staples" },
      capture: { storeCategoryId: "payload.data.id" }, errors: [storeMissing, conflict("This category is already added")],
    }),
    seller("Remove a store category", "DELETE /vendor/stores/{id}/categories/{categoryId}", "Category removed", null,
      { ids: { id: "vendorStoreId", categoryId: "storeCategoryId" }, errors: [missing("Category not found")] }),
    seller("Find catalogue packs to sell", "GET /vendor/catalog/variants", "Catalog variants fetched", [{ id: variantId,
      productName: product.name, name: pack.name, categoryName: category.name, isListed: false }],
    { ...page, query: { storeId: "{{vendorStoreId}}", search: "atta" } }),
    seller("Remove a listing", "DELETE /vendor/listings/{id}", "Product removed from store", null,
      { ids: ids("vendorListingId"), errors: [missing("Listing not found")] }),
    seller("Upload a listing photo", "POST /vendor/listings/{id}/images", "Product photo uploaded",
      { ...listing, imageUrls: [upload("listing").url] }, { status: 201, ids: ids("vendorListingId"), notes: fileNote,
        capture: { listingImageKey: "payload.data.imageKeys?.slice(-1)[0]" }, errors: [missing("Listing not found")] }),
    seller("Remove a listing photo", "DELETE /vendor/listings/{id}/images", "Product photo removed", { ...listing, imageUrls: [] },
      { ids: ids("vendorListingId"), query: { key: "{{listingImageKey}}" }, errors: [missing("Listing not found")] }),
    seller("List my product requests", "GET /vendor/product-requests", "Product requests fetched",
      [{ id: requestId, productName: "Mustard Oil", packSize: "1 L", status: "pending", createdAt: at }], page),
    seller("Request a new catalogue product", "POST /vendor/product-requests", "Product request submitted for review",
      { id: requestId, productName: "Mustard Oil", packSize: "1 L", status: "pending", createdAt: at }, {
        status: 201, body: { storeId: "{{vendorStoreId}}", productName: "Mustard Oil", packSize: "1 L" },
      }),
  ]);
  const vendorOffers = folder("Offers", [
    seller("List my offers", "GET /vendor/offers", "Your offers fetched", [offer], { ...page, query: { status: "active" } }),
    seller("Create a store offer", "POST /vendor/stores/{id}/offers", "Offer created", offer, {
      status: 201, ids: ids("vendorStoreId"), capture: { offerId: "payload.data.id" },
      body: { discountType: "percentage", discountValue: 10, startsAt: offer.startsAt, endsAt: offer.endsAt },
      errors: [storeMissing, invalid("endsAt", "endsAt must be after startsAt")],
    }),
    seller("Get an offer", "GET /vendor/offers/{id}", "Offer fetched", offer, { ids: ids("offerId"), errors: [offerMissing] }),
    seller("Edit an offer", "PATCH /vendor/offers/{id}", "Offer updated", { ...offer, discountValue: 15 },
      { ids: ids("offerId"), body: { discountValue: 15 }, errors: [offerMissing] }),
    seller("Pause or resume an offer", "PATCH /vendor/offers/{id}/enabled", "Offer paused",
      { ...offer, isActive: false, status: "paused" }, { ids: ids("offerId"), body: { isActive: false },
        also: [{ status: 200, message: "Offer activated", data: offer }], errors: [offerMissing] }),
    seller("Delete an offer", "DELETE /vendor/offers/{id}", "Offer deleted", null, { ids: ids("offerId"), errors: [offerMissing] }),
  ], "Offers are saved for the shop. Checkout does not apply them yet.");
  const vendorFinance = folder("Finance", [
    seller("Earnings summary", "GET /vendor/earnings", "Earnings fetched", earnings, { query: { period: "today" } }),
    seller("List transactions", "GET /vendor/transactions", "Transactions fetched", [transaction], page),
    seller("Get bank account", "GET /vendor/bank-account", "Bank account fetched", bank),
    seller("Save bank account", "PUT /vendor/bank-account", "Bank details saved and verified", bank,
      { body: bankBody, errors: [invalid("accountNumber", "accountNumber is required")] }),
    seller("List settlements", "GET /vendor/settlements", "Settlements fetched", [settlement], page),
    seller("Request a payout", "POST /vendor/settlements", "Payout request submitted. Your settlement is processing.", settlement, {
      status: 201, body: { storeId: "{{vendorStoreId}}", amountPaise: 4500 },
      errors: [conflict("Add a bank account before requesting a payout", "NOT_READY")],
    }),
  ]);
  const vendorOperations = folder("Reviews, support and staff", [
    seller("Track a store order", "GET /vendor/orders/{id}/tracking", "Order tracking fetched",
      { orderId, status: order.status, delivery: { status: "unassigned", riderName: null }, history },
      { ids: ids("orderId"), errors: [orderMissing] }),
    seller("List store reviews", "GET /vendor/stores/{id}/reviews", "Store reviews fetched", [review],
      { ...page, ids: ids("vendorStoreId"), capture: { reviewId: "payload.data[0]?.id" }, errors: [storeMissing] }),
    seller("Reply to a review", "POST /vendor/reviews/{id}/reply", "Reply saved", { ...review, reply: "Thank you!" },
      { ids: ids("reviewId"), body: { reply: "Thank you!" }, errors: [missing("Review not found")] }),
    seller("List support requests", "GET /vendor/support/tickets", "Support requests fetched", [ticket("Order")], page),
    seller("Open a support request", "POST /vendor/support/tickets", "Support request submitted", ticket("Order"), {
      status: 201, body: { storeId: "{{vendorStoreId}}", category: "Order", message: "Demo support question" },
      capture: { vendorTicketId: "payload.data.id" },
    }),
    seller("Get a support request", "GET /vendor/support/tickets/{id}", "Support request fetched", ticket("Order"),
      { ids: ids("vendorTicketId"), errors: [ticketMissing] }),
    seller("Reply to a support request", "POST /vendor/support/tickets/{id}/replies", "Reply added",
      { ...ticket("Order"), replies: [{ message: "Any update?", fromSupport: false, createdAt: at }] },
      { status: 201, ids: ids("vendorTicketId"), body: { message: "Any update?" }, errors: [ticketMissing] }),
    seller("List team members", "GET /vendor/stores/{id}/staff", "Team members fetched", [staff],
      { ids: ids("vendorStoreId"), errors: [storeMissing] }),
    seller("Add a team member", "POST /vendor/stores/{id}/staff", "Team member added", staff, {
      status: 201, ids: ids("vendorStoreId"), body: { name: staff.name, phone: staff.phone, accessLevel: "orders_only" },
      capture: { staffId: "payload.data.id" }, errors: [storeMissing, conflict("This phone number is already on the team")],
    }),
    seller("Edit a team member", "PATCH /vendor/stores/{id}/staff/{staffId}", "Team member updated", { ...staff, isEnabled: false },
      { ids: { id: "vendorStoreId", staffId: "staffId" }, body: { isEnabled: false }, errors: [missing("Team member not found")] }),
    seller("Remove a team member", "DELETE /vendor/stores/{id}/staff/{staffId}", "Team member removed", null,
      { ids: { id: "vendorStoreId", staffId: "staffId" }, errors: [missing("Team member not found")] }),
  ]);

  const vehicle = { vehicleType: "bicycle", vehicleNumber: null, vehicleModel: null, vehicleColor: null };
  const riderDocument = { id: documentId, kind: "identity", url: upload("identity").url, uploadedAt: at };
  const riderProfile = folder("Profile and documents", [
    courier("Edit rider profile", "PATCH /delivery/profile", "Profile updated", { ...users.rider, city: "Bilhaur" },
      { body: { city: "Bilhaur" }, errors: [conflict("This email is already registered")] }),
    courier("Get vehicle details", "GET /delivery/vehicle", "Vehicle details fetched", vehicle),
    courier("Edit vehicle details", "PATCH /delivery/vehicle", "Vehicle details updated", { ...vehicle, vehicleType: "motorcycle",
      vehicleNumber: "UP78AB1234" }, { body: { vehicleType: "motorcycle", vehicleNumber: "UP78AB1234" } }),
    courier("List my documents", "GET /delivery/documents", "Documents fetched", [riderDocument]),
    courier("Upload a document", "POST /delivery/documents", "Document uploaded", riderDocument,
      { status: 201, query: { kind: "identity" }, notes: fileNote }),
    courier("Get a delivery task", "GET /delivery/tasks/{id}", "Delivery task fetched", task, { ids: ids("taskId"), errors: [taskMissing] }),
    courier("Performance stats", "GET /delivery/performance", "Performance stats fetched",
      { period: "today", deliveredCount: 1, acceptanceRate: 1, onTimeRate: 1 }, { query: { period: "today" } }),
  ]);
  const riderMoney = folder("Earnings, COD and payouts", [
    courier("Earnings summary", "GET /delivery/earnings", "Earnings fetched", { ...earnings, totalPaise: 1500 },
      { query: { period: "today" } }),
    courier("List transactions", "GET /delivery/transactions", "Transactions fetched", [{ ...transaction, amountPaise: 1500 }],
      { ...page, query: { type: "all" } }),
    courier("COD cash summary", "GET /delivery/cod", "COD summary fetched",
      { heldPaise: 7500, depositedPaise: 0, collections: [{ taskId, amountPaise: 7500, collectedAt: at }] }, page),
    courier("Record a COD deposit", "POST /delivery/cod/deposit", "COD deposit recorded", {
      deposit: { id: uuid(49), depositCode: "COD12345678", amountPaise: 7500, note: "Deposited at the hub", status: "deposited", depositedAt: at },
      summary: { pendingCodPaise: 0 },
    },
      { status: 201, body: { amountPaise: 7500, note: "Deposited at the hub" }, errors: [invalid("amountPaise", "amountPaise is more than the cash you hold")] }),
    courier("Get bank account", "GET /delivery/bank-account", "Bank account fetched", bank),
    courier("Save bank account", "PUT /delivery/bank-account", "Bank account saved", bank,
      { body: bankBody, errors: [invalid("accountNumber", "accountNumber is required")] }),
    courier("List settlements", "GET /delivery/settlements", "Settlements fetched", [{ ...settlement, amountPaise: 1500 }], page),
    courier("Request a payout", "POST /delivery/settlements", "Payout requested", { ...settlement, amountPaise: 1500 }, {
      status: 201, body: { amountPaise: 1500 }, errors: [conflict("Add a bank account before requesting a payout", "NOT_READY")],
    }),
  ]);
  const riderSupport = folder("Support", [
    courier("List support requests", "GET /delivery/support/tickets", "Support tickets fetched", [ticket("Payment")], page),
    courier("Open a support request", "POST /delivery/support/tickets", "Support request submitted", ticket("Payment"), {
      status: 201, body: { category: "Payment", message: "Demo support question" }, capture: { riderTicketId: "payload.data.id" },
    }),
    courier("Get a support request", "GET /delivery/support/tickets/{id}", "Support ticket fetched", ticket("Payment"),
      { ids: ids("riderTicketId"), errors: [ticketMissing] }),
    courier("Reply to a support request", "POST /delivery/support/tickets/{id}/replies", "Reply posted",
      { ...ticket("Payment"), replies: [{ message: "Any update?", fromSupport: false, createdAt: at }] },
      { status: 201, ids: ids("riderTicketId"), body: { message: "Any update?" }, errors: [ticketMissing] }),
  ]);
  auth.item.push(shared("Save app preferences", "PATCH /auth/me/preferences", "Preferences updated",
    { ...users.customer, preferredLanguage: "English", notificationsEnabled: true },
    { body: { preferredLanguage: "English", notificationsEnabled: true } }));
  notifications.item.push(
    shared("Mark a notification read", "PATCH /notifications/{id}/read", "Notification marked as read", null, {
      ids: ids("notificationId"), notes: "Set authApp to vendor or rider. Copy an id from the inbox.",
      errors: [missing("Notification not found")],
    }),
    shared("Mark all notifications read", "POST /notifications/read-all", "All notifications marked as read", null,
      { notes: "Set authApp to vendor or rider." }),
  );

  return [
    folder("Health checks", [
      call("Get API environment", "GET /", "Apna Blinkit API is running", { env: "development" }),
      call("Check API health", "GET /health", "OK", { uptime: 120 }),
      call("Check database health", "GET /health/db", "Database connected", { dbTime: at }, {
        errors: [failure(500, "INTERNAL_ERROR", "Something went wrong. Please try again.")],
      }),
      call("Check authentication health", "GET /auth/health", "Auth module is ready", { otpEnabled: false }),
      call("Check delivery health", "GET /delivery/health", "Delivery module is ready", null),
    ]),
    folder("Customer App", [authentication("customer"), browsing, addresses, cartAndCheckout, customerOrders]),
    folder("Rider App", [authentication("rider"), onboarding("rider"), deliveries, riderProfile, riderMoney, riderSupport]),
    folder("Vendor App", [authentication("vendor"), onboarding("vendor"), vendorStores, vendorProfile, vendorOrders,
      vendorOffers, vendorFinance, vendorOperations]),
    auth, notifications, adminWorkflow,
  ];
};
