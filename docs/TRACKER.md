# Backend Work Tracker

Pick up work from here. Each task follows the phase plan in
`../docs/07_CLAUDE_CODE/03_PHASED_IMPLEMENTATION_PLAN.md` (admin repo) and the
rules in the project docs. Update this file in the same commit as the work.

**Status:** ✅ done · 🟡 in progress · ⬜ not started · ⛔ blocked (needs a business decision)

**Branch:** `feat/docs-alignment` · **Last updated:** 2026-12-07 · **State:** active

## Current status and handoff

Completed on 2026-12-07:

- Vendor-owned order list/detail, accept, prepare, ready and reject flows, with stock release and audit history.
- Live admin Orders list/detail/cancel and dashboard counts.
- Request IDs and structured JSON request/error logging.
- Backend CI (`npm ci`, tests and high-severity dependency audit).
- Verified TLS for all remote PostgreSQL connections. Supabase hosts trust the bundled official
  Supabase Root 2021 CA automatically; `DATABASE_SSL_CA_FILE` overrides it for another provider.
- Delivery migration `008_delivery_tasks.sql`, manual admin dispatch, rider accept/reject and multi-stop pickup.
- Admin Delivery list/detail and rider assignment UI.
- Delivery completion with a **static delivery code** (owner decision 2026-12-07: OTP proof, dummy/static
  for now, real per-order code later). Migration `009_delivery_proof.sql`.

Validation: database-free tests pass, and the owner confirmed the `.env` database is a
development database (2026-12-07). Migrations `008` and `009` are applied there, and the full
`npm run test:db` suite passes, including the new `test/delivery.db.test.js` (checkout → dispatch →
pickup → wrong-code lockout → delivery → stock sale). Never point `test:db` at production.

Open work:

1. **Real delivery code** — replace the static code in `src/modules/delivery/otp.service.js` with a
   per-checkout generated code (store a hash, show it to the customer, consider SMS once D-020 is chosen).
   Needed before production: the server refuses `DELIVERY_OTP_MODE=static` when `NODE_ENV=production`.
2. **Failed-delivery outcomes** — customer unreachable, refused, wrong address: what happens to the
   goods, stock and COD. Needs an owner decision (docs 01/03 §6) before it is built.
3. **Payments** — blocked by D-017 and D-019. Online checkout is intentionally rejected until
   provider payment can be created and verified. COD orders stay `paymentStatus: pending` after delivery
   until the COD collection/handover flow (D-017) exists.
4. ~~**CI database job**~~ — done: CI runs migrations and `test:db` against a throwaway PostgreSQL 16 service container.
5. **Customer/vendor/rider Flutter apps** — backend contracts exist for customer commerce,
   vendor order processing and the full rider delivery flow.
6. **Independent hardening** — load baseline, backup/restore test, deployment smoke
   test and incident-response rehearsal. (OpenAPI is done; typed response schemas could follow.)

## How to run

```powershell
npm install
npm run migrate          # apply database migrations (npm run migrate:status to check)
npm run seed             # Super Admin, default categories, starting towns (needs ADMIN_PASSWORD)
npm run dev              # start the API
npm test                 # unit tests, no database needed
npm run openapi          # regenerate docs/openapi.json after changing a route, validator or docs/API.md
$env:RUN_DB_TESTS = "1"; npm run test:db   # full flow on the .env database, rolled back afterwards
```

- Never point `test:db` or `migrate` at production by accident: check `DATABASE_URL` first.
- Never edit a migration that has been applied anywhere. Add a new numbered file.

## Decisions already made

| Topic | Decision |
|---|---|
| Fulfilment model | Bilhaur launches with partner local shops only (D-002, 2026-12-03). Hubs stay supported in the same `stores` table (`source_type`) for later. |
| Customer browsing | Shop-first (D-026): pick a shop, then see that shop's items. The cart may mix shops; checkout makes one store order per shop under one payment (D-003, D-029). Search shows the shop beside each result. Shop ranking pending (D-027). |
| Ids | UUID everywhere. |
| Response format | `{ success, message, data, meta, error }`; errors carry `error.code` and `error.fields`. |
| Roles | `customer`, `vendor`, `delivery_partner`, `super_admin`. The role is read from the database on every request. |
| Admin APIs | Under `/api/v1/admin/...`, Super Admin only, every change written to `audit_logs`. |
| Phone format | Stored as `+91XXXXXXXXXX`. |
| Sessions | 15-minute access token + 30-day single-use refresh token; see [`docs/API.md`](API.md). |
| Tests against a DB | Run inside one transaction that is rolled back (`test-support/db.js`). |
| Database connections | `src/config/db.js` keeps 2 connections open (opened at start-up, idle limit 10 min, TCP keep-alive): a new connection to the hosted database takes 0.5–3 s. List APIs send their count and row queries together. Each query to the Singapore database still costs ~90 ms; for production prefer a Mumbai (`ap-south-1`) database. |

## Phase 0 — Foundation

| Status | Task | Notes |
|---|---|---|
| ✅ | Env validation, safe defaults | `src/config/env.js`; server and seeder stop on bad config. |
| ✅ | Error handling and response envelope | `src/middlewares/error.middleware.js`, `src/utils/apiResponse.js`. |
| ✅ | SQL migrations | `src/database/migrate.js`, files in `src/database/migrations/`. |
| ✅ | Request validation helper | `src/utils/schema.js` (rejects unknown fields). |
| ✅ | Test setup | `test/api.test.js` (no DB), `test/*.db.test.js` (real DB, rolled back). |
| ✅ | Request ids and structured logger | Every response has `X-Request-ID`; accepted requests and server errors emit structured JSON using that ID. Request bodies and query strings are not logged. |
| ✅ | OpenAPI spec | [`docs/openapi.json`](openapi.json) (OpenAPI 3.1, 127 operations), generated by `npm run openapi` from the live Express routes, the `schema.js` validators, the auth/role middleware and the descriptions in [`docs/API.md`](API.md). `test/openapi.test.js` fails if the file is stale, an endpoint has no description, or any `/admin`, `/customer`, `/vendor` or `/delivery` route lacks its role. Response `data` shapes are still prose in API.md, not schemas. |
| ✅ | CI pipeline | `.github/workflows/ci.yml`: job `backend` runs `npm ci`, database-free tests and a high-severity dependency audit; job `database` applies every migration to a throwaway PostgreSQL 16 service container and runs `npm run test:db`. Both run on every push and pull request. |
| ✅ | DB TLS certificate check | Remote PostgreSQL connections always use `rejectUnauthorized: true`. Supabase hosts automatically trust the bundled official `certs/supabase-prod-ca-2021.crt` (Supabase Root 2021 CA, SHA-256 `80:70:25:AD:…:CA:FA`, valid to 2031-04-26). `DATABASE_SSL_CA_FILE` overrides it for another provider; localhost stays non-TLS. |

## Phase 1 — Identity and operational foundations

| Status | Task | Notes |
|---|---|---|
| ✅ | Role checks and ownership on existing routes | `requireRoles(...)` in `src/middlewares/auth.middleware.js`. |
| ✅ | Phase 1 schema | Migration `001_phase1_foundation.sql`. |
| ✅ | Service areas and zones (admin + public) | `src/modules/serviceArea/`. |
| ✅ | Vendors with approval / suspension | `src/modules/vendor/`. |
| ✅ | Stores and hubs: zones, hours, status, order intake | `src/modules/store/`. |
| ✅ | Audit log | `src/modules/audit/`, `GET /admin/audit-logs`. |
| ✅ | Full sign-in flow for all user types | See "Auth" below. |
| ✅ | Customer addresses | `src/modules/address/`, `/customer/addresses`. Only served zones accepted (`NOT_SERVICEABLE`); one default; support view `GET /admin/users/:id/addresses`. |
| ⬜ | Address map pin / auto-detect zone from location | Customer picks the zone today. Needs zone boundaries (polygons or PIN codes) first. |

### Auth

| Status | Task | Notes |
|---|---|---|
| ✅ | Sessions with refresh tokens, logout, revocation | Migration `002_auth_sessions_and_riders.sql`, `src/modules/auth/session.service.js`. Refresh tokens rotate; reuse ends the session. |
| ✅ | Registration: customer, vendor (with business details), rider (with vehicle and town) | `POST /auth/register/{customer,vendor,rider}`. Vendors and riders start pending. |
| ✅ | Login per app (customer / vendor / rider / admin) with clear pending/suspended messages | `POST /auth/login` with `app`; `POST /admin/login`. |
| ✅ | Profile, change password, list and sign out devices | `/auth/me`, `/auth/password/change`, `/auth/sessions`. |
| ✅ | OTP: login, password reset, phone verification | `src/modules/auth/otp.service.js`. Ships disabled (⛔ D-020). Add the SMS provider there once chosen. |
| ✅ | Rider approval (admin) and rider online/offline | `src/modules/rider/`, `/admin/delivery-partners`, `PATCH /delivery/availability`. |
| ✅ | Admin user management and creating staff | `src/modules/user/`, `/admin/users`. |
| ✅ | Vendor app: own stores, pause/resume own store | `/vendor/stores`. |
| ⬜ | Real SMS provider | Blocked on D-020. |
| ⬜ | Finer staff roles (operations, support, finance) | Only `super_admin` exists; docs' "Staff & Roles" needs a permission model. |

## Admin panel connection

| Status | Task | Notes |
|---|---|---|
| ✅ | Sign-in, token refresh, sign-out, change password | Panel `src/lib/http.ts` (refresh once on 401, shared between parallel calls), `src/lib/api.ts`. |
| ✅ | Live screens: dashboard, towns + zones, vendors, stores/hubs (zones, hours, go-live, pause), riders (approve), customers (block), staff (add), audit log | Mapping per screen in panel `src/lib/live.ts`. Other screens show sample data with a notice. |
| ✅ | Catalogue screen: products, pack sizes, go live / hide, categories tab | Panel `catalogue/`, `components/Variants.tsx`, `components/Categories.tsx`. |
| ✅ | Images in the panel | `components/Images.tsx`: product page gallery (upload several, make main, move, delete), category picture (add / change / remove), thumbnails in the product and category lists. |
| ✅ | Panel theme: orange + warm neutrals, light and dark | All colours are tokens in panel `src/app/globals.css` (`brand-*`, `slate-*`, `surface`, `page`); the dark theme is the `.dark` block with the same names. Toggle in the top bar and on sign-in; follows the device until chosen. Product name is still the `PROJECT_NAME` placeholder (D-011). |
| ✅ | Panel UI polish | Phone menu drawer with backdrop, sticky top bar, lists as cards on phones, scrolling tabs and tables, shared input / button styles (`components/ui.tsx`), form errors shown under their field, loading placeholders. |
| ✅ | Store listings in the panel | Catalogue "Store listings" tab, store page Listings tab, add/edit form (prices typed in rupees, sent as paise). |
| ✅ | Backend additions for the panel | `GET /admin/zones`, `GET /admin/zones/:id`, store `zoneNames`/`openDays`, dashboard pending counts. |
| ⬜ | Edit / disable staff from the panel | Needs finer staff roles first (see Auth). Disable works today through `POST /admin/users/:id/status`. |
| ⬜ | Panel password reset | Waits for the SMS provider (⛔ D-020); the panel says so. |
| ⬜ | Remaining panel screens | Orders and delivery are now live. Payments, COD, settlements, support, notifications, settings and reports still wait for their backend/business-policy phases. |

## Phase 2 — Catalogue and inventory

| Status | Task | Notes |
|---|---|---|
| ✅ | Product master and variants (admin) | Migration `003_catalogue.sql`, `src/modules/product/`. Products start hidden; going live needs an active pack size and category (`NOT_READY`). SKUs made when not given. No price or stock on products (D-022). |
| ✅ | Product and category images | Storage: Supabase Storage, behind `src/services/storage` (driver from `STORAGE_DRIVER`; off until the keys are in `.env`). Migration `006_catalogue_images.sql`: `product_images` (several per product, first is the main one) and `categories.image_key`. Admin upload / delete / reorder, type read from the file, size and count limits from config, all audited. `imageUrl` in admin and public APIs (`/categories`, `/stores/:id/products`, `/search`). Tests: `test/images.db.test.js` (files kept in memory). |
| ⬜ | Switch image storage on | Create a public bucket in Supabase and add `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` to `.env`, then upload one picture from the panel to confirm. Not yet checked against real Supabase Storage. |
| ⬜ | Smaller image sizes (thumbnails) | Pictures are served as uploaded. Resize on upload or use the storage provider's transforms when the customer app needs it. |
| ✅ | Store listings (price, availability per store/hub) | Migration `004_store_listings.sql`, `src/modules/listing/`. Price and MRP in paise; price never above MRP. Hubs default to `tracked` stock, partner stores to `untracked` (marked available by hand). Vendors edit their own stores' listings. `isSellable` says whether customers can buy it. |
| ⬜ | Searchable pack-size picker in the panel | The listing form loads the first 100 pack sizes; `GET /admin/variants?search=` is ready for a search box. |
| ✅ | Inventory balances and stock movements | Migration `005_inventory.sql`, `src/modules/inventory/`. Per store and pack size, for `tracked` listings only. Every change is a row in `stock_movements` (actor, reason, reference, balance after); rows cannot be edited or deleted. Database checks keep `on_hand ≥ reserved ≥ 0`. `inventory.service.recordMovement` locks the balance row and is what reservations will use. Tracked listings sell only while stock is free. Optional low-stock level per listing. |
| ✅ | Inventory screen in the panel | Inventory page: counted stock (with in / low / out of stock filter) and all stock movements. Listing edit page: stock figures, "Save entry" form (received, count, damaged, expired, returned, correction) and history. Stock column on listings; Stock mode and low-stock level on the listing form. Backend added `inStock` filter on listings and `search` on stock movements. |
| ✅ | Stock reservations | Placing a checkout holds counted stock per line (`reservation` movement + `stock_reservations` row), in a fixed store/pack order so two checkouts never deadlock; cancelling gives it back (`reservation_release`). Row locks and database checks stop overselling; the test reserves the last pack for two customers one after the other (a true two-connection race cannot run inside the rolled-back test database). |
| 🟡 | Stock hold expiry and sale deduction | **Sale deduction done (provisional):** held stock becomes a `sale_deduction` and the reservation closes as `consumed` when the rider confirms delivery with the code. Chosen because it is the one moment the goods have certainly left; move it in `delivery.service.deliver` if the owner prefers handover to the rider. **Hold expiry** for orders never confirmed is still business policy (docs 05/03) and not coded. |
| ✅ | Category tree admin (create, rename, move, reorder, switch off) | `src/modules/category/`, `/admin/categories`. Two levels; cannot switch off while it has active products or subcategories. |
| ✅ | Customer catalogue (shop-first browse) | `src/modules/catalogue/`: `GET /stores?zoneId=`, `GET /stores/:id`, `GET /stores/:id/products`, `GET /search?q=&zoneId=` (D-026). Shops with nothing on the shelf are hidden. Replaces the old public store list. Shop order still pending D-027 (one place: `STORE_ORDER` in `catalogue.repository.js`). |

## Phase 3 onwards

| Status | Phase | Notes |
|---|---|---|
| ✅ | 3 Customer commerce: cart, checkout quote, orders | Migration `007_cart_checkout_orders.sql`; `src/modules/cart/`, `src/modules/order/`. Multi-shop cart (D-029, up to `MAX_SHOPS_PER_CHECKOUT`, default 4) → one checkout (address copy, one delivery fee, payment) → one order per shop with price-copied items and status history. Quote lists blockers; placing rechecks everything in one transaction, checks the expected total (`PRICE_CHANGED`) and is safe to repeat (`idempotencyKey`). Admin order list, detail and cancel. **Ordering stays off** until `ORDER_PAYMENT_METHODS` and `DELIVERY_FEE_PAISE` are set (D-013, D-017, D-019). Tests: `test/checkout.db.test.js`. |
| ✅ | Orders screen in the panel | `/admin/orders` list, detail and cancellation are connected. The dashboard now shows orders awaiting confirmation and orders in progress. |
| ⬜ | Vendor quick price/availability update | Vegetable prices change daily; the vendor app needs a fast list to edit price and mark items available. `PATCH /vendor/listings/:id` already supports it. |
| ✅ | 4 Vendor operations: order queue, accept/reject, ready | `/vendor/orders` lists and fetches only active vendors' own store orders. Vendors accept (`confirmed`), start preparing, mark ready for pickup and reject pending orders with a reason. Every transition is audited; rejection releases held stock without affecting other shops in the checkout. Response-window automation remains pending until the business policy is chosen. |
| ⬜ | 5 Payments | Provider pending (⛔ D-019). |
| 🟡 | 6 Delivery: dispatch, assignments, proof | Migration `008_delivery_tasks.sql` creates one task per checkout and an ordered pickup stop per shop. Admin can assign/reassign only after all shops are ready and only to active, online riders in the service area. Riders can list, accept, reject and confirm each pickup; after the final stop every store order is `out_for_delivery`. Migration `009_delivery_proof.sql` + `POST /delivery/tasks/:id/deliver`: the rider enters the customer's delivery code (static for now), wrong codes lock the task, and success delivers every store order and records the stock sale. Tests: `test/delivery.db.test.js`. **Still open:** real per-order code, failed-delivery outcomes. |
| ⬜ | 7 Admin finance: COD, ledgers, settlements, support, reports | Commission, payout, COD rules pending (⛔ D-012, D-015, D-017). |
| ⬜ | 8 Pilot readiness | Security review, backups, load test. |

## Open business decisions that block code

D-012 commission · D-013 delivery fee · D-014 minimum order · D-015 payout cycle ·
D-016 rider earnings · D-017 COD policy · D-018 cancellation/refund · D-019 payment
provider · D-020 OTP/SMS provider · D-021 village schedule · D-027 shop order ·
D-028 loose produce weight. Until decided, code uses
configuration with a safe disabled default and never hard-codes a value.

Other operational decisions still needed (not yet in the decision register):
delivery failure outcomes, vendor response window, and stock-hold expiry. Decided 2026-12-07:
proof of delivery is a customer OTP (static placeholder for now); sale deduction at confirmed
delivery is a provisional default.
