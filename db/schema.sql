-- Runs automatically on server start (safe to run repeatedly).

CREATE TABLE IF NOT EXISTS tickets (
  id            UUID PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,          -- stored lowercase
  phone         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_in_at TIMESTAMPTZ,                   -- NULL = not inside yet
  gate          TEXT                           -- gate that admitted them
);

-- Email verification: the ticket is only shown to whoever opens the link sent to the inbox.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS access_token  TEXT;         -- secret in the emailed link
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;  -- limits resends to one per minute
CREATE UNIQUE INDEX IF NOT EXISTS tickets_access_token_idx ON tickets (access_token);

-- Consent record: when the person agreed to the privacy notice, and which version of it.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS consent_at      TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS consent_version TEXT;

-- Every accepted scan attempt (online or synced from offline). Audit trail.
CREATE TABLE IF NOT EXISTS scans (
  id          BIGSERIAL PRIMARY KEY,
  scan_id     TEXT NOT NULL UNIQUE,            -- client-generated; makes retries safe
  ticket_id   UUID NOT NULL REFERENCES tickets(id),
  gate        TEXT NOT NULL,
  scanned_at  TIMESTAMPTZ NOT NULL,            -- when the volunteer scanned it
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  offline     BOOLEAN NOT NULL DEFAULT false,
  result      TEXT NOT NULL CHECK (result IN ('ENTERED', 'DUPLICATE'))
);
CREATE INDEX IF NOT EXISTS scans_ticket_idx ON scans (ticket_id);
