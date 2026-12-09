CREATE TABLE IF NOT EXISTS official_card_sync (
  id TEXT PRIMARY KEY,
  cards_json TEXT NOT NULL,
  card_count INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL
);
