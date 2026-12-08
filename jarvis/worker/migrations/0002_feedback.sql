-- 👍/👎 per answer (ADR §3.8), linked to the Langfuse trace by request_id.
-- comment is visitor text: stored only after masking (e-mail, phone, CPF) and used for nothing but this feedback.
CREATE TABLE IF NOT EXISTS feedback (
  request_id TEXT PRIMARY KEY,                 -- meta.request_id of the answer
  session_id TEXT,                             -- random id from the session token; never the IP
  rating     TEXT NOT NULL CHECK (rating IN ('up', 'down')),
  comment    TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS feedback_created ON feedback (created_at);
