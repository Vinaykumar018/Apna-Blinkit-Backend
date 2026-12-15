-- A cancelled shop remains in the stop history but is no longer a pickup.
ALTER TABLE delivery_stops DROP CONSTRAINT delivery_stops_status_check;
ALTER TABLE delivery_stops ADD CONSTRAINT delivery_stops_status_check
  CHECK (status IN ('pending', 'picked_up', 'cancelled'));

ALTER TABLE delivery_tasks DROP CONSTRAINT delivery_task_assignment;
ALTER TABLE delivery_tasks ADD CONSTRAINT delivery_task_assignment CHECK (
  (status = 'unassigned' AND rider_id IS NULL)
  OR status = 'cancelled'
  OR (status <> 'unassigned' AND rider_id IS NOT NULL)
);

UPDATE delivery_stops ds
SET status = 'cancelled'
FROM orders o
WHERE o.id = ds.order_id AND o.status = 'cancelled';

UPDATE delivery_tasks dt
SET status = 'cancelled', completed_at = NOW()
WHERE dt.status IN ('unassigned', 'assigned', 'accepted', 'picking_up')
  AND NOT EXISTS (SELECT 1 FROM delivery_stops ds WHERE ds.task_id = dt.id AND ds.status <> 'cancelled');

-- Resume existing tasks blocked after the last uncollected shop was cancelled.
WITH resumed AS (
  UPDATE delivery_tasks dt
  SET status = 'out_for_delivery', pickup_completed_at = NOW()
  WHERE dt.status = 'picking_up'
    AND NOT EXISTS (SELECT 1 FROM delivery_stops ds WHERE ds.task_id = dt.id AND ds.status = 'pending')
  RETURNING dt.id, dt.rider_id
), advanced AS (
  UPDATE orders o
  SET status = 'out_for_delivery'
  FROM delivery_stops ds JOIN resumed r ON r.id = ds.task_id
  WHERE o.id = ds.order_id AND ds.status = 'picked_up' AND o.status = 'ready_for_pickup'
  RETURNING o.id, r.rider_id
)
INSERT INTO order_status_history (order_id, from_status, to_status, actor_id, reason)
SELECT id, 'ready_for_pickup', 'out_for_delivery', rider_id, 'All remaining checkout shops collected'
FROM advanced;

-- Preserve the placed quote. Apply the booked flat fee once to the remaining basket.
CREATE VIEW checkout_current_totals AS
SELECT ck.id AS checkout_id,
       balance.items_paise AS current_items_total_paise,
       CASE WHEN balance.items_paise > 0 THEN ck.delivery_fee_paise ELSE 0 END AS current_delivery_fee_paise,
       balance.items_paise + CASE WHEN balance.items_paise > 0 THEN ck.delivery_fee_paise ELSE 0 END AS current_total_paise
FROM checkouts ck
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(o.items_total_paise), 0)::int AS items_paise
  FROM orders o
  WHERE o.checkout_id = ck.id AND o.status <> 'cancelled'
) balance;
