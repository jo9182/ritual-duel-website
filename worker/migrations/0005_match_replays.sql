-- Store compact turn/action snapshots for Hall of Records Match Replay Viewer
ALTER TABLE match_history ADD COLUMN replay_json TEXT;
