-- Phase 4 vendor operations: store reviews, support tickets & replies,
-- store staff members, notification read timestamps, and user app preferences.

CREATE TABLE IF NOT EXISTS store_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders (id) ON DELETE SET NULL,
  customer_id UUID REFERENCES users (id) ON DELETE SET NULL,
  customer_name VARCHAR(120) NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  vendor_reply TEXT,
  replied_at TIMESTAMPTZ,
  replied_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id)
);

CREATE INDEX IF NOT EXISTS store_reviews_store_idx
  ON store_reviews (store_id, created_at DESC);

DROP TRIGGER IF EXISTS store_reviews_updated_at ON store_reviews;
CREATE TRIGGER store_reviews_updated_at BEFORE UPDATE ON store_reviews
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS vendor_support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code VARCHAR(24) NOT NULL UNIQUE,
  vendor_id UUID NOT NULL REFERENCES vendors (id) ON DELETE CASCADE,
  store_id UUID REFERENCES stores (id) ON DELETE SET NULL,
  category VARCHAR(40) NOT NULL
    CHECK (category IN ('Order', 'Product', 'Settlement', 'Store', 'Other')),
  reference_text VARCHAR(160),
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  created_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vendor_support_tickets_vendor_idx
  ON vendor_support_tickets (vendor_id, created_at DESC);

DROP TRIGGER IF EXISTS vendor_support_tickets_updated_at ON vendor_support_tickets;
CREATE TRIGGER vendor_support_tickets_updated_at BEFORE UPDATE ON vendor_support_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS vendor_support_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES vendor_support_tickets (id) ON DELETE CASCADE,
  author_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  author_role VARCHAR(30) NOT NULL DEFAULT 'vendor',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vendor_support_replies_ticket_idx
  ON vendor_support_replies (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS store_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL REFERENCES vendors (id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  access_level VARCHAR(40) NOT NULL DEFAULT 'orders_and_products'
    CHECK (access_level IN ('orders_and_products', 'orders_only')),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  added_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, phone)
);

CREATE INDEX IF NOT EXISTS store_staff_store_idx
  ON store_staff (store_id, created_at DESC);

DROP TRIGGER IF EXISTS store_staff_updated_at ON store_staff;
CREATE TRIGGER store_staff_updated_at BEFORE UPDATE ON store_staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE app_notifications
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(20) NOT NULL DEFAULT 'English',
  ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE;
