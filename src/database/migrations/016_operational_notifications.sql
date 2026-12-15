CREATE TABLE app_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('vendor_order_created', 'rider_assignment')),
  entity_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX app_notifications_inbox_idx ON app_notifications (user_id, kind, created_at DESC, id DESC);

CREATE TABLE push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT NOT NULL UNIQUE,
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  disabled_at TIMESTAMPTZ
);
CREATE INDEX push_devices_session_idx ON push_devices (session_id);

CREATE TABLE push_deliveries (
  notification_id UUID NOT NULL REFERENCES app_notifications(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'receipt_pending', 'provider_accepted', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  claim_id UUID,
  ticket_id TEXT,
  submitted_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (notification_id, device_id)
);
CREATE INDEX push_deliveries_work_idx ON push_deliveries (available_at)
  WHERE status IN ('queued', 'receipt_pending');
CREATE INDEX push_deliveries_updated_idx ON push_deliveries (updated_at);

-- These tables serve Express only. Keep hosted database API roles out by default.
ALTER TABLE app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_deliveries ENABLE ROW LEVEL SECURITY;
