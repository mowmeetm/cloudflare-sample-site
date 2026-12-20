const SESSION_KEY = "misc_cloud_sync_key";
const LOCAL_DRAFT_KEY = "misc_editor_draft_v1";
const THEME_KEY = "misc_editor_theme_v1";

const els = {
  docTitleInput: document.getElementById("docTitleInput"),
  formatToggleBtn: document.getElementById("formatToggleBtn"),
  viewModeGroup: document.getElementById("viewModeGroup"),
  workspace: document.getElementById("workspace"),
  editor: document.getElementById("editorTextarea"),
  preview: document.getElementById("previewArticle"),
  openFileBtn: document.getElementById("openFileBtn"),
  newFileBtn: document.getElementById("newFileBtn"),
  hiddenFileInput: document.getElementById("hiddenFileInput"),
  saveCloudBtn: document.getElementById("saveCloudBtn"),
  downloadBtn: document.getElementById("downloadBtn"),
  copyBtn: document.getElementById("copyBtn"),
  zenBtn: document.getElementById("zenBtn"),
  themeBtn: document.getElementById("themeBtn"),
  saveIndicator: document.getElementById("saveIndicator"),
  statChars: document.getElementById("statChars"),
  statWords: document.getElementById("statWords"),
  statLines: document.getElementById("statLines"),
  statRead: document.getElementById("statRead"),
  toast: document.getElementById("toast"),
  dropOverlay: document.getElementById("dropOverlay"),
  openDrawerBtn: document.getElementById("openDrawerBtn"),
  closeDrawerBtn: document.getElementById("closeDrawerBtn"),
  drawerBackdrop: document.getElementById("drawerBackdrop"),
  vaultDrawer: document.getElementById("vaultDrawer"),
  vaultAuthBox: document.getElementById("vaultAuthBox"),
  vaultAuthForm: document.getElementById("vaultAuthForm"),
  vaultKeyInput: document.getElementById("vaultKeyInput"),
  vaultAuthError: document.getElementById("vaultAuthError"),
  vaultListBox: document.getElementById("vaultListBox"),
  vaultSearchInput: document.getElementById("vaultSearchInput"),
  vaultNotesList: document.getElementById("vaultNotesList"),
  newMdVaultBtn: document.getElementById("newMdVaultBtn"),
  newTxtVaultBtn: document.getElementById("newTxtVaultBtn"),
  createModalBackdrop: document.getElementById("createModalBackdrop"),
  closeCreateModalBtn: document.getElementById("closeCreateModalBtn"),
  createFormatGroup: document.getElementById("createFormatGroup"),
  createFilenameInput: document.getElementById("createFilenameInput"),
  createFilenameExt: document.getElementById("createFilenameExt"),
  createTemplateGroup: document.getElementById("createTemplateGroup"),
  createToDiskBtn: document.getElementById("createToDiskBtn"),
  createInEditorBtn: document.getElementById("createInEditorBtn"),
};

let createDraft = {
  format: "md",
  template: "blank",
};

let state = {
  id: null,
  title: "제목 없음",
  format: "md", // "md" | "txt"
  mode: "write", // "write" | "split" | "preview"
  fileHandle: null,
  cloudNotes: [],
  dirty: false,
};

let draftTimer = null;
let toastTimer = null;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 1900);
}

/* ===========================
   Theme & Layout Mode
   =========================== */

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") {
    applyTheme(saved);
  } else {
    const prefersLight = window.matchMedia?.("(prefers-color-scheme: light)").matches;
    applyTheme(prefersLight ? "light" : "dark");
  }
}

function setFormat(fmt) {
  state.format = fmt === "txt" ? "txt" : "md";
  els.formatToggleBtn.textContent = `.${state.format}`;
  els.viewModeGroup.style.display = state.format === "txt" ? "none" : "inline-flex";
  updateWorkspaceClass();
  renderPreview();
  scheduleLocalDraft();
}

function setViewMode(mode) {
  state.mode = mode;
  els.viewModeGroup.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  updateWorkspaceClass();
  if (mode !== "write") renderPreview();
}

function updateWorkspaceClass() {
  els.workspace.className =
    state.format === "txt" ? "workspace mode-txt" : `workspace mode-${state.mode}`;
}

/* ===========================
   Markdown Renderer (Safe & Complete)
   =========================== */

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeUrl(url) {
  const trimmed = String(url || "").trim();
  if (/^(https?:|mailto:|\/|#)/i.test(trimmed)) return trimmed;
  return "#";
}

function renderInline(raw) {
  let s = escapeHtml(raw);
  // Inline code first (protect content)
  const codeSlots = [];
  s = s.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  // Images
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => `<img src="${escapeHtml(safeUrl(url))}" alt="${alt}" loading="lazy" />`);
  // Links
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, url) => `<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noreferrer">${text}</a>`);
  // Bold + Italic
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSlots[Number(idx)] || "");
  return s;
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const codeText = escapeHtml(codeLines.join("\n"));
      out.push(
        `<div class="code-wrap"><button class="code-copy-btn" type="button">복사</button><pre><code>${codeText}</code></pre></div>`
      );
      continue;
    }

    // Blank line
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // Heading
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    // Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const parseRow = (row) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((r) => `<tr>${headers.map((_, idx) => `<td>${renderInline(r[idx] || "")}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${markdownToHtml(quoteLines.join("\n"))}</blockquote>`);
      continue;
    }

    // Unordered / Task list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const lineIdx = i;
        const content = lines[i].replace(/^\s*[-*+]\s+/, "");
        const task = content.match(/^\[([ xX])\]\s*(.*)$/);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(
            `<li class="task-item ${checked ? "checked" : ""}"><input type="checkbox" data-line="${lineIdx}" ${checked ? "checked" : ""} /><span>${renderInline(task[2])}</span></li>`
          );
        } else {
          items.push(`<li>${renderInline(content)}</li>`);
        }
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^(#{1,4}\s|```|\s*[-*+]\s|\s*\d+\.\s|\s*>\s?|(\s*[-*_]\s*){3,}$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    out.push(`<p>${paraLines.map(renderInline).join("<br />")}</p>`);
  }

  return out.join("\n");
}

function renderPreview() {
  if (state.format === "txt") return;
  const text = els.editor.value;
  els.preview.innerHTML = text.trim()
    ? markdownToHtml(text)
    : `<p style="color:var(--text-faint)">미리볼 내용이 없습니다.</p>`;
}

/* ===========================
   Stats & Local Draft
   =========================== */

function updateStats() {
  const text = els.editor.value;
  const chars = text.length;
  const charsNoSpace = text.replace(/\s/g, "").length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lines = text ? text.split("\n").length : 1;
  const mins = Math.max(0, Math.round(charsNoSpace / 500));

  els.statChars.textContent = `${chars.toLocaleString()}자 (공백제외 ${charsNoSpace.toLocaleString()})`;
  els.statWords.textContent = `${words.toLocaleString()}단어`;
  els.statLines.textContent = `${lines.toLocaleString()}줄`;
  els.statRead.textContent = mins < 1 ? "1분 미만" : `약 ${mins}분`;
}

function scheduleLocalDraft() {
  state.dirty = true;
  els.saveIndicator.textContent = "편집 중…";
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    localStorage.setItem(
      LOCAL_DRAFT_KEY,
      JSON.stringify({
        id: state.id,
        title: els.docTitleInput.value.trim() || "제목 없음",
        format: state.format,
        content: els.editor.value,
        savedAt: Date.now(),
      })
    );
    els.saveIndicator.textContent = state.id ? "임시 저장됨 (클라우드 저장 가능)" : "로컬 자동 저장됨";
  }, 350);
}

/* ===========================
   Local File Open / Save / Drag&Drop
   =========================== */

function loadTextAsDocument(filename, content, fileHandle = null) {
  const isTxt = /\.txt$/i.test(filename);
  const cleanTitle = filename.replace(/\.(md|markdown|txt)$/i, "") || "제목 없음";
  state.id = null;
  state.fileHandle = fileHandle;
  state.title = cleanTitle;
  els.docTitleInput.value = cleanTitle;
  els.editor.value = content;
  setFormat(isTxt ? "txt" : "md");
  updateStats();
  renderPreview();
  scheduleLocalDraft();
  showToast(`'${filename}' 열기 완료`);
}

async function openLocalFile() {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: "Markdown / Text", accept: { "text/plain": [".md", ".markdown", ".txt"] } }],
      });
      const file = await handle.getFile();
      loadTextAsDocument(file.name, await file.text(), handle);
      return;
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  }
  els.hiddenFileInput.click();
}

function buildStarterContent(title, format, template) {
  const today = new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
  if (template === "blank") return "";
  if (format === "txt") {
    if (template === "checklist") {
      return `${title}\n${today}\n\n[ ] 할 일 1\n[ ] 할 일 2\n[ ] 할 일 3\n`;
    }
    return `${title}\n${today}\n--------------------------------\n\n`;
  }
  if (template === "checklist") {
    return `# ${title}\n\n> ${today}\n\n- [ ] 첫 번째 항목\n- [ ] 두 번째 항목\n- [ ] 세 번째 항목\n`;
  }
  return `# ${title}\n\n> ${today}\n\n## 메모\n\n내용을 작성하세요.\n`;
}

function createFreshDocument({ title, format, template = "blank", fileHandle = null }) {
  const fmt = format === "txt" ? "txt" : "md";
  const cleanTitle = String(title || "").trim().replace(/\.(md|markdown|txt)$/i, "") || "제목 없음";
  const starter = buildStarterContent(cleanTitle, fmt, template);
  state.id = null;
  state.fileHandle = fileHandle;
  state.title = cleanTitle;
  els.docTitleInput.value = cleanTitle;
  els.editor.value = starter;
  setFormat(fmt);
  updateStats();
  renderPreview();
  scheduleLocalDraft();
  els.editor.focus();
  return { filename: `${cleanTitle}.${fmt}`, content: starter };
}

function openCreateModal(defaultFormat = state.format) {
  createDraft.format = defaultFormat === "txt" ? "txt" : "md";
  createDraft.template = "blank";
  els.createFilenameInput.value = "";
  updateCreateModalUi();
  els.createModalBackdrop.hidden = false;
  setTimeout(() => els.createFilenameInput.focus(), 20);
}

function closeCreateModal() {
  els.createModalBackdrop.hidden = true;
}

function updateCreateModalUi() {
  els.createFormatGroup.querySelectorAll(".fmt-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.fmt === createDraft.format);
  });
  els.createTemplateGroup.querySelectorAll(".tpl-pill").forEach((pill) => {
    pill.classList.toggle("active", pill.dataset.tpl === createDraft.template);
  });
  els.createFilenameExt.textContent = `.${createDraft.format}`;
}

async function writeFileToDiskWithPicker(filename, format, content) {
  const mime = format === "md" ? "text/markdown" : "text/plain";
  const ext = format === "md" ? ".md" : ".txt";
  const desc = format === "md" ? "Markdown 파일 (.md)" : "텍스트 파일 (.txt)";

  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: desc, accept: { [mime]: [ext] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return { saved: true, handle, name: handle.name || filename };
    } catch (e) {
      if (e?.name === "AbortError") return { saved: false, cancelled: true };
    }
  }

  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
  return { saved: true, handle: null, name: filename };
}

async function saveLocalFile() {
  const title = (els.docTitleInput.value.trim() || "untitled").replace(/[\\/:*?"<>|]/g, "_");
  const filename = `${title}.${state.format}`;
  const content = els.editor.value;

  if (state.fileHandle && state.fileHandle.createWritable) {
    try {
      const writable = await state.fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      els.saveIndicator.textContent = `${filename} 저장 완료`;
      showToast(`${filename} 파일에 저장했습니다`);
      return;
    } catch {}
  }

  const res = await writeFileToDiskWithPicker(filename, state.format, content);
  if (res.cancelled) return;
  if (res.handle) {
    state.fileHandle = res.handle;
    const cleanTitle = res.name.replace(/\.(md|markdown|txt)$/i, "");
    if (cleanTitle) {
      state.title = cleanTitle;
      els.docTitleInput.value = cleanTitle;
    }
    els.saveIndicator.textContent = `${res.name} 저장 완료`;
    showToast(`${res.name} 파일로 저장했습니다`);
  } else {
    els.saveIndicator.textContent = `${res.name} 다운로드됨`;
    showToast(`${res.name} 파일 생성 완료`);
  }
}

/* ===========================
   Cloudflare D1 Notes Vault
   =========================== */

function getSyncKey() {
  return sessionStorage.getItem(SESSION_KEY) || "";
}

async function vaultFetch(path, options = {}) {
  const key = getSyncKey();
  const res = await fetch(path, {
    ...options,
    headers: {
      "X-Misc-Key": key,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

async function loadCloudNotes() {
  const data = await vaultFetch("/api/misc/notes");
  state.cloudNotes = data.items || [];
  els.vaultAuthBox.hidden = true;
  els.vaultListBox.hidden = false;
  els.saveCloudBtn.hidden = false;
  renderVaultNotes();
}

function renderVaultNotes() {
  const q = els.vaultSearchInput.value.trim().toLowerCase();
  const filtered = state.cloudNotes.filter(
    (n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)
  );
  if (filtered.length === 0) {
    els.vaultNotesList.innerHTML = `<p style="color:var(--text-soft);font-size:12.5px;padding:8px 4px">저장된 클라우드 문서가 없습니다.</p>`;
    return;
  }
  els.vaultNotesList.innerHTML = filtered
    .map(
      (n) => `
      <div class="note-item ${n.id === state.id ? "active" : ""}" data-id="${escapeHtml(n.id)}">
        <div class="note-meta">
          <div class="note-name">${escapeHtml(n.title)}.${escapeHtml(n.format)}</div>
          <div class="note-sub">${new Date(n.updatedAtMs).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
        </div>
        <button class="note-del" data-del="${escapeHtml(n.id)}" title="삭제">✕</button>
      </div>`
    )
    .join("");
}

async function saveToCloud() {
  if (!getSyncKey()) {
    openDrawer();
    return;
  }
  const title = els.docTitleInput.value.trim() || "제목 없음";
  els.saveIndicator.textContent = "클라우드 저장 중…";
  try {
    const res = await vaultFetch("/api/misc/notes", {
      method: "PUT",
      body: JSON.stringify({
        id: state.id,
        title,
        format: state.format,
        content: els.editor.value,
      }),
    });
    if (res.note?.id) state.id = res.note.id;
    els.saveIndicator.textContent = "Cloudflare D1 저장됨";
    showToast("클라우드에 저장했습니다");
    await loadCloudNotes();
  } catch (err) {
    showToast(`클라우드 저장 실패: ${err.message}`);
  }
}

function openDrawer() {
  els.drawerBackdrop.hidden = false;
  els.vaultDrawer.classList.add("open");
  els.vaultDrawer.setAttribute("aria-hidden", "false");
  if (getSyncKey()) loadCloudNotes().catch(() => {});
}

function closeDrawer() {
  els.drawerBackdrop.hidden = true;
  els.vaultDrawer.classList.remove("open");
  els.vaultDrawer.setAttribute("aria-hidden", "true");
}

/* ===========================
   Editor Ergonomics & Shortcuts
   =========================== */

function wrapSelection(before, after = before) {
  const ta = els.editor;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const selected = ta.value.slice(start, end);
  ta.setRangeText(`${before}${selected}${after}`, start, end, "select");
  ta.selectionStart = start + before.length;
  ta.selectionEnd = end + before.length;
  ta.focus();
  updateStats();
  renderPreview();
  scheduleLocalDraft();
}

els.editor.addEventListener("keydown", (e) => {
  if (e.key === "Tab") {
    e.preventDefault();
    const ta = els.editor;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    ta.setRangeText("  ", start, end, "end");
    updateStats();
    renderPreview();
    scheduleLocalDraft();
  }
});

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (e.shiftKey && getSyncKey()) saveToCloud();
    else saveLocalFile();
  } else if (mod && e.key.toLowerCase() === "b" && state.format === "md") {
    e.preventDefault();
    wrapSelection("**");
  } else if (mod && e.key.toLowerCase() === "i" && state.format === "md") {
    e.preventDefault();
    wrapSelection("*");
  } else if (mod && e.key.toLowerCase() === "k" && state.format === "md") {
    e.preventDefault();
    wrapSelection("[", "](https://)");
  } else if (e.altKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    openCreateModal(state.format);
  } else if (e.altKey && e.key.toLowerCase() === "z") {
    e.preventDefault();
    document.body.classList.toggle("zen");
    els.zenBtn.classList.toggle("active", document.body.classList.contains("zen"));
  } else if (e.key === "Escape") {
    if (!els.createModalBackdrop.hidden) {
      closeCreateModal();
    } else if (document.body.classList.contains("zen")) {
      document.body.classList.remove("zen");
      els.zenBtn.classList.remove("active");
    }
  }
});

/* ===========================
   Events Wiring
   =========================== */

els.editor.addEventListener("input", () => {
  updateStats();
  if (state.mode !== "write") renderPreview();
  scheduleLocalDraft();
});

els.docTitleInput.addEventListener("input", () => {
  state.title = els.docTitleInput.value;
  scheduleLocalDraft();
});

els.formatToggleBtn.addEventListener("click", () => {
  setFormat(state.format === "md" ? "txt" : "md");
});

els.viewModeGroup.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (btn?.dataset.mode) setViewMode(btn.dataset.mode);
});

els.newFileBtn.addEventListener("click", () => openCreateModal(state.format));
els.closeCreateModalBtn.addEventListener("click", closeCreateModal);
els.createModalBackdrop.addEventListener("click", (e) => {
  if (e.target === els.createModalBackdrop) closeCreateModal();
});
els.createFormatGroup.addEventListener("click", (e) => {
  const card = e.target.closest(".fmt-card");
  if (!card?.dataset.fmt) return;
  createDraft.format = card.dataset.fmt;
  updateCreateModalUi();
});
els.createTemplateGroup.addEventListener("click", (e) => {
  const pill = e.target.closest(".tpl-pill");
  if (!pill?.dataset.tpl) return;
  createDraft.template = pill.dataset.tpl;
  updateCreateModalUi();
});
els.createFilenameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    els.createInEditorBtn.click();
  }
});
els.createInEditorBtn.addEventListener("click", () => {
  const rawName = els.createFilenameInput.value.trim() || "제목 없음";
  const created = createFreshDocument({
    title: rawName,
    format: createDraft.format,
    template: createDraft.template,
  });
  closeCreateModal();
  showToast(`${created.filename} 문서를 생성했습니다`);
});
els.createToDiskBtn.addEventListener("click", async () => {
  const rawName = (els.createFilenameInput.value.trim() || "untitled").replace(/[\\/:*?"<>|]/g, "_");
  const cleanTitle = rawName.replace(/\.(md|markdown|txt)$/i, "") || "untitled";
  const fmt = createDraft.format;
  const filename = `${cleanTitle}.${fmt}`;
  const content = buildStarterContent(cleanTitle, fmt, createDraft.template);
  const res = await writeFileToDiskWithPicker(filename, fmt, content);
  if (res.cancelled) return;
  createFreshDocument({
    title: res.name.replace(/\.(md|markdown|txt)$/i, "") || cleanTitle,
    format: fmt,
    template: createDraft.template,
    fileHandle: res.handle || null,
  });
  els.editor.value = content;
  updateStats();
  renderPreview();
  closeCreateModal();
  els.saveIndicator.textContent = `${res.name} 생성 완료`;
  showToast(`${res.name} 파일을 PC에 생성했습니다`);
});

els.openFileBtn.addEventListener("click", openLocalFile);
els.hiddenFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) loadTextAsDocument(file.name, await file.text());
  e.target.value = "";
});

els.downloadBtn.addEventListener("click", saveLocalFile);
els.saveCloudBtn.addEventListener("click", saveToCloud);

els.copyBtn.addEventListener("click", async () => {
  await navigator.clipboard.writeText(els.editor.value).catch(() => {});
  showToast("본문을 클립보드에 복사했습니다");
});

els.zenBtn.addEventListener("click", () => {
  document.body.classList.toggle("zen");
  els.zenBtn.classList.toggle("active", document.body.classList.contains("zen"));
});

els.themeBtn.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  applyTheme(cur === "light" ? "dark" : "light");
});

// Interactive task checkbox & code copy in preview
els.preview.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest(".code-copy-btn");
  if (copyBtn) {
    const code = copyBtn.parentElement?.querySelector("code")?.textContent || "";
    await navigator.clipboard.writeText(code).catch(() => {});
    copyBtn.textContent = "복사됨";
    setTimeout(() => { copyBtn.textContent = "복사"; }, 1200);
    return;
  }

  const cb = e.target.closest('input[type="checkbox"][data-line]');
  if (cb) {
    const idx = Number(cb.dataset.line);
    const lines = els.editor.value.split("\n");
    if (idx >= 0 && idx < lines.length) {
      lines[idx] = cb.checked
        ? lines[idx].replace(/\[\s\]/, "[x]")
        : lines[idx].replace(/\[[xX]\]/, "[ ]");
      els.editor.value = lines.join("\n");
      renderPreview();
      scheduleLocalDraft();
    }
  }
});

// Drawer events
els.openDrawerBtn.addEventListener("click", openDrawer);
els.closeDrawerBtn.addEventListener("click", closeDrawer);
els.drawerBackdrop.addEventListener("click", closeDrawer);

els.vaultAuthForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = els.vaultKeyInput.value.trim();
  if (!key) return;
  els.vaultAuthError.hidden = true;
  sessionStorage.setItem(SESSION_KEY, key);
  try {
    await loadCloudNotes();
  } catch (err) {
    sessionStorage.removeItem(SESSION_KEY);
    els.vaultAuthError.textContent = `인증 실패: ${err.message}`;
    els.vaultAuthError.hidden = false;
  }
});

els.vaultSearchInput.addEventListener("input", renderVaultNotes);

els.newMdVaultBtn.addEventListener("click", () => {
  closeDrawer();
  openCreateModal("md");
});
els.newTxtVaultBtn.addEventListener("click", () => {
  closeDrawer();
  openCreateModal("txt");
});

els.vaultNotesList.addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".note-del");
  if (delBtn) {
    e.stopPropagation();
    const id = delBtn.dataset.del;
    if (!id) return;
    await vaultFetch(`/api/misc/notes?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    if (state.id === id) state.id = null;
    await loadCloudNotes();
    showToast("문서를 삭제했습니다");
    return;
  }

  const row = e.target.closest(".note-item");
  if (row?.dataset.id) {
    const note = state.cloudNotes.find((n) => n.id === row.dataset.id);
    if (note) {
      state.id = note.id;
      state.fileHandle = null;
      els.docTitleInput.value = note.title;
      els.editor.value = note.content;
      setFormat(note.format);
      updateStats();
      renderPreview();
      closeDrawer();
    }
  }
});

// Drag & Drop local files
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  els.dropOverlay.hidden = false;
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropOverlay.hidden = true;
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (file) loadTextAsDocument(file.name, await file.text());
});

// Init
initTheme();
try {
  const saved = JSON.parse(localStorage.getItem(LOCAL_DRAFT_KEY) || "null");
  if (saved) {
    state.id = saved.id || null;
    els.docTitleInput.value = saved.title || "제목 없음";
    els.editor.value = saved.content || "";
    setFormat(saved.format || "md");
  }
} catch {}
if (getSyncKey()) {
  loadCloudNotes().catch(() => {});
}
updateStats();
renderPreview();
