-- Cart, checkout and orders (Phase 3). Docs: 05_WORKFLOWS_AND_POLICIES/01_ORDER_LIFECYCLE,
-- 03_STOCK_RESERVATION_AND_CANCELLATION, 03_DATABASE_DESIGN §5 (order snapshots).
-- D-029: one cart and one payment may cover several shops; a checkout holds one
-- order per store, so vendor work, stock, payouts and refunds stay per store order.
-- Money is integer paise.

-- ---------------------------------------------------------------- cart
-- One cart per customer. Items point at store listings, so the cart is grouped by store.
CREATE TABLE carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TRIGGER carts_updated_at BEFORE UPDATE ON carts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE cart_items (
  cart_id UUID NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES store_listings (id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (cart_id, listing_id)
);

-- ---------------------------------------------------------------- checkout
-- What the customer paid for in one go: the delivery address, totals and payment.
CREATE TABLE checkouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_number VARCHAR(20) NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- A repeated tap or retry with the same key returns the same checkout.
  idempotency_key VARCHAR(100) NOT NULL,
  -- Delivery address, copied so later edits do not change the order.
  address_id UUID REFERENCES customer_addresses (id) ON DELETE SET NULL,
  zone_id UUID NOT NULL REFERENCES zones (id) ON DELETE RESTRICT,
  recipient_name VARCHAR(120) NOT NULL,
  recipient_phone VARCHAR(20) NOT NULL,
  address_line TEXT NOT NULL,
  landmark VARCHAR(200),
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  items_total_paise INTEGER NOT NULL CHECK (items_total_paise > 0),
  -- One delivery fee for the whole checkout (D-030); the amount is D-013.
  delivery_fee_paise INTEGER NOT NULL CHECK (delivery_fee_paise >= 0),
  total_paise INTEGER NOT NULL,
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('cod', 'online')),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'authorized', 'paid', 'partially_refunded', 'refunded', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, idempotency_key),
  CONSTRAINT checkouts_total_adds_up CHECK (total_paise = items_total_paise + delivery_fee_paise)
);
CREATE INDEX checkouts_customer_idx ON checkouts (customer_id, created_at DESC);
CREATE TRIGGER checkouts_updated_at BEFORE UPDATE ON checkouts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- orders
-- One store's part of a checkout.
CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(20) NOT NULL UNIQUE,
  checkout_id UUID NOT NULL REFERENCES checkouts (id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE RESTRICT,
  -- Store name at the time of the order.
  store_name VARCHAR(160) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending_confirmation' CHECK (status IN (
    'pending_confirmation', 'confirmed', 'preparing', 'ready_for_pickup',
    'out_for_delivery', 'delivered', 'cancelled', 'delivery_failed'
  )),
  items_total_paise INTEGER NOT NULL CHECK (items_total_paise > 0),
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (checkout_id, store_id)
);
CREATE INDEX orders_store_status_idx ON orders (store_id, status, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status, created_at DESC);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- What was bought, copied at placement (docs §5): catalogue edits never change it.
CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  listing_id UUID REFERENCES store_listings (id) ON DELETE SET NULL,
  variant_id UUID NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  product_name VARCHAR(160) NOT NULL,
  variant_name VARCHAR(80) NOT NULL,
  sku VARCHAR(40) NOT NULL,
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
  mrp_paise INTEGER,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_paise INTEGER NOT NULL,
  -- Whether stock was held for this line (tracked listing).
  stock_held BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT order_items_line_total CHECK (line_total_paise = unit_price_paise * quantity)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

-- Every status change: who, when, from what, to what and why.
CREATE TABLE order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  from_status VARCHAR(30),
  to_status VARCHAR(30) NOT NULL,
  actor_id UUID REFERENCES users (id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id, created_at);

-- ---------------------------------------------------------------- stock holds
-- Stock held for an order line of a tracked listing. The balance itself changes
-- through stock_movements ('reservation', 'reservation_release', 'sale_deduction').
-- How long a hold lasts and when it becomes a sale are business policy (docs 05/03),
-- so a hold stays until the order is cancelled or handed over.
CREATE TABLE stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  store_id UUID NOT NULL,
  variant_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'consumed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  FOREIGN KEY (store_id, variant_id) REFERENCES store_listings (store_id, variant_id) ON DELETE RESTRICT,
  UNIQUE (order_id, store_id, variant_id)
);
CREATE INDEX stock_reservations_open_idx ON stock_reservations (store_id, variant_id) WHERE status = 'held';
