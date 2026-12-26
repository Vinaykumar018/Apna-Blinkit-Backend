# Rider and Vendor roadmap tracker

Last updated 2026-12-26. Scope covers the existing API, the three app workflows, the admin panel used for operations, and the work needed for the Bilhaur pilot and wider roadmap.

## Progress

Each row counts as one deliverable. Counts reflect checked-in implementation and evidence, and do not estimate effort or launch readiness.

**12 of 23 deliverables complete or implemented (52%).** All three baseline deliverables are complete. Nine backend deliverables are implemented, five remain open, A3 is in progress, and five have outstanding decisions.

| ID | Phase | Deliverable | Status | Evidence or completion condition |
|---|---|---|---|---|
| B1 | Baseline | Route and role audit | Complete | 64 app/shared operations mapped against OpenAPI, including packing, handover, and rider exception reporting. |
| B2 | Baseline | Postman collection, environment, and walkthrough | Complete | Three app folders and the supporting admin flow, with a generated coverage check. |
| B3 | Baseline | Database-backed baseline | Complete | API and database suites ran on a disposable instance. Newman verified the successful delivery flow and reproduced the partial-rejection blocker. |
| V1 | Vendor | Account, approval, store access, and intake toggle | Implemented | Registration/profile, admin approval, own stores, and pause/resume exist. SMS and expanded onboarding are tracked under H5. |
| V2 | Vendor | Order queue and basic fulfilment | Implemented | Own-store list/detail and accept, reject, prepare, ready transitions with audit history. |
| V3 | Vendor | Listings and tracked inventory ledger | Implemented | Price/availability, stock movements, low thresholds, and reservations. |
| R1 | Rider | Account, approval, and availability | Implemented | Role-scoped sign-in, rider profile, town assignment, and online/offline. |
| R2 | Rider | Manual dispatch and proof of delivery | Implemented | Admin assignment, rider acceptance, multi-stop pickup, delivery OTP, proof, and stock deduction. |
| H1 | Hardening | Partial rejection and cancellation | Implemented | Migration 011 and checkout integration tests. Remaining shops dispatch and deliver, cancelled stops are skipped, and the COD amount reflects the remaining basket. The flat fee is applied once for a partial cancellation and zero for a full cancellation. |
| H2 | Hardening | Picking, packing, and verified pickup | Implemented | Migration 012, vendor line-level counts and readiness checks, and a separate one-time vendor handover code for each rider pickup stop. |
| H3 | Hardening | Exceptions, returns, and stock expiry | Implemented | Migration 013 adds reporting and audited resume. Migration 014 adds a configurable 15-minute COD acceptance deadline, admin return inspection, stock releases or write-offs, and separate observed COD records. |
| H4 | Hardening | Dispatch recovery and rider eligibility | Implemented | Migration 015 adds recovery history and an indexed queue for unaccepted assignments. Manual recovery is limited to assigned, untouched tasks after the five-minute window. One-active-checkout rider capacity is serialized under a rider row lock at assignment and acceptance. Admin UI and Postman docs are connected. |
| H5 | Hardening | Onboarding and permissions | Decision needed | Choose SMS provider and required documents. Define staff permissions, document access, and vendor/rider profile checks for launch. |
| A1 | App integration | Vendor App | Open | Vendor can sign in and complete stock, picking, packing, and handover from a device. |
| A2 | App integration | Rider App | Open | Rider can accept, navigate, verify handover, deliver, and report exceptions from a device. |
| A3 | App integration | Notifications and operational admin view | In progress | Admin exception and recovery tools, delay counts, push status, and vendor/rider inbox APIs are connected. The backend Expo worker supports retries and receipt checks. Mobile token registration, foreground refresh, and real device delivery verification remain. |
| F1 | Finance | COD collection and reconciliation | Decision needed | Agree COD collection, handover, discrepancy, cancellation, and refund rules. Prove an auditable cash cycle with no database edits. |
| F2 | Finance | Online payment and refunds | Decision needed | Select a provider and implement payment verification, replay protection, and refunds. |
| F3 | Finance | Vendor and rider earnings and settlements | Decision needed | Confirm commission, rider rates, payout schedule, and ledger rules before displaying amounts due. |
| P1 | Pilot | Bilhaur operating rehearsal | Open | Pass the readiness scenarios, validate store hours and tracked stock, and rehearse failure recovery and backup restore. |
| E1 | Expansion | Shifts, offline sync, and location | Open | Define location policy and permitted replay actions. Add shift and active-delivery tracking. |
| E2 | Expansion | Scheduled village routes | Decision needed | Agree days, cutoffs, capacity, and return rules. Add slot booking and manifests. |
| E3 | Expansion | Automation and scaling | In progress | Automatic rider assignment is implemented behind `AUTO_DISPATCH` (D-035): longest-idle free rider, lapsed assignments move to the next rider, riders with a closed app are skipped. Route optimisation and POS integrations remain open. |

**Status meaning.** Complete means the baseline deliverable is finished. Implemented means the existing backend has the named feature. In progress means work has begun. Open means implementation remains. Decision needed means a business rule or provider choice is outstanding.

**Scope assumptions.** Bilhaur starts with partner shops. A checkout may contain one store order per shop, with one rider and several pickup stops. Keep the customer APIs compatible and use the existing Express service and PostgreSQL schema. Confirm the Vendor and Rider mobile stack before scaffolding. The customer app present in the workspace uses Expo and React Native. See the [decision register](../../docs/00_PROJECT_FOUNDATION/02_DECISION_REGISTER.md).

## Verification and handoff

| Scenario | Current result | Next evidence |
|---|---|---|
| App route and auth contracts | Verified with the backend’s database-free tests and the Postman coverage check. | Keep the check in CI. |
| Standard checkout and rider delivery | Passed in Newman and the database suite using the per-checkout OTP. | Repeat in staging before app sign-off. |
| Vendor rejection with a second ready shop | Database tests verify assignment succeeds after rejection, the second shop delivers, and customer and rider APIs show recalculated totals. | Repeat in staging before app sign-off. |
| Wrong rider, duplicate completion, stock race | Passed in the database suite. | Keep these in CI. |
| Wrong parcel, wrong rider and repeated pickup | Covered by packing and delivery integration tests. Multi-shop delivery requires verified pickup at each remaining stop. | Repeat in staging before app sign-off. |
| Unreachable customer and delivery pause | Integration-tested with ownership, report replay, admin resume, and stable stock and COD while paused. Physical return inspection and separate COD observations are also tested. | Rehearse with operations during the pilot; cash reconciliation is F1. |
| Vendor acceptance timeout | Verified an overdue pending shop releases only its own hold and the accepted shop can continue. | Review acceptance times and expiry rate during the pilot. |
| App restart, push outage, offline sync | Backend inbox works with push disabled. A simulated temporary provider failure retries and a simulated receipt updates admin status. | Connect refresh on app foreground and verify real push and offline recovery on devices. |

## Work log

- **2026-12-15** — Completed the [Postman collection and walkthrough](postman/README.md). Coverage check passed for 61 app/shared operations plus 9 admin operations.
- **2026-12-15** — Database-free run passed 40 tests. The database suite passed 106 tests on a disposable local PostgreSQL instance. Newman passed 38 requests and 80 assertions across successful delivery and partial rejection. The negative assignment result is the expected baseline for the known bug.
- **2026-12-15** — Implemented H1. The original quote stays available for audit. Checkout and dispatch responses expose the recalculated fee and COD amount. All 107 database tests passed, including partial, full, and late cancellation. The migration repaired the pre-existing checkout reproduced in the baseline, and the updated Newman run passed 42 requests and 90 assertions, delivering the remaining shop's order.
- **2026-12-15** — Implemented H2 and applied migration 012 to the disposable test database. All 108 database tests and 40 database-free tests passed. The Postman coverage check passed for 63 app/shared and 9 admin operations. Newman passed 48 requests and 102 assertions across ordinary delivery and partial cancellation, including packing and verified handover.
- **2026-12-15** — Applied migrations 011 and 012 to the configured Supabase development database. All migrations reported as applied, and the restarted API returned HTTP 200 from both health endpoints.
- **2026-12-15** — Added rider exception reporting, admin review and resume, and audited report history. Verified 109 database tests, 40 database-free tests, and 112 Newman assertions across 52 requests. Applied migration 013 to the Supabase development database. The collection now covers 64 app/shared operations and 11 admin operations.
- **2026-12-15** — Completed H3 with physical returns and unaccepted COD order expiry. Passed 111 database tests, 40 database-free tests, and 120 Newman assertions across 56 requests. Applied migration 014 to the Supabase development database with a 15-minute acceptance window. The collection covers 64 app/shared operations and 15 admin operations.

- **2026-12-15** — Connected H3 operations to the admin UI, including the exception queue and return/cash review actions. TypeScript and ESLint checks pass. A3 remains in progress for notifications and delay metrics.
- **2026-12-15** — Implemented H4. Migration 015 is applied to the development database. All 112 database tests and 40 database-free tests passed; Postman coverage check passed for 64 app/shared and 17 admin operations. The admin recovery page and rider-capacity indicators passed TypeScript and ESLint checks. Newman was not run.

- **2026-12-15** — Implemented the A3 backend and admin operations. Migration 016 passed on a disposable PostgreSQL instance and was applied to the development database. All 114 database tests and 40 database-free tests passed, including inbox isolation, stale alert skipping, and simulated push retry and receipt handling. Admin production build and ESLint passed. Postman covers 67 app/shared and 19 admin operations. The development API health check and dashboard queries passed in a separate process.

- **2026-12-26** — Connected vendor and rider self-service data to the admin panel. New admin routes (no migration): support requests from both apps with replies and status, vendor product requests with approve/reject, vendor and rider payout requests marked paid or failed, rider COD deposits verified, and store reviews. Admin vendor and rider records now return onboarding document links, and the dashboard counts the new queues. Every action is audited. The panel's Support, Payouts and COD screens now use live data, and new Product Requests, Store Offers and Store Reviews screens were added. Payout amounts and COD rules still follow open decisions D-012, D-015, D-016 and D-017. Verified 40 database-free tests, the Postman and OpenAPI checks, an end-to-end run against the development database, and admin TypeScript and ESLint.

Next, connect the Rider App to assigned tasks and notifications, then verify device registration, push delivery, and app refresh with the Rider and Vendor apps.
