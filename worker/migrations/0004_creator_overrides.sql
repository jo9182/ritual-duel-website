-- Creator Mode: card overrides that survive the Google Sheet sync
CREATE TABLE IF NOT EXISTS creator_card_overrides (
  id TEXT PRIMARY KEY,
  card_json TEXT NOT NULL,
  art_url TEXT,
  updated_at INTEGER NOT NULL
);

-- D1 fallback storage for card art until the R2 bucket is enabled
CREATE TABLE IF NOT EXISTS creator_art (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
