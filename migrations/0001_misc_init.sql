-- Cloudflare D1 Schema for Misc Cloud Sync (misc-db / MISC_DB)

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

CREATE TABLE IF NOT EXISTS misc_custom_lyrics (
  song_key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 1,
  custom_label TEXT NOT NULL DEFAULT '',
  sync_type TEXT NOT NULL DEFAULT 'linesync',
  payload_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_misc_custom_lyrics_updated
  ON misc_custom_lyrics (updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS misc_notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'md',
  content TEXT NOT NULL DEFAULT '',
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_misc_notes_updated
  ON misc_notes (updated_at_ms DESC);
