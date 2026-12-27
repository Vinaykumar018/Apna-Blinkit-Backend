# API Reference (interim)

Base URL: `/api/v1` for app APIs. Request bodies are JSON except binary image uploads.
The [Postman walkthrough](postman/README.md) covers the three app APIs and admin dispatch.

## Conventions

**Success**

```json
{ "success": true, "message": "…", "data": {}, "meta": {}, "error": null }
```

**Error**

```json
{ "success": false, "message": "…", "data": null,
  "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": [{ "field": "phone", "message": "…" }] } }
```

Common codes: `VALIDATION_ERROR` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403),
`NOT_FOUND` (404), `CONFLICT` (409), `NOT_READY` (409, with `fields` listing what is missing),
`INSUFFICIENT_STOCK` (409, stock would go below zero or below what is held for orders),
`NOT_AVAILABLE` (409, the item cannot be bought now), `TOO_MANY_SHOPS` (409, the cart would
hold more shops than one checkout allows), `PRICE_CHANGED` (409, the total is not the one the customer saw),
`TOO_MANY_REQUESTS` (429), `TOO_MANY_ATTEMPTS` (429, too many wrong delivery codes),
`INVALID_OTP` (400), `INTERNAL_ERROR` (500).

- Unknown body fields are rejected (400).
- Lists take `page` (default 1) and `pageSize` (default 20, max 100), and return
  `meta: { page, pageSize, total, totalPages }`.
- Phones are accepted as `9876543210`, `09876543210` or `+91 98765 43210`, and returned as `+919876543210`.
- Ids are UUIDs. A malformed id in the path is a 404.
- `X-Request-ID` is returned on every response. A safe client-provided value is preserved;
  otherwise the server creates one. Request logs and server errors use the same ID without
  logging request bodies or query strings.

**OpenAPI.** [`openapi.json`](openapi.json) is the machine-readable version of this contract
(OpenAPI 3.1), generated from the server's own routes and validators by `npm run openapi`.
Import it into Postman or Swagger Editor, or generate a typed client for the apps from it.
Descriptions below are copied into it, so keep every endpoint in a table here. A test fails
when the file is out of date or an endpoint has no description.

## Health checks

| Method | Path | Notes |
|---|---|---|
| GET | `/` | Public. API name and environment. |
| GET | `/health` | Public. The process is up (`uptime`). |
| GET | `/health/db` | Public. The database answers (`dbTime`). |
| GET | `/api/v1/auth/health` | Public. Auth module is up; `otpEnabled` says whether SMS codes are switched on. |
| GET | `/api/v1/admin/health` | Public. Admin module is up. |
| GET | `/api/v1/delivery/health` | Public. Delivery module is up. |

## Authentication

Send `Authorization: Bearer <accessToken>`.

Sign-in returns:

```json
{ "user": { "id", "name", "email", "phone", "role", "isActive", "phoneVerified", "lastLoginAt", "createdAt" },
  "tokenType": "Bearer", "accessToken": "…", "expiresIn": 900, "refreshToken": "…" }
```

- The access token lasts `ACCESS_TOKEN_TTL` (default 15 minutes). When a call
  returns 401, call `POST /auth/refresh` once with the refresh token, store **both**
  new tokens, and retry. If refresh fails, send the user to sign-in.
- The refresh token lasts `REFRESH_TOKEN_DAYS` (default 30) and works **once**.
  Refresh one request at a time: an old refresh token used again ends the session.
- Sign-out, password change, suspension or deactivation stop tokens at once.

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/register/customer` | public | `{name, phone, email?, password}` → signed in (201). |
| POST | `/auth/register/vendor` | public | `{name, phone, email?, password, businessName, gstin?}` → pending, no tokens. |
| POST | `/auth/register/rider` | public | `{name, phone, email?, password, serviceAreaId, vehicleType, vehicleNumber?}` → pending. `vehicleType`: bicycle, motorcycle, scooter, e_rickshaw, on_foot, other. |
| POST | `/auth/login` | public | `{phone \| email, password, app}`; `app`: customer, vendor, rider. |
| POST | `/admin/login` | public | `{phone \| email, password}`; Super Admin only. |
| POST | `/auth/refresh` | public | `{refreshToken}` → new `accessToken` and `refreshToken`. |
| POST | `/auth/logout` | signed in | Ends this session. |
| POST | `/auth/logout-all` | signed in | Ends every session. |
| GET | `/auth/sessions` | signed in | Signed-in devices; `isCurrent` marks this one. |
| DELETE | `/auth/sessions/:id` | signed in | Sign out one device. |
| GET | `/auth/me` | signed in | Profile, plus `vendor` or `deliveryPartner` when relevant. |
| PATCH | `/auth/me` | signed in | `{name?, email?}`. |
| PATCH | `/auth/me/preferences` | signed in | `{preferredLanguage?}`. Updates UI preferences for the signed-in user. |
| POST | `/auth/vendor/onboarding/uploads` | onboarding token | Raw image/PDF upload (`?kind=store_photo\|aadhaar\|business_proof`) during vendor registration/resubmission. |
| GET | `/auth/vendor/onboarding/status` | onboarding token | Live vendor approval/rejection status and store details for waiting screens. |
| POST | `/auth/vendor/onboarding/session` | onboarding token | Claims `{accessToken, refreshToken}` once a vendor onboarding application is approved. |
| PUT | `/auth/vendor/onboarding` | onboarding token | Resubmits corrected store, document, and bank details after rejection. |
| POST | `/auth/rider/onboarding/uploads` | onboarding token | Raw image/PDF upload (`?kind=profile_photo\|identity\|licence\|rc`) during delivery partner registration/resubmission. |
| GET | `/auth/rider/onboarding/status` | onboarding token | Live delivery partner approval/rejection status and application details for waiting screens. |
| POST | `/auth/rider/onboarding/session` | onboarding token | Claims `{accessToken, refreshToken}` once a delivery partner onboarding application is approved. |
| PUT | `/auth/rider/onboarding` | onboarding token | Resubmits corrected personal, vehicle, document, and bank details after rejection. |
| POST | `/auth/password/change` | signed in | `{currentPassword, newPassword}`; other devices signed out. |
| POST | `/auth/otp/request` | public | `{phone, purpose}`; purpose: login, password_reset. Same answer for unknown numbers. |
| POST | `/auth/otp/login` | public | `{phone, code, app}`. |
| POST | `/auth/password/reset` | public | `{phone, code, newPassword}`; all devices signed out. |
| POST | `/auth/phone/verify/request` | signed in | Sends a code to the user's phone. |
| POST | `/auth/phone/verify` | signed in | `{code}`. |

OTP endpoints answer **503 `OTP_DISABLED`** while `OTP_PROVIDER=disabled` (no SMS
provider chosen yet, D-020). Passwords: 8–72 bytes.

Sign-in errors after a correct password: `WRONG_APP`, `ACCOUNT_PENDING`,
`ACCOUNT_REJECTED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_DISABLED` (all 403).
Wrong password or unknown account: `INVALID_CREDENTIALS` (401).

## Public (customer app)

| Method | Path | Notes |
|---|---|---|
| GET | `/service-areas` | Live towns with their active zones. |
| GET | `/stores?zoneId=` or `?serviceAreaId=` | Shops a customer can browse (D-026): live, in a live town, delivering to the zone, with at least one item on the shelf. Rows carry `itemCount`, `categoryNames` (up to 5), `isAcceptingOrders`, `isOpenNow`, `canOrderNow` (open and taking orders), `opensToday`, `closesToday`, address and location. Shops that can take an order now come first, then by name (shop order is pending decision D-027). An unknown zone is 400; a switched-off zone or town is 409 `NOT_SERVICEABLE`. |
| GET | `/stores/:id` | One live shop with `hours` and `categories` it has items in (`productCount`, `parentId`, `imageUrl`). |
| GET | `/stores/:id/products` | `?categoryId&search&page&pageSize`. Each product once: `{id, name, brand, categoryId, categoryName, imageUrl, imageUrls, packs: [{listingId, variantId, name, pricePaise, mrpPaise}]}`, packs in pack order. `imageUrl` is the main picture (or `null`), `imageUrls` all of them in display order. Only items on the shelf: listing, pack, product and category on, marked available, and for counted stock at least one unit free. A parent category includes its subcategories; search covers name, brand, pack, category and other search words. `meta.canOrderNow` says whether the shop takes orders now; a closed shop can still be browsed. |
| GET | `/search?q=&zoneId=` | `q` 2–100 characters; `&page&pageSize`. Searches every shop delivering to the zone. One row per product per shop: `{productId, productName, brand, categoryName, imageUrl, imageUrls, storeId, storeName, canOrderNow, packs, fromPricePaise}`, so the same product appears once for each shop that sells it. Names starting with the search first, then shops taking orders, then cheapest. |
| GET | `/categories` | Active categories (`parentId` set for subcategories), each with `imageUrl` (or `null`). |

## Customer app (role `customer`)

| Method | Path | Notes |
|---|---|---|
| GET | `/customer/addresses` | Own addresses, default first. Each has `zoneName`, `serviceAreaName`, `deliveryMode`, `isServiceable`. |
| POST | `/customer/addresses` | `{addressLine, zoneId, label?, recipientName?, phone?, landmark?, latitude?, longitude?, isDefault?}`. Name and phone default to the customer's. The first address is the default. Up to 20. |
| GET | `/customer/addresses/:id` | One own address. Someone else's is 404. |
| PATCH | `/customer/addresses/:id` | Same fields, all optional. |
| POST | `/customer/addresses/:id/default` | Make this the default. |
| DELETE | `/customer/addresses/:id` | Deleting the default makes the newest one the default. |

`zoneId` comes from `GET /service-areas`. A zone or town that is switched off is
refused with **409 `NOT_SERVICEABLE`**; an unknown zone is a 400.

### Cart, checkout and orders

One cart per customer. It may hold items from several shops (D-029), up to
`MAX_SHOPS_PER_CHECKOUT` shops (default 4, D-030). Placing it makes **one checkout** (one
payment, one delivery fee, one rider) with **one order per shop**.

| Method | Path | Notes |
|---|---|---|
| GET | `/customer/cart` | `{stores: [{storeId, storeName, canOrderNow, servesZone, problems, subtotalPaise, items: [...]}], itemCount, itemsTotalPaise}`. Items carry `listingId`, product and pack names, `imageUrl`, `pricePaise`, `mrpPaise`, `quantity`, `lineTotalPaise`, `availableQuantity` (counted stock only) and `problems`. Prices are always today's. |
| PUT | `/customer/cart/items/:listingId` | `{quantity}` sets the amount; `0` removes the line. Above `MAX_QUANTITY_PER_ITEM` (default 50) is 400. An unknown item is 404; one not on the shelf is 409 `NOT_AVAILABLE`; more than the free counted stock is 409 `INSUFFICIENT_STOCK`; a shop beyond the limit is 409 `TOO_MANY_SHOPS`. Returns the cart. |
| DELETE | `/customer/cart/items/:listingId` | Returns the cart. |
| DELETE | `/customer/cart` | Empties the cart. |
| POST | `/customer/checkout/quote` | `{addressId}` (own, deliverable address). Returns the cart for that address plus `deliveryFeePaise`, `totalPaise`, `minOrderPaise`, `paymentMethods`, `canPlace` and `blockers: [{code, message}]`. |
| POST | `/customer/checkout` | `{addressId, paymentMethod, expectedTotalPaise, idempotencyKey}`. Places the order. 201 with the checkout, its address copy, totals and `orders` (each with `items`). The same `idempotencyKey` again returns the same checkout with 200, so a double tap or retry never orders twice. |
| GET | `/customer/orders` | Own checkouts, newest first, each with current totals and a short `orders` list. |
| GET | `/customer/orders/:id` | Own checkout with the original quote, current totals, store orders and items, and `delivery: {status, riderName, deliveredAt, otp}`. Give the code to the rider at the door. It is `null` after delivery or cancellation. Someone else's checkout is 404. |

The original `itemsTotalPaise`, `deliveryFeePaise`, and `totalPaise` preserve the accepted quote.
Use `currentItemsTotalPaise`, `currentDeliveryFeePaise`, and `currentTotalPaise` for the current basket and COD amount.
Cancelled store orders contribute zero. Recalculation applies the flat fee booked at checkout once if any store order
remains, and zero if every store cancels. The new amounts do not constitute payment collection or a refund.

**Line problems** (`items[].problem`): `unavailable`, `not_enough_stock`, or `null`.
**Shop problems** (`stores[].problems[].code`): `store_closed`, `not_delivering_here`.

**Quote blockers** (`blockers[].code`; placing with one is 409 with that code):
`CART_EMPTY`, `CART_HAS_PROBLEMS`, `TOO_MANY_SHOPS`, `BELOW_MINIMUM`,
`DELIVERY_FEE_NOT_SET`, `PAYMENT_NOT_SET`.

**Placing** runs in one transaction: it checks the quote, the payment method (400 if not
switched on) and `expectedTotalPaise` (409 `PRICE_CHANGED`, with the new `totalPaise` in
`fields`), saves the address and each line's name, price and quantity, holds counted stock
for every tracked line (`reservation` movement), and empties the cart. If any stock cannot be
held, nothing is saved (409 `INSUFFICIENT_STOCK`). New orders are `pending_confirmation`.
Payment status starts `pending`. A cash-on-delivery checkout becomes `paid` when the rider completes the delivery (D-034); cash handover and reconciliation are D-017, online payment is D-019.

**Ordering is off until the business values are set** (`.env`):

| Setting | Meaning |
|---|---|
| `ORDER_PAYMENT_METHODS` | `cod` only until online payment is integrated and verified. Empty = ordering off (`PAYMENT_NOT_SET`). D-017/D-019. |
| `DELIVERY_FEE_PAISE` | One fee per checkout. Empty = ordering off (`DELIVERY_FEE_NOT_SET`). D-013. |
| `MIN_ORDER_PAISE` | Minimum items total. Empty = no minimum. D-014. |
| `MAX_SHOPS_PER_CHECKOUT` | Default 4 (D-030). |
| `MAX_QUANTITY_PER_ITEM` | Default 50, a technical guard per line. |
| `ORDER_ACCEPTANCE_EXPIRY_MINUTES` | Default 15 minutes from store-order creation. The API checks overdue orders at startup and about once a minute. |
| `DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES` | Default 5 minutes. After this an unaccepted assignment shows for manual recovery; with `AUTO_DISPATCH` on it is also moved to the next rider automatically. |
| `MAX_ACTIVE_DELIVERIES_PER_RIDER` | Default 1 active checkout per rider. Valid range 1–50; increase only after pilot capacity is validated. |
| `AUTO_DISPATCH` | `true` turns on automatic rider assignment (D-035); anything else keeps dispatch manual. Off by default. |
| `AUTO_DISPATCH_INTERVAL_SECONDS` | How often the automatic pass runs. Default 30, range 5–600. |
| `RIDER_SEEN_MINUTES` | A rider counts as reachable for automatic assignment if their app called a rider endpoint this recently. Default 3, range 1–60. |

The expiry job cancels overdue `pending_confirmation` orders on pending COD checkouts, releases their holds,
and leaves accepted shops in the same checkout active. A vendor attempting to accept after the deadline
gets HTTP 409 `ORDER_EXPIRED`, even if the next expiry scan has yet to run.

## Vendor app (role `vendor`)

| Method | Path | Notes |
|---|---|---|
| GET | `/vendor/stores` | The vendor's own stores. |
| PATCH | `/vendor/stores/:id` | Updates an own store's profile, address, delivery radius, timings, weekly off, and temporary closure settings. |
| POST | `/vendor/stores/:id/photos` | Uploads or attaches a store photo to an own store. |
| DELETE | `/vendor/stores/:id/photos` | Removes a store photo from an own store. |
| GET | `/vendor/stores/:id/categories` | Lists categories mapped to an own store. |
| POST | `/vendor/stores/:id/categories` | Adds a category mapping to an own store. |
| DELETE | `/vendor/stores/:id/categories/:categoryId` | Removes a category mapping from an own store. |
| GET | `/vendor/stores/:id/analytics` | Returns sales, order breakdown, and top-product analytics for an own store. |
| GET | `/vendor/stores/:id/reviews` | Lists customer reviews for an own store. |
| POST | `/vendor/reviews/:id/reply` | Posts a vendor reply to a customer review on an own store. |
| GET | `/vendor/stores/:id/staff` | Lists staff members assigned to an own store. |
| POST | `/vendor/stores/:id/staff` | Adds a staff member to an own store. |
| PATCH | `/vendor/stores/:id/staff/:staffId` | Updates role or active status for a staff member of an own store. |
| DELETE | `/vendor/stores/:id/staff/:staffId` | Removes a staff member from an own store. |
| GET | `/vendor/catalog/variants` | Searches active master catalog variants available for adding store listings. |
| GET | `/vendor/product-requests` | Lists new catalog product requests submitted by the vendor. |
| POST | `/vendor/product-requests` | Submits a request to add a missing product to the platform catalog. |
| GET | `/vendor/listings` | Listings of the vendor's own stores; same filters as the admin list. |
| POST | `/vendor/stores/:id/listings` | `{variantId, pricePaise, mrpPaise?, isAvailable?}` for an own store. |
| PATCH | `/vendor/listings/:id` | `{pricePaise?, mrpPaise?, isAvailable?, isActive?, lowStockThreshold?}`. Changes are audited. |
| DELETE | `/vendor/listings/:id` | Deletes or deactivates an own store listing. |
| POST | `/vendor/listings/:id/images` | Uploads an image for an own store listing. |
| DELETE | `/vendor/listings/:id/images` | Removes an image from an own store listing. |
| GET | `/vendor/listings/:id/stock-movements` | Stock history of an own listing; `?type&page&pageSize`. |
| POST | `/vendor/listings/:id/stock-movements` | Same as the admin version, for an own store. |
| PATCH | `/vendor/stores/:id/accepting` | `{isAcceptingOrders}`; only for an active store of an active vendor. |
| GET | `/vendor/offers` | Lists promotional offers across the vendor's own stores. |
| POST | `/vendor/stores/:id/offers` | Creates a promotional offer on an own store. |
| GET | `/vendor/offers/:id` | Returns details for one own-store promotional offer. |
| PATCH | `/vendor/offers/:id` | Updates an own-store promotional offer. |
| PATCH | `/vendor/offers/:id/enabled` | Toggles `isActive` on an own-store promotional offer. |
| DELETE | `/vendor/offers/:id` | Deletes an own-store promotional offer. |
| GET | `/vendor/orders` | Own-store orders, newest first; `?status&storeId&search&page&pageSize`. |
| GET | `/vendor/orders/:id` | One own-store order with item quantities (`quantity`, `pickedQuantity`, `packedQuantity`), checkout address/totals, and status history. Another vendor's order is 404. |
| GET | `/vendor/orders/:id/tracking` | Returns assigned rider info and delivery stop tracking for an own-store order. |
| POST | `/vendor/orders/:id/accept` | Moves `pending_confirmation` to `confirmed` within the acceptance window. An overdue order awaiting the expiry scan returns 409 `ORDER_EXPIRED`. |
| POST | `/vendor/orders/:id/prepare` | Moves `confirmed` to `preparing`. |
| PUT | `/vendor/orders/:id/items/:itemId/packing` | While preparing, saves `{pickedQuantity, packedQuantity}` for one order item and returns the updated line. Counts must be whole numbers with `0 ≤ packedQuantity ≤ pickedQuantity ≤ quantity`. Send the same counts again to retry safely. |
| POST | `/vendor/orders/:id/ready` | Moves `preparing` to `ready_for_pickup` once all ordered quantities are packed. Otherwise returns 409 `NOT_READY` with the incomplete order item IDs in `fields[].field`. |
| GET | `/vendor/orders/:id/pickup-code` | Returns `{stopId, pickupCode}` for the vendor's own ready order once the assigned rider accepts and the stop is still pending. Show the six-digit code to the rider at the handover. |
| POST | `/vendor/orders/:id/reject` | `{reason}` (3–500 characters). Only while `pending_confirmation`; cancels this store order and its pickup stop, releases held stock, and recalculates the checkout amount. |
| GET | `/vendor/bank-account` | Returns the vendor's saved payout bank account and GSTIN details. |
| PUT | `/vendor/bank-account` | Saves or updates the vendor's payout bank account details. |
| GET | `/vendor/earnings` | Returns vendor earnings summary across periods. |
| GET | `/vendor/transactions` | Lists vendor payout and earnings ledger transactions. |
| GET | `/vendor/settlements` | Lists payout settlement requests and transfer history. |
| POST | `/vendor/settlements` | Requests a payout settlement from available balance. |
| GET | `/vendor/support/tickets` | Lists vendor support tickets. |
| POST | `/vendor/support/tickets` | Creates a new vendor support ticket. |
| GET | `/vendor/support/tickets/:id` | Returns a vendor support ticket with conversation replies. |
| POST | `/vendor/support/tickets/:id/replies` | Posts a reply on an existing vendor support ticket. |

Every vendor order transition is written to order history and the audit log. A vendor
cannot change another store's order, alter the paid totals or mark an order delivered.

## Delivery and dispatch

One delivery task is created for each checkout, with one ordered pickup stop per store order.
Admin dispatch is available after every remaining shop has marked its order `ready_for_pickup`.
Cancelled stops stay visible with status `cancelled` and can be skipped. If every shop cancels,
the task is cancelled and the customer delivery code is hidden.

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/delivery-tasks` | Dispatch list; `?status&search&page&pageSize`. |
| GET | `/admin/delivery-tasks/recovery` | Lists tasks assigned but unaccepted for `DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES` (default 5), with no picked-up stop. `meta.timeoutMinutes` reports the active window. |
| GET | `/admin/delivery-tasks/exceptions` | Exception queue. Filters are `status=open\|resolved` (default open), `taskId`, `page`, and `pageSize`. Rows include the task and checkout references, reported and resolved times, actors, and notes. |
| GET | `/admin/delivery-tasks/:id` | Checkout address plus every pickup stop. |
| POST | `/admin/delivery-tasks/:id/assign` | `{riderId, reason?}` assigns or reassigns an active, online rider from the checkout's service area. Reassignment requires a reason. Enforces `MAX_ACTIVE_DELIVERIES_PER_RIDER` (default 1) under a rider lock. |
| POST | `/admin/delivery-tasks/:id/recover-assignment` | `{reason}` releases an assignment only after the configured timeout, while still `assigned`, not accepted, and with no picked-up items. The task returns to `unassigned`; assignment history and the audit log record the previous rider and reason. |
| POST | `/admin/delivery-tasks/:id/exceptions/:exceptionId/resume` | `{note}` (3–500 characters). An admin records why the rider may continue the existing task. Repeating the same resolution is safe. |
| GET | `/admin/delivery-tasks/:id/exceptions/:exceptionId/return` | Returns picked items, the physical inspection if confirmed, and the separate COD observation if recorded. |
| PUT | `/admin/delivery-tasks/:id/exceptions/:exceptionId/return` | Confirms a physical return after inspection. Send `{note, items: [{orderItemId, sellableQuantity, damagedQuantity, missingQuantity}]}`. Include each picked item once, with quantities that add up to the ordered amount. Repeat the same payload to retry safely. |
| PUT | `/admin/delivery-tasks/:id/exceptions/:exceptionId/cod-collected` | Records `{amountPaise, note}` separately for a COD exception at delivery or after a confirmed return. Zero records that nothing was collected. The same observation can be retried. |
| GET | `/delivery/assigned` | Only tasks assigned to the signed-in rider; `?status&page&pageSize`. Task responses include the payment method and current totals, including `currentTotalPaise` for COD. |
| POST | `/delivery/tasks/:id/accept` | Accepts an assigned task if the rider account is active and the rider is within the configured active-task limit. |
| POST | `/delivery/tasks/:id/reject` | `{reason}` rejects an assigned task, returns it to the unassigned queue and preserves assignment history. |
| POST | `/delivery/tasks/:id/stops/:stopId/pickup` | `{pickupCode}` confirms one shop pickup with the six-digit code from its vendor. Wrong codes return 400 `INVALID_PICKUP_CODE`. Repeated wrong codes lock this stop and return 429. A cancelled stop or duplicate pickup returns 409. Verified stops show `pickupVerifiedAt`. Once the rider collects all remaining stops, their orders move to `out_for_delivery`. |
| POST | `/delivery/tasks/:id/deliver` | `{otp}` — the six-digit checkout code the customer reads out at the door. Only for `out_for_delivery`. A wrong code is 400 `INVALID_OTP`; after `DELIVERY_OTP_MAX_ATTEMPTS` (default 5) wrong codes the task is locked for `DELIVERY_OTP_LOCK_MINUTES` (default 15): 429 `TOO_MANY_ATTEMPTS`. On success every store order becomes `delivered`, held stock becomes a `sale_deduction`, and the task records `proofMethod`. |
| POST | `/delivery/tasks/:id/exceptions` | `{clientReportId, reason, notes?}`. The assigned rider can report an issue after accepting a task. First submission is 201. Retry with the same UUID and body for HTTP 200 and the original report. |

**Delivery code.** `DELIVERY_OTP_MODE=per_order` (default) creates a distinct six-digit code for each
checkout. The customer sees it as `delivery.otp` on their own `GET /customer/orders/:id` until delivery
ends; rider and admin task responses never include it. Only a keyed digest and random nonce are stored.
`JWT_SECRET` derives the code key unless a stable `DELIVERY_OTP_SECRET` is configured; keep it stable
while deliveries are active. `static` remains for local compatibility with existing development tasks
and is refused in production. `disabled` switches delivery completion off. SMS remains pending D-020.

**Pickup code.** An assigned rider submits the vendor's separate code for each stop. The server derives it from a stop nonce, the assigned rider ID, and the same stable delivery secret. Each successful pickup consumes the code. Wrong attempts are counted independently per stop using `DELIVERY_OTP_MAX_ATTEMPTS` and `DELIVERY_OTP_LOCK_MINUTES`. The code is available only through the owning vendor's pickup-code endpoint. Orders already marked ready before migration 012 keep that status and still require pickup verification.

**Assignment recovery and capacity.** The pilot default is one active checkout per rider. Active means `assigned`, `accepted`, `picking_up`, or `out_for_delivery`; rider-row locks serialize assignment and acceptance so concurrent requests cannot overbook a rider. `DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES` (default 5) only exposes unaccepted assignments for manual recovery; it never auto-reassigns unless `AUTO_DISPATCH` is on (see below). Recovery is refused after acceptance or any pickup, when rider custody has begun. Operators can change these bounds in the backend environment and restart the API after operational capacity has been validated.

**Automatic assignment (D-035).** With `AUTO_DISPATCH=true` the API runs a pass every `AUTO_DISPATCH_INTERVAL_SECONDS`. First, assignments unaccepted past `DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES` with no pickup are recovered (history action `recovered`, no actor). Then each `unassigned` task whose every shop has packed goes to the free rider in its service area whose last delivery finished longest ago (riders with none first). Only riders who are active, online, under `MAX_ACTIVE_DELIVERIES_PER_RIDER`, seen within `RIDER_SEEN_MINUTES` (every authenticated `/delivery` request updates `last_seen_at`, at most every 30 seconds), and who have not rejected or let that task lapse are chosen. Automatic assignments have no actor and the reason "Automatic: longest-idle free rider (D-035)". The pass never replaces a rider an admin assigned. If no rider qualifies the task stays `unassigned` for an admin.

**Exceptions.** Reasons include `customer_unreachable`, `incorrect_address`, `customer_refused`,
`rider_vehicle_issue`, `store_handover_delay`, `product_damaged`, and `payment_discrepancy`.
An open report appears on its task as `openExceptionId` and pauses pickup and delivery with HTTP 409
`DELIVERY_EXCEPTION_OPEN` until admin review. The report leaves stock, order status, and payments as they were.
An admin may resume the task at its current step. If all uncollected shop orders are cancelled through the
ordinary cancellation flow, that closes the report too.

**Physical returns.** If the rider already collected goods, accept and inspect the returned parcel before
confirming the return. For a partly collected checkout, cancel any remaining uncollected shop orders first.
Inspection releases the collected items' holds. Sellable units stay in on-hand stock, damaged or missing units
are written off, and untracked items keep the inspection record without stock movements. The affected store orders
become `delivery_failed`, the task becomes `failed`, and the checkout's current COD obligation goes to zero.
Record any cash already collected through the separate COD observation endpoint. That record preserves the actual
amount for reconciliation, without creating a cash handover, settlement, or refund or changing the payment status.

## Rider app (role `delivery_partner`)

| Method | Path | Notes |
|---|---|---|
| PATCH | `/delivery/availability` | `{isOnline}`. |
| GET | `/delivery/assigned` | Lists tasks assigned to the signed-in rider (`?status&statusGroup&period&search&page&pageSize`). See Delivery and dispatch for filters and actions. |
| GET | `/delivery/tasks/:id` | Returns full detail of one delivery task assigned to the signed-in rider. |
| GET | `/delivery/performance` | Returns rider delivery stats (`deliveriesCompleted`, `deltaPercent`, `completionRate`, `onTimeRate`, `onlineHours`, `rating`, `weeklyActivity`) for `?period=today\|week\|month`. `onlineHours` is time spent on accepted deliveries. `rating` is `null` until customer ratings exist. |
| PATCH | `/delivery/profile` | `{name?, email?, addressLine?, city?, pincode?, profilePhotoKey?}`. Updates rider account & residential details. |
| GET | `/delivery/vehicle` | Returns rider vehicle type, registration number, model, color, and service area. |
| PATCH | `/delivery/vehicle` | `{vehicleType?, vehicleNumber?, vehicleModel?, vehicleColor?}`. Updates active rider vehicle details. |
| GET | `/delivery/documents` | Lists rider verification document keys/URLs (`profilePhoto`, `identity`, `licence`, `rc`) and verification status. |
| POST | `/delivery/documents` | Raw image/PDF upload (`?kind=profile_photo\|identity\|licence\|rc`) updating a rider document. |
| GET | `/delivery/earnings` | Returns period delivery earnings breakdown, wallet available balance, and COD totals (`?period=today\|week\|month`). |
| GET | `/delivery/transactions` | Lists rider ledger transactions (`?type=all\|earnings\|payouts\|cod&page&pageSize`). |
| GET | `/delivery/cod` | Returns COD cash collected, deposited, pending balance, and deposit history (`?page&pageSize`). |
| POST | `/delivery/cod/deposit` | `{amountPaise?, note?}`. Records a COD cash deposit against pending collected COD balance. |
| GET | `/delivery/bank-account` | Returns rider payout bank account details and verification status. |
| PUT | `/delivery/bank-account` | `{holderName, bankName, accountNumber?, ifscCode}`. Saves and verifies rider payout bank details. |
| GET | `/delivery/settlements` | Lists rider payout settlements and available balance (`?page&pageSize`). |
| POST | `/delivery/settlements` | `{amountPaise?}`. Requests a payout settlement from available earnings balance. |
| GET | `/delivery/support/tickets` | Lists rider support tickets (`?page&pageSize`). |
| POST | `/delivery/support/tickets` | `{category, reference?, message}`. Submits a new rider support ticket. |
| GET | `/delivery/support/tickets/:id` | Returns a rider support ticket with conversation replies. |
| POST | `/delivery/support/tickets/:id/replies` | `{message}`. Posts a reply on an existing rider support ticket. |

## Vendor and rider notifications

| Method | Path | Notes |
|---|---|---|
| GET | `/notifications` | Signed-in vendor or rider inbox, newest first. Supports `page` and `pageSize`. Rows contain `id`, `kind`, `entityId`, and `createdAt`. |
| PATCH | `/notifications/:id/read` | Marks one inbox notification as read for the current user. |
| POST | `/notifications/read-all` | Marks all inbox notifications as read for the current user. |
| PUT | `/notifications/devices` | Register an Expo token for the current vendor or rider session with `{token}`. Saves or rebinds the token and returns only the device `id`. |
| DELETE | `/notifications/devices/:id` | Disable push for this device in the current session. Safe to repeat. |

`vendor_order_created` points to a store order. `rider_assignment` points to a delivery task. After sign-in, when the app returns to the foreground, when a push arrives, and periodically while the work queue is open, refresh `GET /vendor/orders` or `GET /delivery/assigned` to get the current state. Fetch the inbox for recent events and deduplicate by notification ID. Older inbox messages can refer to completed or reassigned work.

Order creation and rider assignment save the inbox event and device jobs in the same transaction. Push is off by default. Set `PUSH_PROVIDER=expo` after configuring the two mobile builds and set `EXPO_PUSH_ACCESS_TOKEN` if using Expo enhanced push security. Push previews contain generic text and a notification ID. The worker retries transient send failures while the alert is fresh, skips alerts after five minutes or when the work is no longer actionable, and checks Expo receipts. An accepted receipt means the mobile push service accepted the message. The app may still need a refresh to see current work.

## Admin panel (role `super_admin`, all under `/admin`)

Every change is written to the audit log.

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/me` | The signed-in admin. |
| GET | `/admin/dashboard` | Work queue counts, including `overdueOrders`, `staleAssignments`, `openDeliveryExceptions`, `openSupportTickets`, `pendingProductRequests`, `pendingPayouts` and `unverifiedCodDeposits`. Includes the active order acceptance and assignment recovery windows in minutes, `ordersAwaitingRider` (every shop packed, no rider yet), `vendorsWithoutStore` (approved vendors an admin still has to create a store for), `autoDispatch` (1 when automatic assignment is on, else 0), `ridersReachable` (active, online, free riders whose app was seen within `RIDER_SEEN_MINUTES`) and today's `todayOrders`, `todayDelivered`, `todayCancelled` and `todayItemsValuePaise` (India time). |
| GET | `/admin/reports` | Pilot report for the last `?days` days (1-90, default 7, today included, India time): `totals` (orders, delivered, cancelled, itemsValuePaise, deliveryFeesPaise, customers, avgDeliveryMinutes from checkout to delivery), `daily`, `byStore`, `byRider` (delivered, failed, avgMinutesFromAccept) and `cancellations` by reason. |
| GET | `/admin/notifications/summary` | Push provider, current queued and awaiting receipt counts, and counts of provider accepted, failed and skipped deliveries over the last 24 hours. |
| GET | `/admin/service-areas` | All towns with zone and store counts. |
| POST | `/admin/service-areas` | `{name, state}`; created off. |
| GET | `/admin/service-areas/:id` | With `zones`. |
| PATCH | `/admin/service-areas/:id` | `{name?, state?, isActive?}`; going live needs an active zone. |
| POST | `/admin/service-areas/:id/zones` | `{name, zoneType: town\|village, deliveryMode?, pincode?}`. |
| GET | `/admin/zones` | Every zone with `serviceAreaName`. `?serviceAreaId&zoneType&isActive&search&page&pageSize`. |
| GET | `/admin/zones/:zoneId` | One zone with its `serviceAreaName`. |
| PATCH | `/admin/zones/:zoneId` | `{name?, zoneType?, deliveryMode?, pincode?, isActive?}`. |
| GET | `/admin/vendors` | `?status&search&page&pageSize`. |
| POST | `/admin/vendors` | `{businessName, ownerName, phone, email?, gstin?, userId?}`. |
| GET | `/admin/vendors/:id` | With `stores` and `documents: [{kind: store_photo\|aadhaar\|business_proof, key, url}]` from onboarding. |
| PATCH | `/admin/vendors/:id` | Same fields, all optional. |
| POST | `/admin/vendors/:id/status` | `{status, reason?}`; reason needed for suspended/rejected. |
| GET | `/admin/stores` | `?sourceType&status&serviceAreaId&vendorId&search&page&pageSize`. Rows carry `zoneNames`, `openDays` and `activeListingCount`. |
| POST | `/admin/stores` | `{sourceType: hub\|partner_store, vendorId?, serviceAreaId, name, phone?, addressLine, latitude?, longitude?}`. |
| GET | `/admin/stores/:id` | With `zones` and `hours`. |
| PATCH | `/admin/stores/:id` | `{name?, phone?, addressLine?, latitude?, longitude?}`. |
| PUT | `/admin/stores/:id/zones` | `{zoneIds: []}`. |
| PUT | `/admin/stores/:id/hours` | `{hours: [{dayOfWeek 0-6, opensAt "HH:MM", closesAt "HH:MM"}]}`. |
| POST | `/admin/stores/:id/status` | `{status, reason?}`; going live returns `NOT_READY` with what is missing. |
| PATCH | `/admin/stores/:id/accepting` | `{isAcceptingOrders}`. |
| GET | `/admin/delivery-partners` | `?status&serviceAreaId&isOnline&search&page&pageSize`. Rows include `activeDeliveryTasks`, `maxActiveDeliveryTasks`, `lastSeenAt` and `appOpen` (the rider app called the API within `RIDER_SEEN_MINUTES`). |
| GET | `/admin/delivery-partners/:id` | One rider: town, vehicle, approval `status`, `isOnline`, active task count and configured limit, plus `documents: [{kind: profile_photo\|identity\|licence\|rc, key, url}]`. |
| PATCH | `/admin/delivery-partners/:id` | `{serviceAreaId?, vehicleType?, vehicleNumber?}`. |
| POST | `/admin/delivery-partners/:id/status` | `{status, reason?}`. |
| GET | `/admin/users` | `?role&isActive&search&page&pageSize`. |
| GET | `/admin/users/:id` | One account; a vendor account also carries its `vendor` record. |
| POST | `/admin/users/:id/status` | `{isActive, reason?}`; customers and staff only, never yourself. |
| POST | `/admin/users/:id/sessions/revoke` | Sign a user out everywhere. |
| GET | `/admin/users/:id/addresses` | A customer's saved addresses, for support. |
| POST | `/admin/users/staff` | `{name, phone, email?, password}` → new Super Admin. |
| GET | `/admin/audit-logs` | `?entityType&entityId&actorId&page&pageSize`. |
| GET | `/admin/categories` | Whole tree with `parentName`, `productCount`, `activeProductCount`, `imageUrl`. |
| POST | `/admin/categories` | `{name, parentId?, sortOrder?}`. Two levels only. |
| GET | `/admin/categories/:id` | One category, with the same fields as the tree. |
| PATCH | `/admin/categories/:id` | `{name?, parentId?, sortOrder?, isActive?}`. Switching off needs no active products or subcategories (`NOT_READY`). |
| PUT | `/admin/categories/:id/image` | Sets the category's one picture (replaces any earlier one). The body is the image file itself — see "Images" below. |
| DELETE | `/admin/categories/:id/image` | Removes the picture. 409 when there is none. |
| GET | `/admin/products` | `?search&categoryId&isActive&page&pageSize`. Search covers name, brand, search words, SKU, barcode; a parent category includes its subcategories. Rows carry `categoryName`, `variantNames`, `activeVariantCount`, `imageUrl` (main picture or `null`). |
| POST | `/admin/products` | `{categoryId, name, brand?, description?, searchAliases?: [], hsnCode?, isRestricted?, variants?: [variant]}`. Created hidden. No price here: prices are per store listing. |
| GET | `/admin/products/:id` | With `variants` and `images: [{id, url, contentType, sizeBytes, sortOrder, createdAt}]` in display order; the first is the main picture. |
| POST | `/admin/products/:id/images` | Adds a picture after the existing ones. The body is the image file itself — see "Images" below. 409 when the product already has the most allowed (`IMAGE_MAX_PER_PRODUCT`, default 8). Returns the product. |
| PUT | `/admin/products/:id/images/order` | `{imageIds: [...]}` — every picture of the product, once each, in the new order. The first becomes the main picture. Returns the product. |
| DELETE | `/admin/products/:id/images/:imageId` | Deletes one picture and its file. Returns the product. |
| PATCH | `/admin/products/:id` | Same fields, all optional (no `variants`). |
| POST | `/admin/products/:id/status` | `{isActive, reason?}`. Going live returns `NOT_READY` without an active pack size or active category. |
| POST | `/admin/products/:id/variants` | variant = `{baseUnit: g\|kg\|ml\|l\|piece\|pack\|dozen\|bunch, unitQuantity, name?, sku?, barcode?, sortOrder?}`. Name defaults to "500 g"; SKU is generated when left out. |
| GET | `/admin/variants` | Pack sizes with `productName`, for pickers. `?search&isActive&page&pageSize`. |
| GET | `/admin/listings` | `?storeId&productId&variantId&search&isAvailable&isActive&stockMode&lowStock&inStock&page&pageSize` (`inStock` = tracked listings with / without free stock). Rows carry store, product and pack names, `pricePaise`, `mrpPaise`, `stockMode`, `isSellable`, `updatedByName`, and for `tracked` listings `onHand`, `reserved`, `availableQuantity` (null when untracked), `lowStockThreshold`, `isLowStock`. A tracked listing is sellable only with `availableQuantity > 0`. |
| POST | `/admin/stores/:id/listings` | `{variantId, pricePaise, mrpPaise?, stockMode?: tracked\|untracked, isAvailable?}`. One listing per pack size per store. Hubs default to `tracked`. |
| GET | `/admin/listings/:id` | One listing: price, MRP, stock mode, stock figures (`onHand`, `reserved`, `availableQuantity`) and `isSellable`. |
| PATCH | `/admin/listings/:id` | `{pricePaise?, mrpPaise?, stockMode?, isAvailable?, isActive?, lowStockThreshold?}`. Price never above MRP. `lowStockThreshold` null = no warning. |
| GET | `/admin/listings/:id/stock-movements` | Stock history, newest first; `?type&page&pageSize`. Rows carry `type`, `onHandChange`, `reservedChange`, `onHandAfter`, `reservedAfter`, `reason`, `referenceText`, `actorName`. |
| POST | `/admin/listings/:id/stock-movements` | `{type, quantity, reason, reference?}`. `type`: `opening_balance` (once), `purchase_receipt`, `return_restock` (add, quantity ≥ 1); `damage`, `expiry_wastage` (remove, quantity ≥ 1); `manual_adjustment` (signed, ≠ 0); `stock_count` (quantity = counted total). Reason required. Only for `tracked` listings, otherwise `NOT_READY`. Taking stock below 0 or below what is held for orders returns `INSUFFICIENT_STOCK`. Returns `{movement, listing}`. |
| GET | `/admin/stock-movements` | All stock history; `?storeId&type&search&page&pageSize`. Search covers product, pack, SKU, store, reason and reference. |
| PATCH | `/admin/variants/:variantId` | Same fields plus `isActive`; a live product keeps at least one active pack size. |
| GET | `/admin/offers` | Lists store offers across stores; `?storeId&status&appliesTo&page&pageSize`. Offers are not applied at checkout yet. |

### Vendor and rider requests

What vendors and riders send from their apps. Every change records an audit entry.

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/support-tickets` | Vendor and rider support requests together, open first; `?party=vendor\|rider&status&search&page&pageSize`. Rows carry `party`, `partyId`, `partyName`, `partyPhone`, `storeName`, `replyCount`. |
| GET | `/admin/support-tickets/vendor/:id` | One request with `replies` (`authorRole`: vendor, rider or support). |
| GET | `/admin/support-tickets/rider/:id` | Same for riders. |
| POST | `/admin/support-tickets/vendor/:id/replies` | `{message}`. Replies as support; an open request moves to `in_progress`. 409 when closed. |
| POST | `/admin/support-tickets/rider/:id/replies` | Same for riders. |
| POST | `/admin/support-tickets/vendor/:id/status` | `{status: open\|in_progress\|resolved\|closed}`. |
| POST | `/admin/support-tickets/rider/:id/status` | Same for riders. |
| GET | `/admin/product-requests` | Products vendors asked to add to the catalogue, pending first; `?status&vendorId&search&page&pageSize`. |
| POST | `/admin/product-requests/:id/review` | `{status: approved\|rejected, adminNote?}`; a note is required to reject. Approving does not create the product: add it in the catalogue. 409 once reviewed. |
| GET | `/admin/payouts` | Vendor and rider payout requests, processing first; `?party&status&search&page&pageSize`. |
| POST | `/admin/payouts/vendor/:id/status` | `{status: completed\|failed, reason?}` records the result of a bank transfer made outside the system. `reason` is required for failed; for completed it is an optional bank reference kept in the audit log. 409 once closed. Amounts and payout rules follow D-012, D-015 and D-016. |
| POST | `/admin/payouts/rider/:id/status` | Same for riders. |
| GET | `/admin/cod-deposits` | Cash riders report handing in, unverified first; `?status=deposited\|verified&riderId&search&page&pageSize`. |
| POST | `/admin/cod-deposits/:id/verify` | `{note?}`: staff confirm the cash was received. 409 when already verified. COD rules follow D-017. |
| GET | `/admin/reviews` | Customer reviews of stores with the vendor's reply; `?storeId&rating&page&pageSize`. |

### Orders (`/admin/orders`)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/orders` | Store orders, newest first; `?status&paymentStatus&sourceType&storeId&customerId&search&page&pageSize`. Search covers order and checkout number, customer name and phone, and shop. Rows carry `orderNumber`, `checkoutNumber`, `customerName`, `customerPhone`, `storeName`, `status`, `itemsTotalPaise`, `itemCount`, `paymentMethod`, `paymentStatus`, and the checkout's `deliveryTaskId`, `deliveryStatus` and `riderName`. |
| GET | `/admin/orders/:id` | The order with `items` (prices as paid), `history` (`fromStatus`, `toStatus`, `reason`, `actorName`), `checkout` (address and totals) and `otherOrders` (the other shops in the same checkout). |
| POST | `/admin/orders/:id/cancel` | `{reason}` (3–500 characters). Only before that shop's pickup, otherwise 409. Gives back held stock, cancels its stop, recalculates the checkout amount, and records an audit entry. Other shops continue. Refunds follow D-018. |

Statuses: `pending_confirmation`, `confirmed`, `preparing`, `ready_for_pickup`,
`out_for_delivery`, `delivered`, `cancelled`, `delivery_failed`. Shop and rider status
changes come in Phases 4 and 6.

## Images

Product and category pictures are kept in object storage behind `src/services/storage`
(Supabase Storage today). The database stores only each file's key; responses give full URLs.

- **Upload format:** the request body is the file itself (not JSON, not a form), with
  `Content-Type: image/jpeg`, `image/png` or `image/webp`.
- **Checks:** the type is read from the file's first bytes, so a renamed file is refused
  (415 `UNSUPPORTED_IMAGE`). Larger than `IMAGE_MAX_BYTES` (default 5 MB) is 413.
- **Access:** Super Admin only; every upload, delete and reorder is in the audit log
  (`product_image.create|delete|reorder`, `category.image_set|image_remove`).
- **Not set up:** with `STORAGE_DRIVER=disabled` (the default) uploads answer 503
  `STORAGE_NOT_CONFIGURED` and every `imageUrl` is `null`.

Server settings (`.env`, see `.env.example`):

| Setting | Meaning |
|---|---|
| `STORAGE_DRIVER` | `disabled` or `supabase`. |
| `SUPABASE_URL` | The project URL, `https://<ref>.supabase.co`. |
| `SUPABASE_SECRET_KEY` | Preferred Supabase secret API key, used only by the server to upload and delete. Legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted. Never put either key in an app or the panel. |
| `SUPABASE_STORAGE_BUCKET` | A **public** bucket, so apps can load pictures by URL. |
| `IMAGE_MAX_BYTES`, `IMAGE_MAX_PER_PRODUCT` | Optional upload limits (defaults 5 MB and 8). |
