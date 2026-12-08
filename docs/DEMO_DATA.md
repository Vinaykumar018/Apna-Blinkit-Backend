# Development demo data

Use the demo seeder to populate the Admin panel and customer/vendor/rider API flows with sample Bilhaur data.

## Run it

1. Confirm `backend/.env` points to the development database. Never run this seeder with production credentials.
2. Set `NODE_ENV=development` and `DEMO_SEED_PASSWORD` in `backend/.env`. The password must be 8–72 UTF-8 bytes.
3. Run `npm run seed:demo` from `backend/`.

The seeder is repeatable. It creates or completes its named demo records and does not delete existing data. It resets the passwords of its demo accounts to the configured `DEMO_SEED_PASSWORD` on each run. It refuses to run in production.

## Included sample records

- Bilhaur is enabled for the demo, with two active demo wards.
- Four active partner vendors and stores: general grocery, vegetables, dairy/daily needs, and value mart. They serve both demo wards and have weekly opening hours.
- 25 central product records with descriptions, brands, Hindi/English search aliases, 30 pack variants, and store-specific sample prices and MRP.
- Active listings across shops; some are tracked and have opening stock movements so the inventory screen has balances and history. Other partner listings remain untracked.
- One customer with a default Bilhaur address, and one active demo rider profile.
- No orders, delivery fee, minimum order, payment policy, commission, or tax code are seeded. Sample prices and quantities are development fixtures, not approved shop prices or business policy.
- Images are not seeded. Product/category image upload is available, but the real storage driver and bucket must be configured before uploaded images can persist.

## Demo sign-ins

All accounts use the password configured in `DEMO_SEED_PASSWORD`:

| Role | Email |
|---|---|
| Vendor — general store | `demo.general@vendors.example.test` |
| Vendor — vegetables | `demo.sabzi@vendors.example.test` |
| Vendor — dairy | `demo.dairy@vendors.example.test` |
| Vendor — value mart | `demo.mart@vendors.example.test` |
| Customer | `demo.customer@example.test` |
| Rider | `demo.rider@example.test` |

Demo phones are stored in normalized `+91` format. These are reserved sample identities; don't use them for real customers.
