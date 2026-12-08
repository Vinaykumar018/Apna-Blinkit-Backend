-- Delivery completion proof. The delivery code is static for the pilot (configuration
-- DELIVERY_OTP_MODE=static); a per-checkout code can replace it without a schema change.
ALTER TABLE delivery_tasks
  ADD COLUMN proof_method VARCHAR(20) CHECK (proof_method IN ('otp_static', 'otp')),
  -- Wrong codes are counted; too many lock the task for a while so a code cannot be guessed.
  ADD COLUMN otp_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (otp_failed_attempts >= 0),
  ADD COLUMN otp_locked_until TIMESTAMPTZ;

ALTER TABLE delivery_tasks
  ADD CONSTRAINT delivery_tasks_delivered_has_proof
  CHECK (status <> 'delivered' OR (proof_method IS NOT NULL AND completed_at IS NOT NULL));
