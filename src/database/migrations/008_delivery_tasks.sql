-- Delivery tasks group every shop in one checkout under one rider (D-030).
-- Vendor order state remains separate from the rider's delivery state.

CREATE TABLE delivery_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id UUID NOT NULL UNIQUE REFERENCES checkouts (id) ON DELETE RESTRICT,
  rider_id UUID REFERENCES users (id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL DEFAULT 'unassigned' CHECK (status IN (
    'unassigned', 'assigned', 'accepted', 'picking_up', 'out_for_delivery',
    'delivered', 'failed', 'cancelled'
  )),
  assigned_by UUID REFERENCES users (id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  pickup_completed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_task_assignment CHECK (
    (status = 'unassigned' AND rider_id IS NULL) OR
    (status <> 'unassigned' AND rider_id IS NOT NULL)
  )
);
CREATE INDEX delivery_tasks_rider_status_idx ON delivery_tasks (rider_id, status, created_at DESC);
CREATE INDEX delivery_tasks_status_idx ON delivery_tasks (status, created_at);
CREATE TRIGGER delivery_tasks_updated_at BEFORE UPDATE ON delivery_tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE delivery_stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES delivery_tasks (id) ON DELETE CASCADE,
  order_id UUID NOT NULL UNIQUE REFERENCES orders (id) ON DELETE RESTRICT,
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE RESTRICT,
  -- Copied at task creation so later store edits do not rewrite pickup directions.
  store_name VARCHAR(160) NOT NULL,
  pickup_address TEXT NOT NULL,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  stop_order INTEGER NOT NULL CHECK (stop_order > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'picked_up')),
  picked_up_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, stop_order)
);
CREATE INDEX delivery_stops_task_idx ON delivery_stops (task_id, stop_order);

-- Assignment changes are append-only: reassignment never erases the original actor or reason.
CREATE TABLE delivery_assignment_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES delivery_tasks (id) ON DELETE CASCADE,
  rider_id UUID REFERENCES users (id) ON DELETE SET NULL,
  previous_rider_id UUID REFERENCES users (id) ON DELETE SET NULL,
  actor_id UUID REFERENCES users (id) ON DELETE SET NULL,
  action VARCHAR(30) NOT NULL CHECK (action IN ('assigned', 'reassigned', 'accepted', 'rejected')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX delivery_assignment_history_task_idx
  ON delivery_assignment_history (task_id, created_at);
