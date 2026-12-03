-- Full sign-in flow for every user type (docs 05_SECURITY: "Protect refresh
-- tokens and provide logout/revocation"; OTP provider is still pending, D-020).

-- ---------------------------------------------------------------- users
ALTER TABLE users
  ADD COLUMN phone_verified_at TIMESTAMPTZ,
  ADD COLUMN last_login_at TIMESTAMPTZ,
  ADD COLUMN password_changed_at TIMESTAMPTZ;

-- Phones are stored in one format (+91XXXXXXXXXX) so "9876543210",
-- "09876543210" and "+91 98765 43210" are the same account.
UPDATE users SET phone = '+91' || phone WHERE phone ~ '^[6-9][0-9]{9}$';
UPDATE vendors SET phone = '+91' || phone WHERE phone ~ '^[6-9][0-9]{9}$';
UPDATE stores SET phone = '+91' || phone WHERE phone ~ '^[6-9][0-9]{9}$';

-- ---------------------------------------------------------------- sessions
-- One row per signed-in device. The refresh token itself is never stored, only
-- its SHA-256 hash. Each refresh replaces the token (rotation); presenting the
-- previous token again means it was copied, so the session is revoked.
CREATE TABLE auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  previous_token_hash TEXT,
  app VARCHAR(20) NOT NULL CHECK (app IN ('customer', 'vendor', 'rider', 'admin')),
  user_agent VARCHAR(300),
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(60)
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX auth_sessions_previous_idx ON auth_sessions (previous_token_hash) WHERE previous_token_hash IS NOT NULL;

-- ---------------------------------------------------------------- one-time codes
-- Only a hash of the code is kept. Codes expire quickly and allow few attempts.
CREATE TABLE otp_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(20) NOT NULL,
  purpose VARCHAR(30) NOT NULL CHECK (purpose IN ('login', 'password_reset', 'verify_phone')),
  code_hash TEXT NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX otp_codes_lookup_idx ON otp_codes (phone, purpose, created_at DESC);

-- ---------------------------------------------------------------- riders
-- Delivery partner profile. Riders register themselves and start "pending";
-- the Super Admin approves them (docs: rider onboarding).
CREATE TABLE delivery_partners (
  user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  service_area_id UUID NOT NULL REFERENCES service_areas (id) ON DELETE RESTRICT,
  vehicle_type VARCHAR(20) NOT NULL
    CHECK (vehicle_type IN ('bicycle', 'motorcycle', 'scooter', 'e_rickshaw', 'on_foot', 'other')),
  vehicle_number VARCHAR(20),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_partners_online_needs_active CHECK (NOT is_online OR status = 'active')
);
CREATE INDEX delivery_partners_area_status_idx ON delivery_partners (service_area_id, status);
CREATE TRIGGER delivery_partners_updated_at BEFORE UPDATE ON delivery_partners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Older registrations of riders have no profile; they need one before approval,
-- so they stay as plain inactive accounts that an admin can find in /admin/users.
