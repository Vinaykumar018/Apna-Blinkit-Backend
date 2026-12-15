ALTER TABLE order_items
  ADD COLUMN picked_quantity INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN packed_quantity INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT order_item_packing_quantities CHECK (
    packed_quantity >= 0 AND packed_quantity <= picked_quantity AND picked_quantity <= quantity
  );

ALTER TABLE delivery_stops
  ADD COLUMN pickup_nonce UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN pickup_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (pickup_failed_attempts >= 0),
  ADD COLUMN pickup_locked_until TIMESTAMPTZ,
  ADD COLUMN pickup_verified_at TIMESTAMPTZ;
