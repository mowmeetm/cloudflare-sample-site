-- Cloudflare D1 Schema for Misc Cloud Sync
-- Optional: Create a D1 database in Cloudflare Dashboard and bind it to Pages as `MISC_DB`.
-- Note: The API also auto-creates these tables on first request, and falls back to `PLAYMCP_KV` if `MISC_DB` is not bound.

CREATE TABLE IF NOT EXISTS music_play_history (
  client_key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL DEFAULT '',
  timestamp_ms INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  source_package TEXT NOT NULL DEFAULT '',
  artwork_url TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  song_key TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_music_play_history_ts
  ON music_play_history (timestamp_ms DESC);

CREATE INDEX IF NOT EXISTS idx_music_play_history_song_ts
  ON music_play_history (song_key, timestamp_ms);

CREATE TABLE IF NOT EXISTS misc_kv_docs (
  doc_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
