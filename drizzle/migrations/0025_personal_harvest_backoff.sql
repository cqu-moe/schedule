-- A delivery retry belongs to one run. The failure streak survives new runs.
ALTER TABLE subscriptions ADD COLUMN sync_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN sync_retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN harvest_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN harvest_retry_at INTEGER NOT NULL DEFAULT 0;

-- Exactly one row while paused. Account evidence stays on subscriptions.
CREATE TABLE personal_harvest_pause (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_probe_at INTEGER NOT NULL,
  probe_run_id TEXT
);
