CREATE INDEX orders_unaccepted_expiry_idx ON orders (created_at, id)
  WHERE status = 'pending_confirmation';

ALTER TABLE delivery_exceptions DROP CONSTRAINT delivery_exceptions_resolution_check;
ALTER TABLE delivery_exceptions ADD CONSTRAINT delivery_exceptions_resolution_check
  CHECK (resolution IN ('resume', 'task_cancelled', 'returned'));

CREATE TABLE delivery_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL UNIQUE REFERENCES delivery_tasks (id) ON DELETE RESTRICT,
  exception_id UUID NOT NULL UNIQUE REFERENCES delivery_exceptions (id) ON DELETE RESTRICT,
  inspected_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  note VARCHAR(500) NOT NULL,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE delivery_return_items (
  return_id UUID NOT NULL REFERENCES delivery_returns (id) ON DELETE RESTRICT,
  order_item_id UUID NOT NULL REFERENCES order_items (id) ON DELETE RESTRICT,
  sellable_quantity INTEGER NOT NULL CHECK (sellable_quantity >= 0),
  damaged_quantity INTEGER NOT NULL CHECK (damaged_quantity >= 0),
  missing_quantity INTEGER NOT NULL CHECK (missing_quantity >= 0),
  PRIMARY KEY (return_id, order_item_id),
  CHECK (sellable_quantity + damaged_quantity + missing_quantity > 0)
);

-- Observation only. This records what was collected before the failure, not a settlement or refund.
CREATE TABLE delivery_cod_observations (
  task_id UUID PRIMARY KEY REFERENCES delivery_tasks (id) ON DELETE RESTRICT,
  exception_id UUID NOT NULL REFERENCES delivery_exceptions (id) ON DELETE RESTRICT,
  amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
  note VARCHAR(500) NOT NULL,
  recorded_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE VIEW checkout_current_totals AS
SELECT ck.id AS checkout_id,
       balance.items_paise AS current_items_total_paise,
       CASE WHEN balance.items_paise > 0 THEN ck.delivery_fee_paise ELSE 0 END AS current_delivery_fee_paise,
       balance.items_paise + CASE WHEN balance.items_paise > 0 THEN ck.delivery_fee_paise ELSE 0 END AS current_total_paise
FROM checkouts ck
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(o.items_total_paise), 0)::int AS items_paise
  FROM orders o
  WHERE o.checkout_id = ck.id AND o.status NOT IN ('cancelled', 'delivery_failed')
) balance;
