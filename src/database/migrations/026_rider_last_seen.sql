-- D-035: automatic dispatch only offers work to riders whose app has contacted the server recently.
-- The online switch alone stays on after a rider closes the app.

ALTER TABLE delivery_partners ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
