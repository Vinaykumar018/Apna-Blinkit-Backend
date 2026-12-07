-- Stock counts for store listings whose stock_mode is 'tracked'
-- (docs 01_BUSINESS_OPERATIONS/02_CATALOGUE_AND_INVENTORY_OPERATIONS §4–5,
-- 03_DATABASE_DESIGN §4). Quantities are whole packs of the listed pack size.

-- When stock is low enough to warn about. NULL = no warning (no value is assumed).
ALTER TABLE store_listings
  ADD COLUMN low_stock_threshold INTEGER CHECK (low_stock_threshold >= 0);

-- One balance per stock location (store) and pack size (SKU).
CREATE TABLE inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  variant_id UUID NOT NULL,
  -- Physically in the store.
  on_hand INTEGER NOT NULL DEFAULT 0,
  -- Held for orders that are not yet handed over (Phase 3 reservations).
  reserved INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, variant_id),
  FOREIGN KEY (store_id, variant_id) REFERENCES store_listings (store_id, variant_id) ON DELETE RESTRICT,
  -- The invariant: stock never goes negative and never less than what is reserved.
  CONSTRAINT inventory_balances_on_hand_not_negative CHECK (on_hand >= 0),
  CONSTRAINT inventory_balances_reserved_not_negative CHECK (reserved >= 0),
  CONSTRAINT inventory_balances_reserved_within_on_hand CHECK (reserved <= on_hand)
);
CREATE TRIGGER inventory_balances_updated_at BEFORE UPDATE ON inventory_balances
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every change to a balance is one movement row. Rows are never edited or deleted.
CREATE TABLE stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  variant_id UUID NOT NULL,
  movement_type VARCHAR(30) NOT NULL CHECK (movement_type IN (
    'opening_balance', 'purchase_receipt', 'sale_deduction', 'reservation',
    'reservation_release', 'return_restock', 'damage', 'expiry_wastage',
    'transfer_in', 'transfer_out', 'manual_adjustment', 'stock_count'
  )),
  on_hand_change INTEGER NOT NULL DEFAULT 0,
  reserved_change INTEGER NOT NULL DEFAULT 0,
  on_hand_after INTEGER NOT NULL,
  reserved_after INTEGER NOT NULL,
  reason TEXT,
  -- What caused it: an order, a purchase, a manual entry …
  reference_type VARCHAR(30),
  reference_id UUID,
  -- Free text such as a supplier bill number.
  reference_text VARCHAR(100),
  actor_id UUID REFERENCES users (id) ON DELETE SET NULL,
  -- clock_timestamp(): movements made in one transaction still keep their order.
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (store_id, variant_id) REFERENCES store_listings (store_id, variant_id) ON DELETE RESTRICT,
  -- A physical count may confirm the balance without changing it.
  CONSTRAINT stock_movements_changes_something CHECK (
    on_hand_change <> 0 OR reserved_change <> 0 OR movement_type = 'stock_count'
  )
);
CREATE INDEX stock_movements_location_idx ON stock_movements (store_id, variant_id, created_at DESC);
CREATE INDEX stock_movements_reference_idx ON stock_movements (reference_type, reference_id)
  WHERE reference_id IS NOT NULL;

CREATE FUNCTION stock_movements_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements rows cannot be changed or deleted; record a new movement';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER stock_movements_no_update BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movements_append_only();
