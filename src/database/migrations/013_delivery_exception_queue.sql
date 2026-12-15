-- Operational reports retain their own history without changing order or payment status.
CREATE TABLE delivery_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES delivery_tasks (id) ON DELETE RESTRICT,
  client_report_id UUID NOT NULL,
  reported_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  task_status_at_report VARCHAR(30) NOT NULL
    CHECK (task_status_at_report IN ('accepted', 'picking_up', 'out_for_delivery')),
  reason VARCHAR(40) NOT NULL CHECK (reason IN (
    'customer_unreachable', 'incorrect_address', 'customer_refused', 'rider_vehicle_issue',
    'store_handover_delay', 'product_damaged', 'payment_discrepancy'
  )),
  notes VARCHAR(500),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  resolution VARCHAR(30) CHECK (resolution IN ('resume', 'task_cancelled')),
  resolution_note VARCHAR(500),
  resolved_by UUID REFERENCES users (id) ON DELETE RESTRICT,
  resolved_at TIMESTAMPTZ,
  UNIQUE (task_id, client_report_id),
  CHECK (
    (resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL AND resolution_note IS NULL)
    OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution IS NOT NULL AND resolution_note IS NOT NULL)
  )
);

CREATE UNIQUE INDEX delivery_exceptions_one_open_per_task
  ON delivery_exceptions (task_id) WHERE resolved_at IS NULL;
CREATE INDEX delivery_exceptions_queue_idx ON delivery_exceptions (reported_at DESC, id DESC);
