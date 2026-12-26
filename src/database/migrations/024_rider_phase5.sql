-- Phase 5 delivery partner operations: vehicle & bank verification metadata,
-- rider settlements, COD deposits, and support tickets.

ALTER TABLE delivery_partners
  ADD COLUMN IF NOT EXISTS vehicle_model VARCHAR(80),
  ADD COLUMN IF NOT EXISTS vehicle_color VARCHAR(40),
  ADD COLUMN IF NOT EXISTS bank_verified BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE delivery_partners
SET
  bank_account_holder = COALESCE(bank_account_holder, (SELECT u.name FROM users u WHERE u.id = delivery_partners.user_id)),
  bank_verified = CASE
    WHEN status = 'active' AND bank_account_number IS NOT NULL AND ifsc_code IS NOT NULL THEN TRUE
    ELSE bank_verified
  END;

CREATE TABLE IF NOT EXISTS rider_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_code VARCHAR(24) NOT NULL UNIQUE,
  rider_id UUID NOT NULL REFERENCES delivery_partners (user_id) ON DELETE RESTRICT,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed', 'failed')),
  bank_account_last4 VARCHAR(4) NOT NULL,
  ifsc_code VARCHAR(15) NOT NULL,
  bank_name VARCHAR(120),
  holder_name VARCHAR(120),
  failure_reason TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rider_settlements_rider_idx
  ON rider_settlements (rider_id, requested_at DESC);

DROP TRIGGER IF EXISTS rider_settlements_updated_at ON rider_settlements;
CREATE TRIGGER rider_settlements_updated_at BEFORE UPDATE ON rider_settlements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS rider_cod_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deposit_code VARCHAR(24) NOT NULL UNIQUE,
  rider_id UUID NOT NULL REFERENCES delivery_partners (user_id) ON DELETE RESTRICT,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  note TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'deposited'
    CHECK (status IN ('deposited', 'verified')),
  deposited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rider_cod_deposits_rider_idx
  ON rider_cod_deposits (rider_id, deposited_at DESC);

CREATE TABLE IF NOT EXISTS rider_support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code VARCHAR(24) NOT NULL UNIQUE,
  rider_id UUID NOT NULL REFERENCES delivery_partners (user_id) ON DELETE CASCADE,
  category VARCHAR(40) NOT NULL
    CHECK (category IN ('Payment', 'Order delivery', 'Account', 'Documents', 'Other')),
  reference_text VARCHAR(160),
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rider_support_tickets_rider_idx
  ON rider_support_tickets (rider_id, created_at DESC);

DROP TRIGGER IF EXISTS rider_support_tickets_updated_at ON rider_support_tickets;
CREATE TRIGGER rider_support_tickets_updated_at BEFORE UPDATE ON rider_support_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS rider_support_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES rider_support_tickets (id) ON DELETE CASCADE,
  author_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  author_role VARCHAR(30) NOT NULL DEFAULT 'rider',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rider_support_replies_ticket_idx
  ON rider_support_replies (ticket_id, created_at);
