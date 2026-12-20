/**
 * Misc Cloud Sync API (Cloudflare Pages Functions)
 *
 * Route: /api/misc/*
 * Preserves all existing MCP routes handled by functions/_middleware.js untouched.
 *
 * Storage backends (100% Free Tier):
 *   1. Cloudflare D1 (`env.MISC_DB`) — bound to `misc-db`
 *   2. Cloudflare KV (`env.PLAYMCP_KV`) — automatic fallback
 */

const DEDUP_WINDOW_MS = 30 * 60 * 1000;
const KV_MONTHS_INDEX_KEY = "misc:history:months";
const KV_MONTH_PREFIX = "misc:history:m:";
const KV_DOC_PREFIX = "misc:doc:";
const KV_LYRICS_INDEX_KEY = "misc:lyrics:index";
const KV_LYRICS_PREFIX = "misc:lyrics:item:";
const KV_NOTES_KEY = "misc:notes:list";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-Misc-Key",
  "Access-Control-Max-Age": "86400",
};

let d1Initialized = false;

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api\/misc\/?/, "").replace(/\/+$/, "");

  try {
    if (subPath === "ping" && request.method === "GET") {
      return jsonRes({
        ok: true,
        service: "misc-cloud-sync",
        version: "1.1.0",
        backend: resolveBackendName(env),
        serverTimeMs: Date.now(),
      });
    }

    const authError = await verifySyncAuth(request, env);
    if (authError) return authError;

    const backend = resolveBackendName(env);
    if (backend === "none") {
      return jsonRes(
        {
          ok: false,
          error: "storage_not_bound",
          message: "Neither MISC_DB (D1) nor PLAYMCP_KV (KV) is bound in Cloudflare Pages.",
        },
        500
      );
    }

    if (backend === "d1") {
      await ensureD1Schema(env.MISC_DB);
    }

    if (subPath === "health" && request.method === "GET") {
      return await handleHealth(env, backend);
    }

    if (subPath === "music/history") {
      if (request.method === "GET") return await handleGetMusicHistory(url, env, backend);
      if (request.method === "POST") return await handlePostMusicHistory(request, env, backend);
      if (request.method === "DELETE") return await handleDeleteMusicHistory(url, env, backend);
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (subPath === "music/stats" && request.method === "GET") {
      return await handleGetMusicStats(url, env, backend);
    }

    if (subPath === "music/now-playing") {
      if (request.method === "GET") {
        const doc = await getDoc(env, backend, "now_playing");
        return jsonRes({ ok: true, backend, data: doc?.payload ?? null, updatedAtMs: doc?.updatedAtMs ?? 0 });
      }
      if (request.method === "PUT" || request.method === "POST") {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== "object") return jsonRes({ ok: false, error: "invalid_json" }, 400);
        const updatedAtMs = Date.now();
        await putDoc(env, backend, "now_playing", body, updatedAtMs);
        return jsonRes({ ok: true, backend, updatedAtMs });
      }
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    // --- Custom & Synced Lyrics API (Android <-> Windows Desktop) ---
    if (subPath === "lyrics") {
      if (request.method === "GET") return await handleGetSingleLyric(url, env, backend);
      if (request.method === "POST" || request.method === "PUT") return await handleUpsertLyrics(request, env, backend);
      if (request.method === "DELETE") return await handleDeleteLyric(url, env, backend);
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (subPath === "lyrics/list" && request.method === "GET") {
      return await handleListLyrics(url, env, backend);
    }

    // --- TXT / MD Cloud Notes API ---
    if (subPath === "notes") {
      if (request.method === "GET") return await handleListNotes(env, backend);
      if (request.method === "POST" || request.method === "PUT") return await handleUpsertNote(request, env, backend);
      if (request.method === "DELETE") return await handleDeleteNote(url, env, backend);
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (subPath === "sync/ddays") {
      if (request.method === "GET") {
        const doc = await getDoc(env, backend, "ddays");
        return jsonRes({
          ok: true,
          backend,
          items: Array.isArray(doc?.payload?.items) ? doc.payload.items : [],
          updatedAtMs: doc?.updatedAtMs ?? 0,
        });
      }
      if (request.method === "PUT" || request.method === "POST") {
        const body = await request.json().catch(() => null);
        const items = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : null;
        if (!items) return jsonRes({ ok: false, error: "invalid_ddays_payload" }, 400);
        const sanitized = sanitizeDDays(items);
        const updatedAtMs = Number(body?.updatedAtMs) > 0 ? Number(body.updatedAtMs) : Date.now();
        await putDoc(env, backend, "ddays", { items: sanitized }, updatedAtMs);
        return jsonRes({ ok: true, backend, count: sanitized.length, updatedAtMs });
      }
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (subPath === "sync/phrases") {
      if (request.method === "GET") {
        const doc = await getDoc(env, backend, "phrases");
        return jsonRes({
          ok: true,
          backend,
          phrases: Array.isArray(doc?.payload?.phrases) ? doc.payload.phrases : [],
          activePhrase: typeof doc?.payload?.activePhrase === "string" ? doc.payload.activePhrase : "",
          updatedAtMs: doc?.updatedAtMs ?? 0,
        });
      }
      if (request.method === "PUT" || request.method === "POST") {
        const body = await request.json().catch(() => null);
        const phrases = Array.isArray(body?.phrases) ? body.phrases : null;
        if (!phrases) return jsonRes({ ok: false, error: "invalid_phrases_payload" }, 400);
        const sanitized = sanitizePhrases(phrases);
        const activePhrase =
          typeof body.activePhrase === "string" && body.activePhrase.trim()
            ? body.activePhrase.trim()
            : sanitized[0]?.text || "";
        const updatedAtMs = Number(body?.updatedAtMs) > 0 ? Number(body.updatedAtMs) : Date.now();
        await putDoc(env, backend, "phrases", { phrases: sanitized, activePhrase }, updatedAtMs);
        return jsonRes({ ok: true, backend, count: sanitized.length, activePhrase, updatedAtMs });
      }
      return jsonRes({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (subPath === "sync/bundle" && request.method === "GET") {
      const limit = clampInt(url.searchParams.get("limit"), 1, 500, 120);
      const since = Number(url.searchParams.get("since") || 0) || 0;
      const [history, ddaysDoc, phrasesDoc, lyricsCount] = await Promise.all([
        listHistory(env, backend, since, limit),
        getDoc(env, backend, "ddays"),
        getDoc(env, backend, "phrases"),
        countLyrics(env, backend),
      ]);
      return jsonRes({
        ok: true,
        backend,
        serverTimeMs: Date.now(),
        history,
        customLyricsCount: lyricsCount,
        ddays: {
          items: Array.isArray(ddaysDoc?.payload?.items) ? ddaysDoc.payload.items : [],
          updatedAtMs: ddaysDoc?.updatedAtMs ?? 0,
        },
        phrases: {
          phrases: Array.isArray(phrasesDoc?.payload?.phrases) ? phrasesDoc.payload.phrases : [],
          activePhrase: typeof phrasesDoc?.payload?.activePhrase === "string" ? phrasesDoc.payload.activePhrase : "",
          updatedAtMs: phrasesDoc?.updatedAtMs ?? 0,
        },
      });
    }

    return jsonRes({ ok: false, error: "not_found", path: subPath }, 404);
  } catch (err) {
    return jsonRes(
      {
        ok: false,
        error: "internal_error",
        message: err?.message || "Unexpected server error",
      },
      500
    );
  }
}

/* ===========================
   Auth & Backend Detection
   =========================== */

function resolveBackendName(env) {
  if (env.MISC_DB && typeof env.MISC_DB.prepare === "function") return "d1";
  if (env.PLAYMCP_KV && typeof env.PLAYMCP_KV.get === "function") return "kv";
  return "none";
}

async function verifySyncAuth(request, env) {
  const expected = String(env.MISC_SYNC_KEY || env.ADMIN_PASSWORD || "").trim();
  if (!expected) {
    return jsonRes(
      {
        ok: false,
        error: "server_not_configured",
        message: "ADMIN_PASSWORD or MISC_SYNC_KEY must be configured in Cloudflare Pages.",
      },
      500
    );
  }

  let provided = (request.headers.get("X-Misc-Key") || "").trim();
  if (!provided) {
    const authHeader = request.headers.get("Authorization") || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) provided = match[1].trim();
  }

  if (!provided || !(await safeEqual(provided, expected))) {
    return jsonRes({ ok: false, error: "unauthorized", message: "Invalid sync key / password." }, 401);
  }
  return null;
}

async function ensureD1Schema(db) {
  if (d1Initialized) return;
  await db.batch([
    db.prepare(`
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
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_music_play_history_ts ON music_play_history (timestamp_ms DESC)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_music_play_history_song_ts ON music_play_history (song_key, timestamp_ms)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS misc_kv_docs (
        doc_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS misc_custom_lyrics (
        song_key TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        is_custom INTEGER NOT NULL DEFAULT 1,
        custom_label TEXT NOT NULL DEFAULT '',
        sync_type TEXT NOT NULL DEFAULT 'linesync',
        payload_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_misc_custom_lyrics_updated ON misc_custom_lyrics (updated_at_ms DESC)`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS misc_notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        format TEXT NOT NULL DEFAULT 'md',
        content TEXT NOT NULL DEFAULT '',
        updated_at_ms INTEGER NOT NULL
      )
    `),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_misc_notes_updated ON misc_notes (updated_at_ms DESC)`),
  ]);
  d1Initialized = true;
}

/* ===========================
   Health & Music History
   =========================== */

async function handleHealth(env, backend) {
  const [historyCount, lyricsCount, notesList, ddaysDoc, phrasesDoc] = await Promise.all([
    countHistory(env, backend),
    countLyrics(env, backend),
    listNotesInternal(env, backend),
    getDoc(env, backend, "ddays"),
    getDoc(env, backend, "phrases"),
  ]);

  return jsonRes({
    ok: true,
    backend,
    hasD1: Boolean(env.MISC_DB),
    hasKV: Boolean(env.PLAYMCP_KV),
    mcpPreserved: true,
    counts: {
      musicHistory: historyCount,
      customLyrics: lyricsCount,
      notes: notesList.length,
      ddays: Array.isArray(ddaysDoc?.payload?.items) ? ddaysDoc.payload.items.length : 0,
      phrases: Array.isArray(phrasesDoc?.payload?.phrases) ? phrasesDoc.payload.phrases.length : 0,
    },
    serverTimeMs: Date.now(),
  });
}

async function handleGetMusicHistory(url, env, backend) {
  const since = Math.max(0, Number(url.searchParams.get("since") || 0) || 0);
  const limit = clampInt(url.searchParams.get("limit"), 1, 2000, 500);
  const items = await listHistory(env, backend, since, limit);
  return jsonRes({ ok: true, backend, count: items.length, items, serverTimeMs: Date.now() });
}

async function handlePostMusicHistory(request, env, backend) {
  const body = await request.json().catch(() => null);
  if (!body) return jsonRes({ ok: false, error: "invalid_json" }, 400);

  const rawList = Array.isArray(body)
    ? body
    : Array.isArray(body.items)
      ? body.items
      : body.title && body.artist
        ? [body]
        : null;

  if (!rawList) return jsonRes({ ok: false, error: "invalid_history_payload" }, 400);

  const defaultDeviceId = typeof body.deviceId === "string" ? body.deviceId.slice(0, 64) : "";
  const normalized = [];

  for (const raw of rawList.slice(0, 500)) {
    const rec = await normalizeHistoryRecord(raw, defaultDeviceId);
    if (rec) normalized.push(rec);
  }

  if (normalized.length === 0) {
    return jsonRes({ ok: true, backend, inserted: 0, skipped: rawList.length });
  }

  const result =
    backend === "d1"
      ? await upsertHistoryD1(env.MISC_DB, normalized)
      : await upsertHistoryKV(env.PLAYMCP_KV, normalized);

  return jsonRes({
    ok: true,
    backend,
    inserted: result.inserted,
    skipped: result.skipped,
    serverTimeMs: Date.now(),
  });
}

async function handleDeleteMusicHistory(url, env, backend) {
  const clientKey = (url.searchParams.get("clientKey") || "").trim();
  if (!clientKey) return jsonRes({ ok: false, error: "missing_client_key" }, 400);
  const deleted =
    backend === "d1"
      ? await deleteHistoryD1(env.MISC_DB, clientKey)
      : await deleteHistoryKV(env.PLAYMCP_KV, clientKey);
  return jsonRes({ ok: true, backend, deleted });
}

async function handleGetMusicStats(url, env, backend) {
  const days = clampInt(url.searchParams.get("days"), 1, 3650, 30);
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const items = await listHistory(env, backend, since, 2000);

  const songMap = new Map();
  const artistMap = new Map();
  const sourceCounts = {};
  let totalDurationMs = 0;

  for (const item of items) {
    totalDurationMs += Math.max(0, Number(item.durationMs) || 0);
    const src = item.sourcePackage || "unknown";
    sourceCounts[src] = (sourceCounts[src] || 0) + 1;

    const sKey = makeSongKey(item.title, item.artist);
    const existingSong = songMap.get(sKey) || {
      title: item.title,
      artist: item.artist,
      album: item.album || "",
      artworkUrl: item.artworkUrl || "",
      plays: 0,
      lastPlayedAt: 0,
    };
    existingSong.plays += 1;
    if (item.timestamp > existingSong.lastPlayedAt) {
      existingSong.lastPlayedAt = item.timestamp;
      if (item.artworkUrl) existingSong.artworkUrl = item.artworkUrl;
      if (item.album) existingSong.album = item.album;
    }
    songMap.set(sKey, existingSong);

    const aKey = item.artist.trim().toLowerCase();
    const existingArtist = artistMap.get(aKey) || { artist: item.artist, plays: 0 };
    existingArtist.plays += 1;
    artistMap.set(aKey, existingArtist);
  }

  const topSongs = [...songMap.values()].sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt).slice(0, 20);
  const topArtists = [...artistMap.values()].sort((a, b) => b.plays - a.plays).slice(0, 15);

  return jsonRes({
    ok: true,
    backend,
    days,
    totalPlays: items.length,
    totalDurationMs,
    sourceCounts,
    topSongs,
    topArtists,
  });
}

/* ===========================
   Custom & Synced Lyrics API
   =========================== */

function sanitizeLyricDoc(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim().slice(0, 300);
  const artist = String(raw.artist || "").trim().slice(0, 300);
  if (!title) return null;
  const songKey = raw.songKey ? String(raw.songKey).trim().toLowerCase().slice(0, 400) : makeSongKey(title, artist);
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  if (lines.length === 0) return null;

  const cleanLines = lines.slice(0, 1500).map((line) => ({
    startTimeMs: Math.max(0, Math.round(Number(line.startTimeMs || 0))),
    endTimeMs: line.endTimeMs != null && Number(line.endTimeMs) > 0 ? Math.round(Number(line.endTimeMs)) : null,
    text: String(line.text || ""),
    translatedText: line.translatedText ? String(line.translatedText) : null,
    pronunciationText: line.pronunciationText ? String(line.pronunciationText) : null,
    bgText: line.bgText ? String(line.bgText) : null,
    words: Array.isArray(line.words)
      ? line.words.slice(0, 200).map((w) => ({
          startTimeMs: Math.max(0, Math.round(Number(w.startTimeMs || 0))),
          endTimeMs: Math.max(0, Math.round(Number(w.endTimeMs || 0))),
          text: String(w.text || ""),
        }))
      : [],
  }));

  return {
    songKey,
    title,
    artist,
    album: String(raw.album || "").trim().slice(0, 300),
    isCustom: raw.isCustom !== false,
    customLabel: String(raw.customLabel || "").trim().slice(0, 100),
    source: String(raw.source || "CUSTOM").trim().slice(0, 40),
    syncType: String(raw.syncType || "LINE").trim().slice(0, 30),
    updatedAtMs: Number(raw.updatedAtMs) > 0 ? Math.round(Number(raw.updatedAtMs)) : Date.now(),
    lines: cleanLines,
  };
}

async function handleGetSingleLyric(url, env, backend) {
  const rawKey = (url.searchParams.get("songKey") || "").trim().toLowerCase();
  const title = (url.searchParams.get("title") || "").trim();
  const artist = (url.searchParams.get("artist") || "").trim();
  const targetKey = rawKey || (title ? makeSongKey(title, artist) : "");
  if (!targetKey) return jsonRes({ ok: false, error: "missing_song_key" }, 400);

  let found = await getLyricByKey(env, backend, targetKey);
  // Also try clean title match if exact key missed (e.g. YouTube Music adds "(Official Video)" or multiple artists)
  if (!found && title) {
    const cleanT = stripTitleNoise(title);
    const primaryA = primaryArtist(artist);
    const altKeys = [
      makeSongKey(title, primaryA),
      makeSongKey(cleanT, artist),
      makeSongKey(cleanT, primaryA),
    ].filter((k) => k && k !== targetKey);
    for (const k of altKeys) {
      found = await getLyricByKey(env, backend, k);
      if (found) break;
    }
  }

  return jsonRes({ ok: true, backend, found: Boolean(found), item: found });
}

async function handleListLyrics(url, env, backend) {
  const since = Math.max(0, Number(url.searchParams.get("since") || 0) || 0);
  const limit = clampInt(url.searchParams.get("limit"), 1, 500, 200);
  const includePayload = url.searchParams.get("includePayload") !== "0";

  if (backend === "d1") {
    const sql = since > 0
      ? `SELECT song_key, title, artist, is_custom, custom_label, sync_type, payload_json, updated_at_ms
         FROM misc_custom_lyrics WHERE updated_at_ms >= ? ORDER BY updated_at_ms DESC LIMIT ?`
      : `SELECT song_key, title, artist, is_custom, custom_label, sync_type, payload_json, updated_at_ms
         FROM misc_custom_lyrics ORDER BY updated_at_ms DESC LIMIT ?`;
    const stmt = since > 0 ? env.MISC_DB.prepare(sql).bind(since, limit) : env.MISC_DB.prepare(sql).bind(limit);
    const { results } = await stmt.all();
    const items = (results || []).map((r) => {
      if (includePayload) {
        try {
          return JSON.parse(r.payload_json);
        } catch {}
      }
      return {
        songKey: r.song_key,
        title: r.title,
        artist: r.artist,
        isCustom: Boolean(r.is_custom),
        customLabel: r.custom_label || "",
        syncType: r.sync_type || "LINE",
        updatedAtMs: Number(r.updated_at_ms || 0),
      };
    });
    return jsonRes({ ok: true, backend, count: items.length, items });
  }

  // KV fallback
  const index = (await env.PLAYMCP_KV.get(KV_LYRICS_INDEX_KEY, "json").catch(() => null)) || [];
  const filtered = index
    .filter((entry) => !since || Number(entry.updatedAtMs || 0) >= since)
    .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0))
    .slice(0, limit);

  if (!includePayload) {
    return jsonRes({ ok: true, backend, count: filtered.length, items: filtered });
  }

  const items = [];
  for (const entry of filtered) {
    const doc = await getLyricByKey(env, backend, entry.songKey);
    if (doc) items.push(doc);
  }
  return jsonRes({ ok: true, backend, count: items.length, items });
}

async function handleUpsertLyrics(request, env, backend) {
  const body = await request.json().catch(() => null);
  if (!body) return jsonRes({ ok: false, error: "invalid_json" }, 400);

  const rawList = Array.isArray(body) ? body : Array.isArray(body.items) ? body.items : [body];
  const docs = rawList.slice(0, 150).map(sanitizeLyricDoc).filter(Boolean);
  if (docs.length === 0) return jsonRes({ ok: false, error: "invalid_lyrics_payload" }, 400);

  let upserted = 0;
  let skipped = 0;

  if (backend === "d1") {
    for (const doc of docs) {
      const existing = await env.MISC_DB.prepare(
        `SELECT updated_at_ms, is_custom FROM misc_custom_lyrics WHERE song_key = ? LIMIT 1`
      )
        .bind(doc.songKey)
        .first();

      // Keep custom over non-custom unless incoming is also custom and newer
      if (existing) {
        const existingCustom = Boolean(existing.is_custom);
        if (existingCustom && !doc.isCustom) {
          skipped++;
          continue;
        }
        if (existingCustom === doc.isCustom && Number(existing.updated_at_ms || 0) > doc.updatedAtMs) {
          skipped++;
          continue;
        }
      }

      await env.MISC_DB.prepare(
        `INSERT INTO misc_custom_lyrics
          (song_key, title, artist, is_custom, custom_label, sync_type, payload_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(song_key) DO UPDATE SET
           title = excluded.title,
           artist = excluded.artist,
           is_custom = excluded.is_custom,
           custom_label = excluded.custom_label,
           sync_type = excluded.sync_type,
           payload_json = excluded.payload_json,
           updated_at_ms = excluded.updated_at_ms`
      )
        .bind(
          doc.songKey,
          doc.title,
          doc.artist,
          doc.isCustom ? 1 : 0,
          doc.customLabel,
          doc.syncType,
          JSON.stringify(doc),
          doc.updatedAtMs
        )
        .run();
      upserted++;
    }
  } else {
    const index = (await env.PLAYMCP_KV.get(KV_LYRICS_INDEX_KEY, "json").catch(() => null)) || [];
    const byKey = new Map(index.map((e) => [e.songKey, e]));
    for (const doc of docs) {
      const hash = await shortHash(doc.songKey);
      const prev = byKey.get(doc.songKey);
      if (prev && prev.isCustom && !doc.isCustom) {
        skipped++;
        continue;
      }
      if (prev && prev.isCustom === doc.isCustom && Number(prev.updatedAtMs || 0) > doc.updatedAtMs) {
        skipped++;
        continue;
      }
      await env.PLAYMCP_KV.put(`${KV_LYRICS_PREFIX}${hash}`, JSON.stringify(doc));
      byKey.set(doc.songKey, {
        songKey: doc.songKey,
        title: doc.title,
        artist: doc.artist,
        isCustom: doc.isCustom,
        customLabel: doc.customLabel,
        syncType: doc.syncType,
        updatedAtMs: doc.updatedAtMs,
      });
      upserted++;
    }
    if (upserted > 0) {
      await env.PLAYMCP_KV.put(KV_LYRICS_INDEX_KEY, JSON.stringify([...byKey.values()]));
    }
  }

  return jsonRes({ ok: true, backend, upserted, skipped, serverTimeMs: Date.now() });
}

async function handleDeleteLyric(url, env, backend) {
  const songKey = (url.searchParams.get("songKey") || "").trim().toLowerCase();
  if (!songKey) return jsonRes({ ok: false, error: "missing_song_key" }, 400);
  if (backend === "d1") {
    const res = await env.MISC_DB.prepare(`DELETE FROM misc_custom_lyrics WHERE song_key = ?`).bind(songKey).run();
    return jsonRes({ ok: true, backend, deleted: Number(res?.meta?.changes || 0) > 0 });
  }
  const hash = await shortHash(songKey);
  await env.PLAYMCP_KV.delete(`${KV_LYRICS_PREFIX}${hash}`);
  const index = (await env.PLAYMCP_KV.get(KV_LYRICS_INDEX_KEY, "json").catch(() => null)) || [];
  const next = index.filter((e) => e.songKey !== songKey);
  await env.PLAYMCP_KV.put(KV_LYRICS_INDEX_KEY, JSON.stringify(next));
  return jsonRes({ ok: true, backend, deleted: next.length !== index.length });
}

async function getLyricByKey(env, backend, songKey) {
  if (backend === "d1") {
    const row = await env.MISC_DB.prepare(
      `SELECT payload_json FROM misc_custom_lyrics WHERE song_key = ? LIMIT 1`
    )
      .bind(songKey)
      .first();
    if (!row?.payload_json) return null;
    try {
      return JSON.parse(row.payload_json);
    } catch {
      return null;
    }
  }
  const hash = await shortHash(songKey);
  return await env.PLAYMCP_KV.get(`${KV_LYRICS_PREFIX}${hash}`, "json").catch(() => null);
}

async function countLyrics(env, backend) {
  if (backend === "d1") {
    const row = await env.MISC_DB.prepare(`SELECT COUNT(*) AS cnt FROM misc_custom_lyrics`).first();
    return Number(row?.cnt || 0);
  }
  const index = (await env.PLAYMCP_KV.get(KV_LYRICS_INDEX_KEY, "json").catch(() => null)) || [];
  return index.length;
}

/* ===========================
   TXT / MD Notes API
   =========================== */

async function listNotesInternal(env, backend) {
  if (backend === "d1") {
    const { results } = await env.MISC_DB.prepare(
      `SELECT id, title, format, content, updated_at_ms FROM misc_notes ORDER BY updated_at_ms DESC LIMIT 200`
    ).all();
    return (results || []).map((r) => ({
      id: r.id,
      title: r.title,
      format: r.format === "txt" ? "txt" : "md",
      content: r.content || "",
      updatedAtMs: Number(r.updated_at_ms || 0),
    }));
  }
  const arr = (await env.PLAYMCP_KV.get(KV_NOTES_KEY, "json").catch(() => null)) || [];
  return Array.isArray(arr) ? arr.sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0)) : [];
}

async function handleListNotes(env, backend) {
  const items = await listNotesInternal(env, backend);
  return jsonRes({ ok: true, backend, count: items.length, items });
}

async function handleUpsertNote(request, env, backend) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonRes({ ok: false, error: "invalid_json" }, 400);

  const id = String(body.id || `note_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`).slice(0, 80);
  const title = String(body.title || "제목 없음").trim().slice(0, 200) || "제목 없음";
  const format = body.format === "txt" ? "txt" : "md";
  const content = String(body.content ?? "").slice(0, 500_000);
  const updatedAtMs = Date.now();

  if (backend === "d1") {
    await env.MISC_DB.prepare(
      `INSERT INTO misc_notes (id, title, format, content, updated_at_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         format = excluded.format,
         content = excluded.content,
         updated_at_ms = excluded.updated_at_ms`
    )
      .bind(id, title, format, content, updatedAtMs)
      .run();
  } else {
    const list = await listNotesInternal(env, backend);
    const next = [{ id, title, format, content, updatedAtMs }, ...list.filter((n) => n.id !== id)].slice(0, 200);
    await env.PLAYMCP_KV.put(KV_NOTES_KEY, JSON.stringify(next));
  }

  return jsonRes({ ok: true, backend, note: { id, title, format, content, updatedAtMs } });
}

async function handleDeleteNote(url, env, backend) {
  const id = (url.searchParams.get("id") || "").trim();
  if (!id) return jsonRes({ ok: false, error: "missing_id" }, 400);

  if (backend === "d1") {
    const res = await env.MISC_DB.prepare(`DELETE FROM misc_notes WHERE id = ?`).bind(id).run();
    return jsonRes({ ok: true, backend, deleted: Number(res?.meta?.changes || 0) > 0 });
  }
  const list = await listNotesInternal(env, backend);
  const next = list.filter((n) => n.id !== id);
  await env.PLAYMCP_KV.put(KV_NOTES_KEY, JSON.stringify(next));
  return jsonRes({ ok: true, backend, deleted: next.length !== list.length });
}

/* ===========================
   History Storage (D1 + KV)
   =========================== */

async function listHistory(env, backend, sinceMs, limit) {
  if (backend === "d1") {
    const stmt =
      sinceMs > 0
        ? env.MISC_DB.prepare(
            `SELECT client_key, title, artist, album, timestamp_ms, duration_ms, source_package, artwork_url, device_id
             FROM music_play_history
             WHERE timestamp_ms >= ?
             ORDER BY timestamp_ms DESC
             LIMIT ?`
          ).bind(sinceMs, limit)
        : env.MISC_DB.prepare(
            `SELECT client_key, title, artist, album, timestamp_ms, duration_ms, source_package, artwork_url, device_id
             FROM music_play_history
             ORDER BY timestamp_ms DESC
             LIMIT ?`
          ).bind(limit);
    const { results } = await stmt.all();
    return (results || []).map((r) => ({
      clientKey: r.client_key,
      title: r.title,
      artist: r.artist,
      album: r.album || "",
      timestamp: Number(r.timestamp_ms),
      durationMs: Number(r.duration_ms || 0),
      sourcePackage: r.source_package || "",
      artworkUrl: r.artwork_url || "",
      deviceId: r.device_id || "",
    }));
  }

  const months = await getKvMonths(env.PLAYMCP_KV);
  const sortedMonths = [...months].sort().reverse();
  const minMonth = sinceMs > 0 ? monthKeyFromMs(sinceMs) : null;
  const collected = [];

  for (const m of sortedMonths) {
    if (minMonth && m < minMonth) break;
    const arr = (await env.PLAYMCP_KV.get(`${KV_MONTH_PREFIX}${m}`, "json").catch(() => null)) || [];
    for (const item of arr) {
      if (sinceMs > 0 && item.timestamp < sinceMs) continue;
      collected.push(item);
    }
    if (collected.length >= limit) break;
  }

  collected.sort((a, b) => b.timestamp - a.timestamp);
  return collected.slice(0, limit);
}

async function countHistory(env, backend) {
  if (backend === "d1") {
    const row = await env.MISC_DB.prepare(`SELECT COUNT(*) AS cnt FROM music_play_history`).first();
    return Number(row?.cnt || 0);
  }
  const months = await getKvMonths(env.PLAYMCP_KV);
  let total = 0;
  for (const m of months) {
    const arr = (await env.PLAYMCP_KV.get(`${KV_MONTH_PREFIX}${m}`, "json").catch(() => null)) || [];
    total += arr.length;
  }
  return total;
}

async function upsertHistoryD1(db, records) {
  let inserted = 0;
  let skipped = 0;
  const sorted = [...records].sort((a, b) => a.timestamp - b.timestamp);

  for (const rec of sorted) {
    const dup = await db
      .prepare(
        `SELECT client_key FROM music_play_history
         WHERE client_key = ?
            OR (song_key = ? AND ABS(timestamp_ms - ?) <= ?)
         LIMIT 1`
      )
      .bind(rec.clientKey, rec.songKey, rec.timestamp, DEDUP_WINDOW_MS)
      .first();

    if (dup) {
      skipped++;
      continue;
    }

    await db
      .prepare(
        `INSERT OR IGNORE INTO music_play_history
          (client_key, title, artist, album, timestamp_ms, duration_ms, source_package, artwork_url, device_id, song_key, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        rec.clientKey,
        rec.title,
        rec.artist,
        rec.album,
        rec.timestamp,
        rec.durationMs,
        rec.sourcePackage,
        rec.artworkUrl,
        rec.deviceId,
        rec.songKey,
        Date.now()
      )
      .run();
    inserted++;
  }
  return { inserted, skipped };
}

async function deleteHistoryD1(db, clientKey) {
  const res = await db.prepare(`DELETE FROM music_play_history WHERE client_key = ?`).bind(clientKey).run();
  return Number(res?.meta?.changes || 0) > 0;
}

async function getKvMonths(kv) {
  const raw = await kv.get(KV_MONTHS_INDEX_KEY, "json").catch(() => null);
  return Array.isArray(raw) ? raw : [];
}

async function upsertHistoryKV(kv, records) {
  const byMonth = new Map();
  for (const rec of records) {
    const m = monthKeyFromMs(rec.timestamp);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(rec);
  }

  const existingMonths = new Set(await getKvMonths(kv));
  let monthsChanged = false;
  let inserted = 0;
  let skipped = 0;

  for (const [month, batch] of byMonth.entries()) {
    const key = `${KV_MONTH_PREFIX}${month}`;
    const current = (await kv.get(key, "json").catch(() => null)) || [];
    let dirty = false;

    const sortedBatch = [...batch].sort((a, b) => a.timestamp - b.timestamp);
    for (const rec of sortedBatch) {
      const isDup = current.some(
        (ex) =>
          ex.clientKey === rec.clientKey ||
          (makeSongKey(ex.title, ex.artist) === rec.songKey &&
            Math.abs(Number(ex.timestamp) - rec.timestamp) <= DEDUP_WINDOW_MS)
      );
      if (isDup) {
        skipped++;
        continue;
      }
      current.push({
        clientKey: rec.clientKey,
        title: rec.title,
        artist: rec.artist,
        album: rec.album,
        timestamp: rec.timestamp,
        durationMs: rec.durationMs,
        sourcePackage: rec.sourcePackage,
        artworkUrl: rec.artworkUrl,
        deviceId: rec.deviceId,
      });
      inserted++;
      dirty = true;
    }

    if (dirty) {
      current.sort((a, b) => b.timestamp - a.timestamp);
      await kv.put(key, JSON.stringify(current));
      if (!existingMonths.has(month)) {
        existingMonths.add(month);
        monthsChanged = true;
      }
    }
  }

  if (monthsChanged) {
    await kv.put(KV_MONTHS_INDEX_KEY, JSON.stringify([...existingMonths].sort()));
  }

  return { inserted, skipped };
}

async function deleteHistoryKV(kv, clientKey) {
  const months = await getKvMonths(kv);
  for (const m of [...months].reverse()) {
    const key = `${KV_MONTH_PREFIX}${m}`;
    const arr = (await kv.get(key, "json").catch(() => null)) || [];
    const next = arr.filter((item) => item.clientKey !== clientKey);
    if (next.length !== arr.length) {
      await kv.put(key, JSON.stringify(next));
      return true;
    }
  }
  return false;
}

/* ===========================
   Generic Sync Docs
   =========================== */

async function getDoc(env, backend, docKey) {
  if (backend === "d1") {
    const row = await env.MISC_DB.prepare(
      `SELECT payload_json, updated_at_ms FROM misc_kv_docs WHERE doc_key = ? LIMIT 1`
    )
      .bind(docKey)
      .first();
    if (!row) return null;
    try {
      return { payload: JSON.parse(row.payload_json), updatedAtMs: Number(row.updated_at_ms || 0) };
    } catch {
      return null;
    }
  }
  const raw = await env.PLAYMCP_KV.get(`${KV_DOC_PREFIX}${docKey}`, "json").catch(() => null);
  return raw && typeof raw === "object" ? raw : null;
}

async function putDoc(env, backend, docKey, payload, updatedAtMs) {
  if (backend === "d1") {
    await env.MISC_DB.prepare(
      `INSERT INTO misc_kv_docs (doc_key, payload_json, updated_at_ms)
       VALUES (?, ?, ?)
       ON CONFLICT(doc_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at_ms = excluded.updated_at_ms`
    )
      .bind(docKey, JSON.stringify(payload), updatedAtMs)
      .run();
    return;
  }
  await env.PLAYMCP_KV.put(`${KV_DOC_PREFIX}${docKey}`, JSON.stringify({ payload, updatedAtMs }));
}

/* ===========================
   Helpers
   =========================== */

async function normalizeHistoryRecord(raw, defaultDeviceId) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim().slice(0, 300);
  const artist = String(raw.artist || "").trim().slice(0, 300);
  if (!title || !artist) return null;

  const album = String(raw.album || "").trim().slice(0, 300);
  const timestamp = Number(raw.timestamp || raw.timestampMs || Date.now());
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;

  const durationMs = Math.max(0, Math.round(Number(raw.durationMs || 0) || 0));
  const sourcePackage = String(raw.sourcePackage || "").trim().slice(0, 120);
  const artworkUrl = String(raw.artworkUrl || "").trim().slice(0, 800);
  const deviceId = String(raw.deviceId || defaultDeviceId || "").trim().slice(0, 64);
  const songKey = makeSongKey(title, artist);

  let clientKey = String(raw.clientKey || "").trim().slice(0, 128);
  if (!clientKey) {
    const hash = await shortHash(`${songKey}|${Math.floor(timestamp / 1000)}`);
    clientKey = `play_${Math.floor(timestamp / 1000)}_${hash}`;
  }

  return {
    clientKey,
    title,
    artist,
    album,
    timestamp: Math.round(timestamp),
    durationMs,
    sourcePackage,
    artworkUrl,
    deviceId,
    songKey,
  };
}

function sanitizeDDays(items) {
  return items
    .filter((item) => item && typeof item === "object" && String(item.title || "").trim().length > 0)
    .slice(0, 300)
    .map((item) => ({
      id: Number(item.id) || Date.now(),
      title: String(item.title).trim().slice(0, 140),
      date: Number(item.date) || Date.now(),
      isYearly: Boolean(item.isYearly),
      isStartFromDayOne: Boolean(item.isStartFromDayOne),
      isAlarmEnabled: Boolean(item.isAlarmEnabled),
      isArchived: Boolean(item.isArchived),
      emoji: item.emoji ? String(item.emoji).slice(0, 16) : null,
    }));
}

function sanitizePhrases(items) {
  return items
    .filter((item) => item && typeof item === "object" && String(item.text || "").trim().length > 0)
    .slice(0, 300)
    .map((item) => ({
      id: String(item.id || crypto.randomUUID()).slice(0, 80),
      text: String(item.text).trim().slice(0, 500),
      createdAtMillis: Number(item.createdAtMillis) || Date.now(),
    }));
}

function makeSongKey(title, artist) {
  return `${String(title || "").trim().toLowerCase()}|||${String(artist || "").trim().toLowerCase()}`;
}

function stripTitleNoise(title) {
  return String(title || "")
    .replace(/\s*[\(\[\{（【].*?[\)\]\}）】]/g, "")
    .replace(/\s+[-–—]\s+(from\s+|remaster|single|radio\s+edit|version|ver\.?|live|acoustic|feat\.?|ft\.?).*$/i, "")
    .trim();
}

function primaryArtist(artist) {
  return String(artist || "")
    .replace(/\s+(?:-\s*Topic|VEVO)$/i, "")
    .split(/\s*(?:,|\s+및\s+|&|\/|×|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)[0]
    ?.trim() || "";
}

function monthKeyFromMs(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function clampInt(val, min, max, fallback) {
  const n = Number.parseInt(String(val ?? ""), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

async function shortHash(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const bytes = new Uint8Array(buf).slice(0, 8);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function safeEqual(a, b) {
  const ha = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(a))));
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(b))));
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
