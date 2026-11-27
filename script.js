(() => {
  const models = window.AI_MODELS || [];
  const meta = window.AI_BENCHMARK_META;
  const EFFORT_ORDER = window.EFFORT_ORDER;
  const EFFORT_LABELS = window.EFFORT_LABELS;

  const coreModels = models.filter((m) => m.group === "core");
  const frontierModels = models.filter((m) => m.group === "core" || m.group === "frontier");
  const cornerModels = models.filter((m) => m.group === "corner");

  const getHighestEffortKey = (model) => {
    const keys = Object.keys(model.efforts);
    return keys.sort((a, b) => EFFORT_ORDER.indexOf(b) - EFFORT_ORDER.indexOf(a))[0];
  };

  // --- Theme ---
  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle-btn");
  const applyTheme = (mode) => {
    if (mode === "dark") {
      root.setAttribute("data-theme", "dark");
      if (themeBtn) themeBtn.textContent = "라이트 모드";
    } else {
      root.removeAttribute("data-theme");
      if (themeBtn) themeBtn.textContent = "다크 모드";
    }
  };
  applyTheme(localStorage.getItem("atelier-theme") || "light");
  themeBtn?.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem("atelier-theme", next);
    applyTheme(next);
    renderChart();
  });

  // --- 1. Instant Advisor ---
  const ADVISOR_PICKS = {
    balanced: {
      modelId: "gemini-4-neon",
      effort: "high",
      badge: "Gemini 주력 추천",
      reason:
        "Gemini 4 Carbon(High)과 지능 동점(60)이면서 작업 시간은 2.7배 빠르고(14.7분 vs 39.8분) 태스크 비용은 절반 이하($3.74)입니다."
    },
    "max-iq": {
      modelId: "claude-fable-5-2",
      effort: "max",
      badge: "AA 전체 1위",
      reason:
        "현시점 AA 지능 65점으로 단독 1위입니다. 단, 작업 시간 40.3분·비용 $26.54로 매우 무거우므로 최고 난이도 과제에만 권장합니다."
    },
    fast: {
      modelId: "gemini-4-hydrogen",
      effort: "high",
      badge: "177 tok/s 초고속",
      reason:
        "초당 177토큰의 압도적 출력 속도와 8.0분 완료 시간으로 코딩·에이전트 반복 작업에 최적입니다. 가벼운 작업은 Medium(3.9분)으로 낮추세요."
    },
    "low-token": {
      modelId: "gpt-6-2-astra",
      effort: "xhigh",
      badge: "토큰 극소화 · 62점",
      reason:
        "추정 ~35M 토큰(Max도 65.8M)만으로 AA 62점을 찍는 초고효율 추론 모델입니다. Gemini 4 Neon(Xhigh, 283M) 대비 토큰 사용량이 약 1/8 수준입니다."
    },
    budget: {
      modelId: "gpt-6-2-sol",
      effort: "max",
      badge: "태스크당 $1.01",
      reason:
        "단 $1.01(High는 $0.56)에 AA 57점, 11.2분, 60.9M 토큰을 기록해 55점 이상 구간에서 압도적인 가성비를 보여줍니다."
    },
    deep: {
      modelId: "gemini-4-carbon",
      effort: "high",
      badge: "물리·터미널 특화",
      reason:
        "CritPt v2 물리 추론(69.0%)과 Terminal-Bench 4.1(66.2%)에서 Google 라인업 최고 성능을 발휘하는 장기 추론 특화 모델입니다."
    }
  };

  const advisorEl = document.getElementById("advisor-result");
  const intentBtns = document.querySelectorAll("#intent-pills .intent-pill");

  const renderAdvisor = (intentKey) => {
    const pick = ADVISOR_PICKS[intentKey];
    const model = models.find((m) => m.id === pick.modelId);
    if (!model || !advisorEl) return;
    const stat = model.efforts[pick.effort];

    advisorEl.innerHTML = `
      <div class="advisor-pick-head">
        <a href="${model.aaUrl}" target="_blank" rel="noopener noreferrer" class="advisor-pick-name">
          ${model.koName} (${EFFORT_LABELS[pick.effort]}) ↗
        </a>
        <span class="advisor-pick-badge">${pick.badge}</span>
      </div>
      <p class="advisor-pick-reason">${pick.reason}</p>
      <div class="advisor-pick-metrics">
        <span>AA <b>${stat.aa}</b></span>
        <span>시간 <b>${stat.timeMin}분</b></span>
        <span>토큰 <b>${stat.tokensEst ? "~" : ""}${stat.tokensM}M</b>${stat.tokensEst ? " (추정)" : ""}</span>
        <span>비용 <b>$${stat.costUsd.toFixed(2)}</b></span>
      </div>
    `;
  };

  intentBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      intentBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderAdvisor(btn.dataset.intent);
    });
  });

  // --- 2. Core Gemini 4 Trio Cards ---
  const coreState = {};
  coreModels.forEach((m) => {
    coreState[m.id] = getHighestEffortKey(m);
  });

  const coreGrid = document.getElementById("core-cards-grid");

  const renderCoreCards = () => {
    if (!coreGrid) return;
    coreGrid.innerHTML = coreModels
      .map((model) => {
        const effortKey = coreState[model.id];
        const stat = model.efforts[effortKey];
        const availableEfforts = EFFORT_ORDER.filter((k) => model.efforts[k]);
        const delta = stat.aa - meta.medianIntelligence;
        const deltaText = delta >= 0 ? `중앙값 +${delta}` : `중앙값 ${delta}`;
        const barPct = Math.min(100, Math.round((stat.aa / 70) * 100));
        const medianPct = Math.round((meta.medianIntelligence / 70) * 100);

        return `
          <article class="element-card" style="--card-accent: ${model.accent};" data-model-id="${model.id}">
            <div class="card-top">
              <div class="element-plaque" aria-hidden="true">
                <span class="plaque-no">${model.atomicNo}</span>
                <span class="plaque-sym">${model.symbol}</span>
              </div>
              <div class="card-identity">
                <div class="card-name-row">
                  <h3 class="card-name">${model.koName}</h3>
                  <span class="card-release">${model.releaseDate}</span>
                </div>
                <p class="card-tagline">${model.tagline}</p>
              </div>
              <a href="${model.aaUrl}" target="_blank" rel="noopener noreferrer" class="aa-mini-link" title="Artificial Analysis 상세 보기">
                AA ↗
              </a>
            </div>

            <div class="effort-tabs" role="tablist" aria-label="${model.koName} 사고 수준">
              ${availableEfforts
                .map(
                  (k) => `
                  <button
                    type="button"
                    class="effort-tab ${k === effortKey ? "active" : ""}"
                    data-card-model="${model.id}"
                    data-card-effort="${k}"
                  >
                    ${EFFORT_LABELS[k]}
                  </button>`
                )
                .join("")}
            </div>

            <div>
              <div class="aa-hero-metric">
                <div class="aa-score-group">
                  <span class="aa-score-num">${stat.aa}</span>
                  <span class="aa-score-label">AA 지능 지수</span>
                </div>
                <span class="aa-delta">${deltaText}</span>
              </div>
              <div class="score-bar-track" style="margin-top: 10px;" title="세로선은 전체 비교군 중앙값(44)">
                <div class="score-bar-fill" style="width: ${barPct}%;"></div>
                <div class="score-bar-median" style="left: ${medianPct}%;"></div>
              </div>
            </div>

            <div class="metric-grid">
              <div class="metric-box">
                <span class="metric-k">작업 시간</span>
                <span class="metric-v">${stat.timeMin.toFixed(1)}분</span>
                <span class="metric-sub">TTFT ${stat.ttftSec.toFixed(1)}s</span>
              </div>
              <div class="metric-box">
                <span class="metric-k">
                  출력 토큰
                  ${stat.tokensEst ? '<span class="est-tag" title="작업시간×속도 비례 추정치">추정</span>' : ""}
                </span>
                <span class="metric-v">${stat.tokensEst ? "~" : ""}${stat.tokensM}M</span>
                <span class="metric-sub">${stat.speedTps} tok/s</span>
              </div>
              <div class="metric-box">
                <span class="metric-k">태스크당 비용</span>
                <span class="metric-v">$${stat.costUsd.toFixed(2)}</span>
                <span class="metric-sub">AA 가중 평균</span>
              </div>
              <div class="metric-box">
                <span class="metric-k">API 단가 (1M)</span>
                <span class="metric-v">$${model.inputPrice.toFixed(2)} / $${model.outputPrice.toFixed(0)}</span>
                <span class="metric-sub">컨텍스트 ${model.context}</span>
              </div>
            </div>

            <div class="card-foot">
              <span>추천 용도: ${model.bestFor.join(" · ")}</span>
              <span class="mono">${EFFORT_LABELS[effortKey]}</span>
            </div>
          </article>
        `;
      })
      .join("");

    coreGrid.querySelectorAll(".effort-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        coreState[btn.dataset.cardModel] = btn.dataset.cardEffort;
        document.querySelectorAll("[data-sync]").forEach((s) => s.classList.remove("active"));
        renderCoreCards();
      });
    });
  };

  document.querySelectorAll("[data-sync]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.sync;
      document.querySelectorAll("[data-sync]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      coreModels.forEach((m) => {
        if (mode === "top") {
          coreState[m.id] = getHighestEffortKey(m);
        } else if (m.efforts[mode]) {
          coreState[m.id] = mode;
        } else {
          coreState[m.id] = getHighestEffortKey(m);
        }
      });
      renderCoreCards();
    });
  });

  // --- 3. Interactive Frontier Trajectory Scatter Chart ---
  let activeXAxis = "timeMin";
  let only54Plus = false;
  const activeLabs = new Set(["Google", "OpenAI", "Anthropic"]);

  const svg = document.getElementById("frontier-svg");
  const tooltip = document.getElementById("chart-tooltip");
  const chartStage = document.getElementById("chart-stage");

  const X_CONFIG = {
    timeMin: { label: "작업 완료 시간 (분 / 태스크 · 낮을수록 빠름)", unit: "분", max: 44 },
    tokensM: { label: "AA 평가 출력 토큰 (M · 낮을수록 간결)", unit: "M", max: 360 },
    costUsd: { label: "태스크당 비용 (USD · 낮을수록 저렴)", unit: "$", max: 28 }
  };

  const renderChart = () => {
    if (!svg) return;
    const width = 920;
    const height = 410;
    const pad = { top: 24, right: 34, bottom: 52, left: 56 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const xCfg = X_CONFIG[activeXAxis];
    const yMin = only54Plus ? 52 : 24;
    const yMax = 67;

    const xScale = (val) => pad.left + (Math.min(val, xCfg.max) / xCfg.max) * plotW;
    const yScale = (val) => pad.top + plotH - ((val - yMin) / (yMax - yMin)) * plotH;

    const isDark = root.getAttribute("data-theme") === "dark";
    const gridColor = isDark ? "rgba(243,241,236,0.09)" : "rgba(18,19,21,0.08)";
    const textColor = isDark ? "#8e8a82" : "#6f6c65";
    const refColor = isDark ? "#f37950" : "#df572a";

    const yTicks = only54Plus ? [54, 56, 58, 60, 62, 65] : [30, 40, 50, 54, 60, 65];
    const xTicks =
      activeXAxis === "timeMin"
        ? [0, 5, 10, 15, 20, 30, 40]
        : activeXAxis === "tokensM"
        ? [0, 50, 100, 150, 200, 250, 300, 350]
        : [0, 2, 5, 10, 15, 20, 25];

    let html = "";

    // Grid lines & labels
    yTicks.forEach((yt) => {
      const y = yScale(yt);
      const isRef = yt === 54;
      html += `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"
        stroke="${isRef ? refColor : gridColor}"
        stroke-width="${isRef ? 1.4 : 1}"
        ${isRef ? 'stroke-dasharray="5 4"' : ""} />`;
      html += `<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end"
        fill="${isRef ? refColor : textColor}" font-size="11" font-family="JetBrains Mono, monospace"
        font-weight="${isRef ? 700 : 400}">${yt}</text>`;
    });

    xTicks.forEach((xt) => {
      const x = xScale(xt);
      html += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${height - pad.bottom}" stroke="${gridColor}" stroke-width="1" />`;
      const label = activeXAxis === "costUsd" ? `$${xt}` : `${xt}${xCfg.unit}`;
      html += `<text x="${x}" y="${height - pad.bottom + 20}" text-anchor="middle"
        fill="${textColor}" font-size="11" font-family="JetBrains Mono, monospace">${label}</text>`;
    });

    // Axis titles
    html += `<text x="${pad.left + plotW / 2}" y="${height - 10}" text-anchor="middle"
      fill="${textColor}" font-size="12" font-weight="600">${xCfg.label}</text>`;
    html += `<text x="16" y="${pad.top + plotH / 2}" text-anchor="middle"
      transform="rotate(-90 16 ${pad.top + plotH / 2})" fill="${textColor}" font-size="12" font-weight="600">AA 지능 지수</text>`;

    // Reference annotation for Hydrogen 54
    const y54 = yScale(54);
    html += `<text x="${width - pad.right - 4}" y="${y54 - 6}" text-anchor="end"
      fill="${refColor}" font-size="10.5" font-weight="600">기준선: Gemini 4 수소 Xhigh (54)</text>`;

    // Trajectories & Points
    const visibleModels = frontierModels.filter((m) => activeLabs.has(m.lab));

    visibleModels.forEach((model) => {
      const pts = EFFORT_ORDER.filter((k) => model.efforts[k])
        .map((k) => ({ effort: k, ...model.efforts[k] }))
        .filter((p) => !only54Plus || p.aa >= 54);

      if (!pts.length) return;

      const strokeColor =
        model.lab === "OpenAI" && isDark ? "#c9d4e0" : model.accent;

      if (pts.length > 1) {
        const d = pts
          .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xScale(p[activeXAxis]).toFixed(1)} ${yScale(p.aa).toFixed(1)}`)
          .join(" ");
        html += `<path d="${d}" fill="none" stroke="${strokeColor}"
          stroke-width="${model.group === "core" ? 2.4 : 1.5}"
          stroke-opacity="${model.group === "core" ? 0.85 : 0.45}" />`;
      }

      const topEffort = pts[pts.length - 1];
      pts.forEach((p, idx) => {
        const cx = xScale(p[activeXAxis]);
        const cy = yScale(p.aa);
        const isTop = idx === pts.length - 1;
        const r = isTop ? (model.group === "core" ? 6.5 : 5.5) : 4;

        html += `<circle class="chart-pt"
          cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}"
          fill="${isTop ? strokeColor : isDark ? "#1b1d21" : "#ffffff"}"
          stroke="${strokeColor}" stroke-width="${isTop ? 2 : 2}"
          data-model-id="${model.id}" data-effort="${p.effort}"
          style="cursor: pointer;" />`;
      });

      // Label top point
      const lx = xScale(topEffort[activeXAxis]);
      const ly = yScale(topEffort.aa);
      const anchor = lx > width - 130 ? "end" : "start";
      const dx = anchor === "end" ? -10 : 10;
      html += `<text x="${(lx + dx).toFixed(1)}" y="${(ly + 4).toFixed(1)}"
        text-anchor="${anchor}" fill="${strokeColor}"
        font-size="${model.group === "core" ? 11.5 : 10.5}"
        font-weight="${model.group === "core" ? 700 : 600}">${model.shortName}</text>`;
    });

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.innerHTML = html;

    // Hover events
    svg.querySelectorAll(".chart-pt").forEach((pt) => {
      pt.addEventListener("mouseenter", (e) => {
        const model = models.find((m) => m.id === pt.dataset.modelId);
        const effort = pt.dataset.effort;
        const stat = model.efforts[effort];
        tooltip.innerHTML = `
          <div class="tt-title">
            <span>${model.koName}</span>
            <span class="mono">${EFFORT_LABELS[effort]}</span>
          </div>
          <div class="tt-grid">
            <span>AA 지능</span><b>${stat.aa}점</b>
            <span>작업 시간</span><b>${stat.timeMin.toFixed(1)}분</b>
            <span>출력 토큰</span><b>${stat.tokensEst ? "~" : ""}${stat.tokensM}M${stat.tokensEst ? " (추정)" : ""}</b>
            <span>태스크 비용</span><b>$${stat.costUsd.toFixed(2)}</b>
            <span>출력 속도</span><b>${stat.speedTps} tok/s</b>
          </div>
        `;
        tooltip.classList.add("visible");
        positionTooltip(e);
      });
      pt.addEventListener("mousemove", positionTooltip);
      pt.addEventListener("mouseleave", () => tooltip.classList.remove("visible"));
    });
  };

  const positionTooltip = (e) => {
    if (!chartStage || !tooltip) return;
    const rect = chartStage.getBoundingClientRect();
    let left = e.clientX - rect.left + 16;
    let top = e.clientY - rect.top - 16;
    if (left + 230 > rect.width) left = e.clientX - rect.left - 235;
    if (top < 8) top = 8;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  document.querySelectorAll("[data-xaxis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-xaxis]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeXAxis = btn.dataset.xaxis;
      renderChart();
    });
  });

  document.querySelectorAll("#lab-filters .lab-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lab = btn.dataset.lab;
      if (activeLabs.has(lab)) {
        if (activeLabs.size > 1) {
          activeLabs.delete(lab);
          btn.classList.remove("active");
        }
      } else {
        activeLabs.add(lab);
        btn.classList.add("active");
      }
      renderChart();
    });
  });

  document.getElementById("toggle-54-only")?.addEventListener("change", (e) => {
    only54Plus = e.target.checked;
    renderChart();
  });

  // --- 4. Sortable Frontier Table ---
  let tableMode = "top54";
  let effortFilter = "all";
  let sortKey = "aa";
  let sortDir = "desc";

  const tableBody = document.getElementById("table-body");

  const buildRows = () => {
    const rows = [];
    frontierModels.forEach((model) => {
      const highest = getHighestEffortKey(model);
      EFFORT_ORDER.forEach((ek) => {
        const stat = model.efforts[ek];
        if (!stat) return;
        if (tableMode === "top54" && stat.aa < 54) return;
        if (tableMode === "maxOnly" && ek !== highest) return;
        if (effortFilter !== "all" && ek !== effortFilter) return;

        rows.push({
          model,
          effort: ek,
          ...stat
        });
      });
    });

    rows.sort((a, b) => {
      const diff = a[sortKey] - b[sortKey];
      if (diff !== 0) return sortDir === "desc" ? -diff : diff;
      return a.timeMin - b.timeMin;
    });
    return rows;
  };

  const renderTable = () => {
    if (!tableBody) return;
    const rows = buildRows();
    if (!rows.length) {
      tableBody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 32px; color: var(--ink-muted);">선택한 조건에 해당하는 모델 단계가 없습니다.</td></tr>`;
      return;
    }

    tableBody.innerHTML = rows
      .map(
        (r) => `
      <tr class="${r.model.group === "core" ? "is-core" : ""}">
        <td>
          <div class="model-cell">
            <span class="lab-bar" style="background: ${r.model.accent};"></span>
            <div>
              <div class="model-cell-name">${r.model.koName}</div>
              <div class="model-cell-sub">${r.model.lab} · $${r.model.inputPrice.toFixed(2)}/$${r.model.outputPrice.toFixed(0)}</div>
            </div>
          </div>
        </td>
        <td><span class="effort-pill">${EFFORT_LABELS[r.effort]}</span></td>
        <td class="num aa-cell-score">${r.aa}</td>
        <td class="num mono">${r.timeMin.toFixed(1)}분</td>
        <td class="num mono">
          ${r.tokensEst ? "~" : ""}${r.tokensM}M
          ${r.tokensEst ? '<span class="est-tag">추정</span>' : ""}
        </td>
        <td class="num mono">$${r.costUsd.toFixed(2)}</td>
        <td class="num mono">${r.speedTps}</td>
        <td class="num mono">${r.ttftSec.toFixed(1)}s</td>
        <td class="num">
          <a href="${r.model.aaUrl}" target="_blank" rel="noopener noreferrer" class="aa-mini-link">↗</a>
        </td>
      </tr>`
      )
      .join("");
  };

  document.querySelectorAll("[data-table-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-table-mode]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      tableMode = btn.dataset.tableMode;
      renderTable();
    });
  });

  document.querySelectorAll("[data-effort-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-effort-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      effortFilter = btn.dataset.effortFilter;
      renderTable();
    });
  });

  document.querySelectorAll("#benchmark-table th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (sortKey === key) {
        sortDir = sortDir === "desc" ? "asc" : "desc";
      } else {
        sortKey = key;
        sortDir = key === "aa" || key === "speedTps" ? "desc" : "asc";
      }
      renderTable();
    });
  });

  // --- 5. Quiet Corner Dock (4 Argon & 3.8 Flash) ---
  const cornerState = {};
  cornerModels.forEach((m) => {
    cornerState[m.id] = getHighestEffortKey(m);
  });

  const cornerGrid = document.getElementById("corner-cards-grid");

  const renderCornerCards = () => {
    if (!cornerGrid) return;
    cornerGrid.innerHTML = cornerModels
      .map((model) => {
        const effortKey = cornerState[model.id];
        const stat = model.efforts[effortKey];
        const available = EFFORT_ORDER.filter((k) => model.efforts[k]);

        return `
          <article class="corner-card">
            <div class="corner-card-head">
              <div>
                <div class="corner-card-name">${model.koName}</div>
                <p class="corner-card-note">${model.tagline}</p>
              </div>
              <a href="${model.aaUrl}" target="_blank" rel="noopener noreferrer" class="aa-mini-link">AA ↗</a>
            </div>

            <div class="effort-tabs">
              ${available
                .map(
                  (k) => `
                <button
                  type="button"
                  class="effort-tab ${k === effortKey ? "active" : ""}"
                  data-corner-model="${model.id}"
                  data-corner-effort="${k}"
                >${EFFORT_LABELS[k]}</button>`
                )
                .join("")}
            </div>

            <div class="corner-stats">
              <div class="corner-stat">
                <span>AA 지능</span>
                <strong>${stat.aa}점</strong>
              </div>
              <div class="corner-stat">
                <span>작업 시간 ${stat.timeEst ? '<em class="est-tag">추정</em>' : ""}</span>
                <strong>${stat.timeEst ? "~" : ""}${stat.timeMin.toFixed(1)}분</strong>
              </div>
              <div class="corner-stat">
                <span>출력 토큰 ${stat.tokensEst ? '<em class="est-tag">추정</em>' : ""}</span>
                <strong>${stat.tokensEst ? "~" : ""}${stat.tokensM}M</strong>
              </div>
              <div class="corner-stat">
                <span>태스크 비용 ${stat.costEst ? '<em class="est-tag">추정</em>' : ""}</span>
                <strong>${stat.costEst ? "~" : ""}$${stat.costUsd.toFixed(2)}</strong>
              </div>
            </div>
            <p class="corner-card-note">${model.note}</p>
          </article>
        `;
      })
      .join("");

    cornerGrid.querySelectorAll(".effort-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        cornerState[btn.dataset.cornerModel] = btn.dataset.cornerEffort;
        renderCornerCards();
      });
    });
  };

  // Initial render
  renderAdvisor("balanced");
  renderCoreCards();
  renderChart();
  renderTable();
  renderCornerCards();
})();
