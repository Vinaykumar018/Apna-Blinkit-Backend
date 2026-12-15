# Apna Blinkit Postman walkthrough

Import the [collection](Apna-Blinkit.postman_collection.json) and the [Local Demo environment](Apna-Blinkit-Local.postman_environment.json). Select the environment in Postman. The saved responses use illustrative data and show selected fields for larger objects. Actual IDs, times, prices, and configuration-dependent values come from the API.

The collection covers all 67 customer, vendor, rider, shared, and health operations, plus 19 admin operations for setup, dispatch, recovery, exceptions, returns, and monitoring. Each app has its own sign-in and rotating refresh token. Shared requests use the `authApp` environment variable for protected calls.

## Local setup

1. Point the API at a disposable PostgreSQL database, then follow the [backend setup](../TRACKER.md#how-to-run) and [demo data instructions](../DEMO_DATA.md). Run migrations and the standard and demo seeders.
2. In the local API configuration, enable `ORDER_PAYMENT_METHODS=cod`, set a test delivery fee such as `DELIVERY_FEE_PAISE=3000`, and set `DELIVERY_OTP_MODE=per_order`. Keep any configured minimum below the amount of the demo basket. Use an open demo store or adjust its hours in the admin panel for the duration of the test.
3. Enter the local values for `demoPassword`, `adminEmail`, and `adminPassword`. Leave passwords and tokens blank in exported copies. Set `baseUrl` to the API origin without a trailing slash, for example `http://localhost:5000`.
4. Send **Check database health**, then sign in through **Customer App → Account**, **Vendor App → Account**, **Rider App → Account**, and **Admin setup and dispatch**. Demo vendor and rider accounts are preapproved. The vendor email defaults to the demo general store owner.

Run the requests listed in each scenario individually. The collection also contains registration, password changes, cancellation by vendor, and other state-changing operations for separate testing.

## Scenario A · Successful delivery

| Order | Request | What to check |
|---|---|---|
| 1 | Customer → List my addresses, then List shops in a zone | The default address populates `addressId` and `zoneId`. Choose an open shop owned by the signed-in vendor and copy its ID to `catalogueStoreId`. |
| 2 | Customer → Browse a shop’s products, Empty cart, Set item quantity | Copy a pack’s `listingId` into `cartListingId`. Prefer a tracked pack so you can check the stock movement after delivery. |
| 3 | Customer → Quote checkout, then Place COD checkout | Check `data.canPlace`. The quote saves `expectedTotalPaise`. Enter a fresh `checkoutKey` of 8–100 characters. Expect HTTP 201 and save the returned `checkoutId` and store `orderId`. An immediate retry using the same key and request should return HTTP 200 with the same checkout ID. |
| 4 | Vendor → Get store order, Accept, Start preparing, Save picked and packed quantities, Mark ready | For each item, use its order item ID and enter the count picked and packed. Get store order sets the environment variables for the first item. Mark ready returns 409 until all item quantities are packed. |
| 5 | Rider → Go online, then Admin → List delivery tasks and Assign | Match the task to the checkout ID and set `taskId`. Rider sign-in captures `riderId`. Assignment saves the first `stopId`. |
| 6 | Rider → Accept assignment, Vendor → Get pickup handover code, Rider → Confirm one pickup stop | Use a separate code from the owning vendor for every pending stop. The vendor request saves the stop ID and code in the local demo environment. A wrong code gives 400, the wrong rider gets 404, and a successful code cannot be reused. The final stop moves the task to `out_for_delivery`. |
| 7 | Customer → Get checkout and delivery code, then Rider → Complete delivery | Copy `data.delivery.otp` into the local `deliveryOtp` variable. A wrong six-digit code gives 400 `INVALID_OTP`. The correct code produces `delivered` with `proofMethod: "otp"`. |
| 8 | Customer → Get checkout again, then Vendor → List stock movements | The code is now null. Confirm a tracked item has a `sale_deduction` movement. An immediate duplicate delivery request returns 409 and adds no second deduction. COD payment remains pending until reconciliation is implemented. |

## Scenario B · One shop rejects a multi-shop checkout

1. Choose matching demo vendors and two open shops that serve the customer’s zone. Clear the cart and add one listing per shop. Quote and place a new checkout with a fresh key.
2. Record both `data.orders[].id` values and the original checkout total. Reuse **Vendor App → Account → Sign in** with the relevant `vendorEmail` before acting on each shop’s order. Set `orderId` to the matching store-order ID.
3. Reject the first shop’s pending order with a reason. Confirm it is cancelled and its tracked reservation is released. Sign in as the second shop, then accept, prepare, pack every item, and mark the order ready.
4. Bring the rider online and assign the task. Expect HTTP 200. Its stops include one marked `cancelled`. Compare `currentTotalPaise` in the customer checkout and rider task with the remaining shop's subtotal plus the original flat delivery fee.
5. Accept the task, get the remaining shop’s handover code from its vendor, and verify its pickup. Complete delivery using the separate customer code. Check that the rejected order is still cancelled. In a separate checkout, cancel every shop and verify the task is cancelled, the code is null, and both `currentDeliveryFeePaise` and `currentTotalPaise` are zero. See the [delivery roadmap tracker](../RIDER_VENDOR_TRACKER.md).

## Scenario C · Report an exception and resume

1. During Scenario A, after the rider accepts the task and before the final delivery, send **Rider → Report delivery exception**. Set `exceptionReportId` to a new UUID. Use `store_handover_delay` at pickup or `customer_unreachable` after pickup. Expect HTTP 201 and keep the saved `exceptionId`.
2. Send the same report again and expect HTTP 200 with the same exception ID. Try the next pickup or delivery action while the report is open. Expect HTTP 409 `DELIVERY_EXCEPTION_OPEN`.
3. In **Admin → List delivery exceptions**, find the task and verify the reason and reporter. After the issue is cleared, send **Resume delivery after review** with a resolution note. The task can now continue from the same pickup or delivery step.

## Scenario D · Inspect a refused delivery and record cash

1. Complete pickup as in Scenario A, then have the rider report `customer_refused` from Scenario C. If the rider still has uncollected shops, use **Admin → Cancel an uncollected shop order** before confirming the return.
2. Once the goods are physically back, open **Admin → Get physical return checklist**. Send **Confirm physical return after inspection** with one order-item entry per picked line and exact sellable, damaged, and missing quantities. The sample pre-fills one fully sellable line. Edit it to match the returned parcel.
3. Verify the task is `failed`, checkout `currentTotalPaise` is zero, and the customer's delivery code is null. An exact retry of the inspection returns the same ID. For tracked items, the vendor's stock history shows the reservation release and any write-offs. A sellable return does not add on-hand units because the sale was never deducted.
4. Send **Record COD observed separately**, using zero if the rider collected nothing. Reopen the checklist to see the observation next to the inspection. The checkout payment status stays pending until reconciliation.

## Scenario E · Let an unaccepted shop order expire

On a disposable database, set `ORDER_ACCEPTANCE_EXPIRY_MINUTES=1` and restart the API for a short test. Place a fresh checkout, leave one shop pending, and accept the other before the deadline. The minute-based scan cancels only the overdue pending shop, releases its held stock, and recalculates the current COD amount. Return the setting to 15 minutes for normal pilot operation.
## Scenario F - Recover a stale rider assignment

1. Configure a disposable API with `DELIVERY_ASSIGNMENT_TIMEOUT_MINUTES=1` and `MAX_ACTIVE_DELIVERIES_PER_RIDER=1`, then restart it. Prepare a checkout so all remaining shops are ready, assign it to an online rider, and leave it unaccepted for over one minute.
2. In **Admin setup and dispatch > List assignments ready for recovery**, confirm that only the expired, unaccepted task is listed. Recover it with an operational reason. It returns to `unassigned`, and the previous rider and reason appear in both assignment history and the audit log.
3. Assign the task to an eligible online rider. While a rider already has one active task, assigning or accepting another returns 409 `RIDER_CAPACITY_REACHED`. Accepted or picked-up tasks never appear in the recovery queue and cannot be recovered.

## Scenario G · Recover a missed notification

1. With `PUSH_PROVIDER=disabled`, place a checkout and send **Read my notification inbox** with `authApp=vendor`. Confirm the store order appears as `vendor_order_created`. Check its current status in the vendor order queue.
2. Prepare and assign the delivery. With `authApp=rider`, confirm the inbox contains `rider_assignment` for that task. Refresh the rider assignment list to confirm who still has the work.
3. In the admin panel, use **Dashboard** for overdue shop orders, stale assignments and open exceptions. Use **Notifications** for the push queue and recent outcomes. The equivalent admin requests are **View dashboard work queues** and **View push delivery summary**.
4. For a physical device check, configure the mobile build for Expo push and register its token before creating new work. Enable `PUSH_PROVIDER=expo` in that test environment. Confirm the alert appears on the device and opening the app refreshes the queue. See [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/).

## Updating the collection

Update [API.md](../API.md) and regenerate OpenAPI when routes or validators change. Edit the source examples in `scripts/postman-examples.js`, run `npm run postman` from `backend/`, and verify using `npm run postman:check`. The check compares coverage, request body keys, auth requirements, and the generated files. The Postman run checks response envelopes and expected success statuses.
