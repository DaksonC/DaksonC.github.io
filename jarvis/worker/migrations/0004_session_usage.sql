-- Phase 3: per-session quotas of the features that call the large model (set_page_view, job match).
-- key = sha256(salt | session id or IP | feature), truncated: no session id, IP or visitor text is stored.
-- Rows expire with the session; deleted now and then by the Worker.
CREATE TABLE IF NOT EXISTS session_usage (
  key        TEXT PRIMARY KEY,
  feature    TEXT NOT NULL,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL  -- seconds since the epoch
);

CREATE INDEX IF NOT EXISTS session_usage_expiry ON session_usage (expires_at);
