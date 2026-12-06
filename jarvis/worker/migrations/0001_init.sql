-- J.A.R.V.I.S. knowledge base (ADR-001 §3.4): chunk text and metadata in D1, keyword index in FTS5.
-- Vectors live in Vectorize under the same chunk id.

CREATE TABLE IF NOT EXISTS chunks (
  rowid        INTEGER PRIMARY KEY,
  id           TEXT NOT NULL UNIQUE,      -- stable chunk id, also the Vectorize vector id
  doc_id       TEXT NOT NULL,             -- front matter id, shared by PT and EN versions
  lang         TEXT NOT NULL CHECK (lang IN ('pt', 'en')),
  section      TEXT NOT NULL,
  title        TEXT NOT NULL,
  heading      TEXT NOT NULL,
  source_url   TEXT NOT NULL,
  path         TEXT NOT NULL,             -- knowledge/<lang>/<file>.md
  position     INTEGER NOT NULL,
  text         TEXT NOT NULL,
  content_hash TEXT NOT NULL,             -- sha256 of text + metadata; drives idempotent ingestion
  updated_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS chunks_doc ON chunks (lang, doc_id);

-- External-content FTS5 table: the text is stored once, in chunks.
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  heading,
  text,
  content = 'chunks',
  content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts (rowid, heading, text) VALUES (new.rowid, new.heading, new.text);
END;

CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, heading, text) VALUES ('delete', old.rowid, old.heading, old.text);
END;

CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, heading, text) VALUES ('delete', old.rowid, old.heading, old.text);
  INSERT INTO chunks_fts (rowid, heading, text) VALUES (new.rowid, new.heading, new.text);
END;

-- Key/value metadata: kb_version, kb_updated_at, kb_chunk_count.
CREATE TABLE IF NOT EXISTS kb_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Fixed-window rate limit counters. The key is a hash of IP + window; raw IPs are never stored.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_limits_window ON rate_limits (window_start);
