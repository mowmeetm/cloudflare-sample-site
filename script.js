const SESSION_KEY = "misc_cloud_sync_key";

const els = {
  backendPill: document.getElementById("backendPill"),
  authSection: document.getElementById("authSection"),
  authForm: document.getElementById("authForm"),
  syncKeyInput: document.getElementById("syncKeyInput"),
  authError: document.getElementById("authError"),
  dashboardSection: document.getElementById("dashboardSection"),
  statBackend: document.getElementById("statBackend"),
  statBackendHint: document.getElementById("statBackendHint"),
  statHistoryCount: document.getElementById("statHistoryCount"),
  statLyricsCount: document.getElementById("statLyricsCount"),
  statDdayCount: document.getElementById("statDdayCount"),
  statPhraseCount: document.getElementById("statPhraseCount"),
  serverOriginCode: document.getElementById("serverOriginCode"),
  copyOriginBtn: document.getElementById("copyOriginBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  logoutBtn: document.getElementById("logoutBtn"),
  historyList: document.getElementById("historyList"),
  topSongsList: document.getElementById("topSongsList"),
  ddaysList: document.getElementById("ddaysList"),
  phrasesList: document.getElementById("phrasesList"),
};

els.serverOriginCode.textContent = window.location.origin;

async function checkPing() {
  try {
    const res = await fetch("/api/misc/ping");
    const data = await res.json();
    if (data.ok) {
      els.backendPill.textContent = data.backend === "d1" ? "Cloudflare D1 활성" : "Cloudflare KV 활성";
      els.backendPill.className = "pill pill-ok";
    }
  } catch {
    els.backendPill.textContent = "API 오프라인";
  }
}

async function apiGet(path, syncKey) {
  const res = await fetch(path, {
    headers: { "X-Misc-Key": syncKey, Accept: "application/json" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
  return data;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatSource(pkg) {
  if (!pkg) return "기타";
  if (pkg.includes("chrome")) return "PC Chrome";
  if (pkg.includes("desktop")) return "PC";
  if (pkg.includes("youtube.music")) return "Android YTM";
  if (pkg.includes("spotify")) return "Spotify";
  if (pkg.includes("melon")) return "Melon";
  return pkg.split(".").pop() || pkg;
}

function formatRelativeTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHistory(items) {
  if (!items || items.length === 0) {
    els.historyList.innerHTML = `<div class="empty">아직 동기화된 청취 기록이 없습니다. Chrome 확장 프로그램이나 Android 앱에서 동기화를 시작해 보세요.</div>`;
    return;
  }
  els.historyList.innerHTML = items
    .map(
      (item) => `
      <div class="track-row">
        <div class="track-main">
          ${
            item.artworkUrl
              ? `<img class="track-art" src="${escapeHtml(item.artworkUrl)}" alt="" loading="lazy" />`
              : `<div class="track-art"></div>`
          }
          <div class="track-text">
            <div class="track-title">${escapeHtml(item.title)}</div>
            <div class="track-artist">${escapeHtml(item.artist)}${item.album ? ` · ${escapeHtml(item.album)}` : ""}</div>
          </div>
        </div>
        <div class="track-meta">
          <span class="src-badge">${escapeHtml(formatSource(item.sourcePackage))}</span>
          <span class="time-label">${escapeHtml(formatRelativeTime(item.timestamp))}</span>
        </div>
      </div>`
    )
    .join("");
}

function renderTopSongs(songs) {
  if (!songs || songs.length === 0) {
    els.topSongsList.innerHTML = `<div class="empty">최근 30일 기록이 없습니다.</div>`;
    return;
  }
  els.topSongsList.innerHTML = songs
    .slice(0, 10)
    .map(
      (s, i) => `
      <div class="track-row">
        <div class="track-main">
          <strong>#${i + 1}</strong>
          <div class="track-text">
            <div class="track-title">${escapeHtml(s.title)}</div>
            <div class="track-artist">${escapeHtml(s.artist)}</div>
          </div>
        </div>
        <div class="track-meta">
          <span class="src-badge">${s.plays}회</span>
        </div>
      </div>`
    )
    .join("");
}

function renderDdaysAndPhrases(ddays, phrasesObj) {
  const activeDdays = (ddays || []).filter((d) => !d.isArchived);
  if (activeDdays.length === 0) {
    els.ddaysList.innerHTML = `<div class="empty">동기화된 디데이가 없습니다.</div>`;
  } else {
    els.ddaysList.innerHTML = activeDdays
      .slice(0, 8)
      .map((d) => {
        const diff = Math.ceil((d.date - Date.now()) / 86400000);
        const tag = diff > 0 ? `D-${diff}` : diff === 0 ? "D-Day" : `D+${Math.abs(diff)}`;
        return `<span class="dday-chip">${escapeHtml(d.emoji || "📅")} ${escapeHtml(d.title)} <strong>${tag}</strong></span>`;
      })
      .join("");
  }

  const phrases = phrasesObj?.phrases || [];
  if (phrases.length === 0) {
    els.phrasesList.innerHTML = `<div class="empty">동기화된 문구가 없습니다.</div>`;
  } else {
    els.phrasesList.innerHTML = phrases
      .slice(0, 5)
      .map((p) => `<div class="quote-item">“${escapeHtml(p.text)}”</div>`)
      .join("");
  }
}

async function loadDashboard(syncKey) {
  const [health, bundle, stats] = await Promise.all([
    apiGet("/api/misc/health", syncKey),
    apiGet("/api/misc/sync/bundle?limit=60", syncKey),
    apiGet("/api/misc/music/stats?days=30", syncKey),
  ]);

  els.statBackend.textContent = health.backend === "d1" ? "D1 (SQLite)" : "KV (자동 폴백)";
  els.statBackendHint.textContent =
    health.backend === "d1" ? "일 500만 읽기 · 10만 쓰기 무료" : "PLAYMCP_KV 공유 중 · D1 바인딩 시 자동 전환";
  els.statHistoryCount.textContent = String(health.counts?.musicHistory ?? 0);
  if (els.statLyricsCount) els.statLyricsCount.textContent = String(health.counts?.customLyrics ?? 0);
  els.statDdayCount.textContent = String(health.counts?.ddays ?? 0);
  els.statPhraseCount.textContent = String(health.counts?.phrases ?? 0);

  renderHistory(bundle.history || []);
  renderTopSongs(stats.topSongs || []);
  renderDdaysAndPhrases(bundle.ddays?.items || [], bundle.phrases);

  els.authSection.hidden = true;
  els.dashboardSection.hidden = false;
}

els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = els.syncKeyInput.value.trim();
  if (!key) return;
  els.authError.hidden = true;
  try {
    await loadDashboard(key);
    sessionStorage.setItem(SESSION_KEY, key);
  } catch (err) {
    els.authError.textContent = `인증 실패: ${err.message}`;
    els.authError.hidden = false;
  }
});

els.refreshBtn.addEventListener("click", async () => {
  const key = sessionStorage.getItem(SESSION_KEY);
  if (key) await loadDashboard(key).catch(() => {});
});

els.copyOriginBtn.addEventListener("click", async () => {
  await navigator.clipboard.writeText(window.location.origin).catch(() => {});
  els.copyOriginBtn.textContent = "복사됨!";
  setTimeout(() => {
    els.copyOriginBtn.textContent = "주소 복사";
  }, 1400);
});

els.logoutBtn.addEventListener("click", () => {
  sessionStorage.removeItem(SESSION_KEY);
  els.syncKeyInput.value = "";
  els.dashboardSection.hidden = true;
  els.authSection.hidden = false;
});

checkPing();
const savedKey = sessionStorage.getItem(SESSION_KEY);
if (savedKey) {
  loadDashboard(savedKey).catch(() => {
    sessionStorage.removeItem(SESSION_KEY);
  });
}
