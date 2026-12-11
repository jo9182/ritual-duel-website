CREATE TABLE IF NOT EXISTS match_history (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  format TEXT NOT NULL,
  winner_label TEXT NOT NULL,
  win_reason TEXT NOT NULL,
  players_json TEXT NOT NULL,
  turn_count INTEGER NOT NULL,
  log_json TEXT NOT NULL,
  finished_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_match_history_finished ON match_history(finished_at DESC);
