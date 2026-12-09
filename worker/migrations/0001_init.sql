CREATE TABLE IF NOT EXISTS shared_decks (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  cards_json TEXT NOT NULL,
  custom_cards_json TEXT NOT NULL DEFAULT '[]',
  card_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shared_decks_created ON shared_decks(created_at DESC);

CREATE TABLE IF NOT EXISTS shared_cards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  card_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shared_cards_created ON shared_cards(created_at DESC);
