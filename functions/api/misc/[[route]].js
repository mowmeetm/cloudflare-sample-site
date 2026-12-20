/**
 * Misc Cloud Sync API (Cloudflare Pages Functions)
 *
 * Route: /api/misc/*
 * Preserves all existing MCP routes handled by functions/_middleware.js untouched.
 *
 * Storage backends (100% Free Tier):
 *   1. Cloudflare D1 (`env.MISC_DB`) — preferred when bound (5M reads/day, 100k writes/day, 5GB free)
 *   2. Cloudflare KV (`env.PLAYMCP_KV`) — automatic fallback using the existing KV namespace
 *
 * Authentication:
 *   Header `Authorization: Bearer <password>` or `X-Misc-Key: <password>`
 *   matched against `env.MISC_SYNC_KEY || env.ADMIN_PASSWORD`.
 */

const DEDUP_WINDOW_MS = 30 * 60 * 1000; // 30 minutes (matches Android MusicHistoryRepository)
const KV_MONTHS_INDEX_KEY = "misc:history:months";
const KV_MONTH_PREFIX = "misc:history:m:";
const KV_DOC_PREFIX = "misc:doc:";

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
    // Public liveness check (reveals no private data)
    if (subPath === "ping" && request.method === "GET") {
      return jsonRes({
        ok: true,
        service: "misc-cloud-sync",
        version: "1.0.0",
        backend: resolveBackendName(env),
        serverTimeMs: Date.now(),
      });
    }

    // All other /api/misc/* routes require sync key / ADMIN_PASSWORD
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
      if (request.method === "GET") {
        return await handleGetMusicHistory(url, env, backend);
      }
      if (request.method === "POST") {
        return await handlePostMusicHistory(request, env, backend);
      }
      if (request.method === "DELETE") {
        return await handleDeleteMusicHistory(url, env, backend);
      }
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
        if (!body || typeof body !== "object") {
          return jsonRes({ ok: false, error: "invalid_json" }, 400);
        }
        const updatedAtMs = Date.now();
        await putDoc(env, backend, "now_playing", body, updatedAtMs);
        return jsonRes({ ok: true, backend, updatedAtMs });
      }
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
      const [history, ddaysDoc, phrasesDoc] = await Promise.all([
        listHistory(env, backend, since, limit),
        getDoc(env, backend, "ddays"),
        getDoc(env, backend, "phrases"),
      ]);
      return jsonRes({
        ok: true,
        backend,
        serverTimeMs: Date.now(),
        history,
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
  ]);
  d1Initialized = true;
}

/* ===========================
   Handlers
   =========================== */

async function handleHealth(env, backend) {
  const [historyCount, ddaysDoc, phrasesDoc] = await Promise.all([
    countHistory(env, backend),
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
  return jsonRes({
    ok: true,
    backend,
    count: items.length,
    items,
    serverTimeMs: Date.now(),
  });
}

async function handlePostMusicHistory(request, env, backend) {
  const body = await request.json().catch(() => null);
  if (!body) {
    return jsonRes({ ok: false, error: "invalid_json" }, 400);
  }

  const rawList = Array.isArray(body)
    ? body
    : Array.isArray(body.items)
      ? body.items
      : body.title && body.artist
        ? [body]
        : null;

  if (!rawList) {
    return jsonRes({ ok: false, error: "invalid_history_payload" }, 400);
  }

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
  if (!clientKey) {
    return jsonRes({ ok: false, error: "missing_client_key" }, 400);
  }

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
   D1 Storage Operations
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

  // KV sharded by YYYY-MM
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
    // Check exact client_key OR 30-min same-song dedup window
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

/* ===========================
   KV Fallback Operations
   =========================== */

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
   Generic Sync Docs (D-Days, Phrases, NowPlaying)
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
   Sanitizers & Helpers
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

function monthKeyFromMs(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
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
