-- Phase 2 vendor finance: bank account metadata on vendors and settlement payout ledger.

ALTER TABLE vendors
  ADD COLUMN IF NOT EXISTS bank_holder_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS bank_verified BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE vendors
SET
  bank_holder_name = COALESCE(bank_holder_name, owner_name),
  bank_verified = CASE
    WHEN status = 'active' AND bank_account_number IS NOT NULL AND ifsc_code IS NOT NULL THEN TRUE
    ELSE bank_verified
  END;

CREATE TABLE IF NOT EXISTS vendor_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_code VARCHAR(24) NOT NULL UNIQUE,
  vendor_id UUID NOT NULL REFERENCES vendors (id) ON DELETE RESTRICT,
  store_id UUID REFERENCES stores (id) ON DELETE SET NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed', 'failed')),
  bank_account_last4 VARCHAR(4) NOT NULL,
  ifsc_code VARCHAR(15) NOT NULL,
  bank_name VARCHAR(120),
  holder_name VARCHAR(120),
  failure_reason TEXT,
  requested_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vendor_settlements_vendor_idx
  ON vendor_settlements (vendor_id, requested_at DESC);

DROP TRIGGER IF EXISTS vendor_settlements_updated_at ON vendor_settlements;
CREATE TRIGGER vendor_settlements_updated_at BEFORE UPDATE ON vendor_settlements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
