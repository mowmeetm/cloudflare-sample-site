const PLAYMCP_GATEWAY_URL = "https://playmcp.kakao.com/mcp";
const PLAYMCP_OTT_EXCHANGE_URL = "https://playmcp.kakao.com/api/v1/auths/otts:exchange";
const PLAYMCP_TOKEN_URL = "https://playauth.kakao.com/playmcp/oauth2/token";
const PLAYMCP_CLIENT_ID = "HElMUWdVoroTsrXxezeTSemg8gXzzCKWARb5MJux8gY";
const KV_TOKEN_KEY = "playmcp:tokens";
const KV_PLAYMCP_ALIAS_KEY = "playmcp:tool_alias_map";
const KV_PLAYMCP_TOOLS_CACHE_KEY = "playmcp:tools_cache";
const KAKAO_EXCLUDED_TOOLS = new Set([
  "searchgift",
  "getrecentgiftorderhistory",
  "gettrendinggiftranking",
]);

const GTASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";
const GTASKS_MCP_URL = "https://tasksmcp.googleapis.com/mcp/v1";
const GTASKS_MCP_SELF_URL = "https://tasksmcp.googleapis.com/mcp/v1self";
const GCAL_API_BASE = "https://www.googleapis.com/calendar/v3";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_OAUTH_SCOPE = [
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/calendar",
].join(" ");
const KV_GTASKS_CLIENT_KEY = "gtasks:oauth_client";
const KV_GTASKS_TOKEN_KEY = "gtasks:tokens";
const KV_GTASKS_MCP_CACHE_KEY = "gtasks:mcp_tools_cache";
const GTASKS_MCP_CACHE_TTL_SEC = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  const isProxyRoute =
    path === "/mcp" ||
    path.startsWith("/mcp/") ||
    path === "/mcp-setup" ||
    path === "/playmcp-setup" ||
    path === "/tasks-setup" ||
    path === "/tasks-oauth/callback" ||
    path === "/oauth/register" ||
    path === "/oauth/authorize" ||
    path === "/oauth/token" ||
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp" ||
    path === "/.well-known/oauth-authorization-server" ||
    path === "/.well-known/openid-configuration";

  if (!isProxyRoute) {
    return context.next();
  }

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const origin = url.origin;

    if (
      path === "/.well-known/oauth-protected-resource" ||
      path === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return jsonResponse({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }

    if (
      path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/openid-configuration"
    ) {
      return jsonResponse({
        issuer: origin,
        logo_uri: `${origin}/favicon.png`,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: [
          "none",
          "client_secret_post",
          "client_secret_basic",
        ],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["mcp"],
      });
    }

    if (path === "/oauth/register" && request.method === "POST") {
      return await handleRegister(request, env);
    }

    if (path === "/oauth/authorize") {
      return await handleAuthorize(request, env, url);
    }

    if (path === "/oauth/token" && request.method === "POST") {
      return await handleToken(request, env);
    }

    if (path === "/playmcp-setup" || path === "/tasks-setup") {
      return Response.redirect(`${origin}/mcp-setup`, 302);
    }

    if (path === "/mcp-setup") {
      return await handleUnifiedMcpSetup(request, env, origin);
    }

    if (path === "/tasks-oauth/callback") {
      return await handleTasksOAuthCallback(url, env, origin);
    }

    if (path === "/mcp" || path.startsWith("/mcp/")) {
      return await handleMcpProxy(request, env, origin);
    }

    return jsonResponse({ error: "not_found" }, 404);
  } catch (err) {
    return jsonResponse(
      { error: "server_error", error_description: err?.message || "Internal error" },
      500
    );
  }
}

/* ===========================
   OAuth 2.1 Server (for Gemini)
   =========================== */

async function handleRegister(request, env) {
  const body = await request.json().catch(() => ({}));
  const clientId = `mcp_${crypto.randomUUID().replace(/-/g, "")}`;
  const clientSecret = `sec_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
  const issuedAt = Math.floor(Date.now() / 1000);

  const clientData = {
    client_id: clientId,
    client_secret: clientSecret,
    client_id_issued_at: issuedAt,
    client_secret_expires_at: 0,
    client_name: body.client_name || "Gemini MCP Client",
    redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
    grant_types: body.grant_types || ["authorization_code", "refresh_token"],
    response_types: body.response_types || ["code"],
    token_endpoint_auth_method: body.token_endpoint_auth_method || "none",
  };

  if (env.PLAYMCP_KV) {
    await env.PLAYMCP_KV.put(`client:${clientId}`, JSON.stringify(clientData), {
      expirationTtl: 60 * 60 * 24 * 365,
    });
  }

  return jsonResponse(clientData, 201);
}

function isAllowedRedirectUri(uri) {
  try {
    const parsed = new URL(uri);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return true;
    }
    if (parsed.protocol !== "https:") return false;
    return (
      parsed.hostname.endsWith(".googleusercontent.com") ||
      parsed.hostname === "googleusercontent.com" ||
      parsed.hostname.endsWith(".google.com") ||
      parsed.hostname === "google.com"
    );
  } catch {
    return false;
  }
}

async function handleAuthorize(request, env, url) {
  if (!env.ADMIN_PASSWORD) {
    return htmlResponse(
      renderPage(
        "설정 필요",
        "<p class='err'>Cloudflare Pages 환경 변수에 <code>ADMIN_PASSWORD</code>가 설정되지 않았습니다.</p>"
      ),
      500
    );
  }

  if (request.method === "GET") {
    const clientId = url.searchParams.get("client_id") || "";
    const redirectUri = url.searchParams.get("redirect_uri") || "";
    const state = url.searchParams.get("state") || "";
    const codeChallenge = url.searchParams.get("code_challenge") || "";
    const codeChallengeMethod = url.searchParams.get("code_challenge_method") || "";
    const scope = url.searchParams.get("scope") || "mcp";

    if (!redirectUri || !isAllowedRedirectUri(redirectUri)) {
      return htmlResponse(
        renderPage(
          "허용되지 않은 리디렉션 URI",
          `<p class='err'>허용되지 않은 redirect_uri입니다: <code>${escapeHtml(redirectUri)}</code></p>`
        ),
        400
      );
    }

    const bodyHtml = `
      <p>Gemini에서 <strong>Yuniku 통합 MCP</strong> 서버에 연결하려고 합니다.</p>
      <p class="meta">Redirect URI: <code>${escapeHtml(redirectUri)}</code></p>
      <form method="POST" action="/oauth/authorize">
        <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
        <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
        <input type="hidden" name="state" value="${escapeHtml(state)}" />
        <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
        <input type="hidden" name="code_challenge_method" value="${escapeHtml(codeChallengeMethod)}" />
        <input type="hidden" name="scope" value="${escapeHtml(scope)}" />
        <label>관리자 비밀번호 (ADMIN_PASSWORD)</label>
        <input type="password" name="password" required autofocus placeholder="Cloudflare 환경 변수에 설정한 비밀번호" />
        <button type="submit">Yuniku 연결 승인</button>
      </form>
    `;
    return htmlResponse(renderPage("Yuniku MCP 연결 승인", bodyHtml));
  }

  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") || "");
    const clientId = String(form.get("client_id") || "");
    const redirectUri = String(form.get("redirect_uri") || "");
    const state = String(form.get("state") || "");
    const codeChallenge = String(form.get("code_challenge") || "");
    const codeChallengeMethod = String(form.get("code_challenge_method") || "");
    const scope = String(form.get("scope") || "mcp");

    if (!redirectUri || !isAllowedRedirectUri(redirectUri)) {
      return htmlResponse(renderPage("오류", "<p class='err'>허용되지 않은 redirect_uri입니다.</p>"), 400);
    }

    if (!(await safeEqual(password, env.ADMIN_PASSWORD))) {
      return htmlResponse(
        renderPage(
          "비밀번호 오류",
          "<p class='err'>관리자 비밀번호가 일치하지 않습니다. 뒤로 돌아가 다시 시도하세요.</p>"
        ),
        403
      );
    }

    if (!env.PLAYMCP_KV) {
      return htmlResponse(
        renderPage("KV 바인딩 필요", "<p class='err'><code>PLAYMCP_KV</code> 바인딩이 설정되지 않았습니다.</p>"),
        500
      );
    }

    const code = `code_${crypto.randomUUID().replace(/-/g, "")}`;
    await env.PLAYMCP_KV.put(
      `authcode:${code}`,
      JSON.stringify({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        scope,
      }),
      { expirationTtl: 300 }
    );

    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (state) target.searchParams.set("state", state);

    return Response.redirect(target.toString(), 302);
  }

  return jsonResponse({ error: "method_not_allowed" }, 405);
}

async function handleToken(request, env) {
  const contentType = request.headers.get("content-type") || "";
  let params = {};
  if (contentType.includes("application/json")) {
    params = await request.json().catch(() => ({}));
  } else {
    const text = await request.text();
    params = Object.fromEntries(new URLSearchParams(text));
  }

  const secret = env.TOKEN_SECRET || env.ADMIN_PASSWORD;
  if (!secret) {
    return jsonResponse({ error: "server_error", error_description: "TOKEN_SECRET not configured" }, 500);
  }

  if (params.grant_type === "authorization_code") {
    const code = params.code;
    if (!code || !env.PLAYMCP_KV) {
      return jsonResponse({ error: "invalid_grant" }, 400);
    }

    const raw = await env.PLAYMCP_KV.get(`authcode:${code}`);
    if (!raw) {
      return jsonResponse({ error: "invalid_grant", error_description: "Authorization code expired or invalid" }, 400);
    }
    await env.PLAYMCP_KV.delete(`authcode:${code}`);

    const saved = JSON.parse(raw);
    if (params.redirect_uri && saved.redirect_uri !== params.redirect_uri) {
      return jsonResponse({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
    }

    if (saved.code_challenge) {
      const verifier = params.code_verifier || "";
      if (!verifier) {
        return jsonResponse({ error: "invalid_grant", error_description: "Missing code_verifier" }, 400);
      }
      const computed = await sha256Base64Url(verifier);
      if (computed !== saved.code_challenge) {
        return jsonResponse({ error: "invalid_grant", error_description: "PKCE verification failed" }, 400);
      }
    }

    const accessToken = await signToken({ typ: "access", sub: "owner" }, secret, 86400);
    const refreshToken = await signToken({ typ: "refresh", sub: "owner" }, secret, 60 * 60 * 24 * 90);

    return jsonResponse({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 86400,
      refresh_token: refreshToken,
      scope: saved.scope || "mcp",
    });
  }

  if (params.grant_type === "refresh_token") {
    const payload = await verifyToken(params.refresh_token || "", secret);
    if (!payload || payload.typ !== "refresh") {
      return jsonResponse({ error: "invalid_grant" }, 400);
    }
    const accessToken = await signToken({ typ: "access", sub: "owner" }, secret, 86400);
    const refreshToken = await signToken({ typ: "refresh", sub: "owner" }, secret, 60 * 60 * 24 * 90);
    return jsonResponse({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 86400,
      refresh_token: refreshToken,
      scope: "mcp",
    });
  }

  return jsonResponse({ error: "unsupported_grant_type" }, 400);
}

async function verifyBearerAuth(request, env, resourceMetadataUrl) {
  const secret = env.TOKEN_SECRET || env.ADMIN_PASSWORD;
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !secret) {
    return unauthorizedResponse(resourceMetadataUrl);
  }
  const payload = await verifyToken(match[1], secret);
  if (!payload || payload.typ !== "access") {
    return unauthorizedResponse(resourceMetadataUrl);
  }
  return null;
}

/* ===========================
   Unified Yuniku MCP Setup UI (/mcp-setup)
   =========================== */

async function handleUnifiedMcpSetup(request, env, origin) {
  const callbackUrl = `${origin}/tasks-oauth/callback`;
  const mcpUrl = `${origin}/mcp`;
  let kakaoMsg = "";
  let googleMsg = "";

  if (request.method === "POST") {
    const form = await request.formData();
    const action = String(form.get("action") || "");
    const password = String(form.get("password") || "");

    const verifyError = !env.ADMIN_PASSWORD
      ? "Cloudflare 환경 변수 <code>ADMIN_PASSWORD</code>를 먼저 설정하세요."
      : !(await safeEqual(password, env.ADMIN_PASSWORD))
        ? "관리자 비밀번호가 일치하지 않습니다."
        : !env.PLAYMCP_KV
          ? "Cloudflare KV 바인딩 <code>PLAYMCP_KV</code>가 설정되지 않았습니다."
          : "";

    if (action === "kakao") {
      if (verifyError) {
        kakaoMsg = `<p class='err'>${verifyError}</p>`;
      } else {
        const rawOttInput = String(form.get("ott") || "").trim();
        const ott = extractOtt(rawOttInput);
        const res = await fetch(PLAYMCP_OTT_EXCHANGE_URL, {
          method: "POST",
          headers: { accept: "*/*", "Content-Type": "application/json" },
          body: JSON.stringify({ tokenValue: ott }),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          kakaoMsg = `<p class='err'>OTT 교환 실패 (HTTP ${res.status}): ${escapeHtml(errText.slice(0, 300))}</p>`;
        } else {
          const data = await res.json();
          const tokenRecord = {
            access_token: data?.accessToken?.tokenValue || data?.access_token || "",
            access_expires_at: data?.accessToken?.expiresAt || null,
            refresh_token: data?.refreshToken?.tokenValue || data?.refresh_token || "",
            refresh_expires_at: data?.refreshToken?.expiresAt || null,
            updated_at: new Date().toISOString(),
          };
          if (!tokenRecord.access_token) {
            kakaoMsg = `<p class='err'>응답에서 accessToken을 찾지 못했습니다: <code>${escapeHtml(JSON.stringify(data).slice(0, 300))}</code></p>`;
          } else {
            await env.PLAYMCP_KV.put(KV_TOKEN_KEY, JSON.stringify(tokenRecord));
            await env.PLAYMCP_KV.delete(KV_PLAYMCP_ALIAS_KEY).catch(() => {});
            await env.PLAYMCP_KV.delete(KV_PLAYMCP_TOOLS_CACHE_KEY).catch(() => {});
            kakaoMsg = `<p class='ok'>카카오 PlayMCP 토큰이 저장되었습니다!</p>`;
          }
        }
      }
    } else if (action === "google") {
      if (verifyError) {
        googleMsg = `<p class='err'>${verifyError}</p>`;
      } else {
        const clientId = String(form.get("client_id") || "").trim();
        const clientSecret = String(form.get("client_secret") || "").trim();
        const existing = await getGoogleOAuthClient(env);
        const finalClientId = clientId || existing?.client_id || "";
        const finalClientSecret = clientSecret || existing?.client_secret || "";

        if (!finalClientId || !finalClientSecret) {
          googleMsg = "<p class='err'>Google OAuth 클라이언트 ID와 보안 비밀번호를 입력하세요.</p>";
        } else {
          await env.PLAYMCP_KV.put(
            KV_GTASKS_CLIENT_KEY,
            JSON.stringify({ client_id: finalClientId, client_secret: finalClientSecret })
          );
          await env.PLAYMCP_KV.delete(KV_GTASKS_MCP_CACHE_KEY).catch(() => {});

          const state = `gt_${crypto.randomUUID().replace(/-/g, "")}`;
          await env.PLAYMCP_KV.put(`gtasks:state:${state}`, "1", { expirationTtl: 600 });

          const authUrl = new URL(GOOGLE_AUTH_URL);
          authUrl.searchParams.set("client_id", finalClientId);
          authUrl.searchParams.set("redirect_uri", callbackUrl);
          authUrl.searchParams.set("response_type", "code");
          authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPE);
          authUrl.searchParams.set("access_type", "offline");
          authUrl.searchParams.set("include_granted_scopes", "true");
          authUrl.searchParams.set("prompt", "consent");
          authUrl.searchParams.set("state", state);

          return Response.redirect(authUrl.toString(), 302);
        }
      }
    }
  }

  // Live connection status
  const kakaoSaved = env.PLAYMCP_KV
    ? await env.PLAYMCP_KV.get(KV_TOKEN_KEY, "json").catch(() => null)
    : null;
  const savedClient = await getGoogleOAuthClient(env);
  const googleSaved = env.PLAYMCP_KV
    ? await env.PLAYMCP_KV.get(KV_GTASKS_TOKEN_KEY, "json").catch(() => null)
    : null;

  let googleDiagHtml = "";
  if (googleSaved?.access_token) {
    const mcpState = await discoverOfficialTasksMcp(env, true);
    let calDiag = "";
    try {
      const calRes = await googleCalendarApiFetch(env, "/users/me/calendarList?maxResults=50");
      const count = Array.isArray(calRes?.items) ? calRes.items.length : 0;
      calDiag = `Calendar REST v3: <strong>정상 (${count}개 캘린더 · 7개 도구)</strong>`;
    } catch (e) {
      calDiag = `Calendar REST v3: <strong style="color:#ff9ea6">미승인/오류</strong> (${escapeHtml((e?.message || "").slice(0, 160))})`;
    }
    const mcpDiag = mcpState.mcpActive
      ? `Tasks 공식 MCP: <strong>정상 (별표·고급 작업 활성)</strong> + Tasks REST v1 (목록 삭제·완료 정리)`
      : `Tasks 공식 MCP: <strong style="color:#ffd27d">REST 폴백 모드</strong> (${escapeHtml((mcpState.error || "연결 실패").slice(0, 160))})`;
    googleDiagHtml = `<p class='meta'>${mcpDiag}<br/>${calDiag}<br/>스코프: <code>${escapeHtml(googleSaved.scope || "알 수 없음")}</code></p>`;
  }

  let kakaoStatusHtml = `<p class='meta'>카카오 PlayMCP: <strong>미연결</strong></p>`;
  if (kakaoSaved?.access_token) {
    const kState = await discoverPlayMcpTools(env, true);
    if (kState.active) {
      kakaoStatusHtml = `<p class='ok'>카카오 PlayMCP: <strong>정상 연결됨 (${kState.tools.length}개 도구 활성 · 제외 ${kState.excludedCount}개)</strong> (갱신: ${escapeHtml(kakaoSaved.updated_at || "-")})</p>`;
    } else {
      kakaoStatusHtml = `<p class='err'>카카오 PlayMCP: <strong>오류</strong> — ${escapeHtml((kState.error || "도구 조회 실패").slice(0, 180))} (갱신: ${escapeHtml(kakaoSaved.updated_at || "-")})</p>`;
    }
  }

  const googleStatusHtml = googleSaved?.access_token
    ? `<p class='ok'>Google (Tasks MCP · Tasks REST · Calendar v3): <strong>연결됨</strong> (갱신: ${escapeHtml(googleSaved.updated_at || "-")})</p>${googleDiagHtml}`
    : `<p class='meta'>Google (Tasks · Calendar): <strong>미연결</strong></p>`;

  const bodyHtml = `
    <div class="hero-url">
      <div class="meta" style="margin-bottom:6px">Gemini 웹 커스텀 MCP 연결 주소 (단일 통합)</div>
      <div class="url-row">
        <code id="mcpUrlText">${escapeHtml(mcpUrl)}</code>
        <button type="button" class="copy-btn" onclick="navigator.clipboard.writeText('${escapeHtml(mcpUrl)}').then(()=>{this.textContent='복사됨'})">복사</button>
      </div>
      <p class="meta" style="margin:8px 0 0">접두사 체계: <code>kakao_*</code> (카카오) · <code>task_*</code> (Tasks MCP/REST 10개) · <code>cal_*</code> (Calendar REST v3 7개)</p>
    </div>

    <hr class="sep" />
    <h2>1. 카카오 PlayMCP 연결</h2>
    ${kakaoMsg}
    ${kakaoStatusHtml}
    <ol class="steps">
      <li><a href="https://playmcp.kakao.com/toolbox" target="_blank" rel="noreferrer">PlayMCP 도구함</a>에서 사용할 카카오 도구를 담습니다.</li>
      <li><strong>[OpenClaw와 연결]</strong> 클릭 후 생성된 프롬프트 전체(또는 <code>oneTimeToken</code>)를 복사해 붙여넣으세요.</li>
    </ol>
    <form method="POST" action="/mcp-setup">
      <input type="hidden" name="action" value="kakao" />
      <label>관리자 비밀번호 (ADMIN_PASSWORD)</label>
      <input type="password" name="password" required />
      <label>PlayMCP OTT (또는 OpenClaw 연결 프롬프트 전체)</label>
      <textarea name="ott" rows="3" required placeholder="oneTimeToken 값 또는 복사한 프롬프트 전체"></textarea>
      <button type="submit">카카오 PlayMCP 토큰 저장</button>
    </form>

    <hr class="sep" />
    <h2>2. Google 연결 (Tasks MCP · Tasks REST · Calendar v3)</h2>
    ${googleMsg}
    ${googleStatusHtml}
    <ol class="steps">
      <li><a href="https://console.cloud.google.com/apis/library" target="_blank" rel="noreferrer">Google Cloud Console</a>에서 <strong>Google Tasks API</strong>, <strong>Google Tasks MCP</strong>(<code>tasksmcp.googleapis.com</code>), <strong>Google Calendar API</strong>를 사용 설정합니다.</li>
      <li><strong>OAuth 클라이언트 (웹 애플리케이션)</strong>에서 <strong>AI 기반 에이전트에 이 클라이언트 사용</strong> 옵션을 켜고, 리디렉션 URI에 아래 주소를 추가하세요:<br/><code>${escapeHtml(callbackUrl)}</code></li>
      <li>아래에서 <code>ADMIN_PASSWORD</code>를 입력하고 Google 계정으로 연결하세요.</li>
    </ol>
    <form method="POST" action="/mcp-setup">
      <input type="hidden" name="action" value="google" />
      <label>관리자 비밀번호 (ADMIN_PASSWORD)</label>
      <input type="password" name="password" required />
      <label>Google OAuth 클라이언트 ID ${savedClient?.client_id ? "(저장됨 · 변경 시에만 입력)" : ""}</label>
      <input type="text" name="client_id" ${savedClient?.client_id ? "" : "required"} placeholder="xxxx.apps.googleusercontent.com" />
      <label>Google OAuth 클라이언트 보안 비밀번호 ${savedClient?.client_secret ? "(저장됨 · 변경 시에만 입력)" : ""}</label>
      <input type="password" name="client_secret" ${savedClient?.client_secret ? "" : "required"} placeholder="GOCSPX-..." />
      <button type="submit" class="btn-google">Google 계정으로 Tasks + Calendar 연결</button>
    </form>

    <p class="meta" style="margin-top:20px;text-align:center"><a href="/">← Misc Cloud Hub로 돌아가기</a></p>
  `;

  return htmlResponse(renderPage("Yuniku 통합 MCP 설정", bodyHtml));
}

function extractOtt(input) {
  const match = input.match(/oneTimeToken["'\s:=]+([A-Za-z0-9._~+/=-]+)/i);
  if (match && match[1]) return match[1].trim();
  return input.trim();
}

/* ===========================
   Unified MCP Gateway (/mcp)
   =========================== */

function toKakaoAlias(originalName) {
  const clean = String(originalName || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const prefixed = clean.toLowerCase().startsWith("kakao_") ? clean : `kakao_${clean}`;
  return prefixed.slice(0, 64);
}

async function resolveKakaoOriginalName(env, aliasName) {
  if (env.PLAYMCP_KV) {
    const map = await env.PLAYMCP_KV.get(KV_PLAYMCP_ALIAS_KEY, "json").catch(() => null);
    if (map && typeof map[aliasName] === "string") {
      return map[aliasName];
    }
  }
  if (String(aliasName || "").startsWith("kakao_")) {
    return aliasName.slice(6);
  }
  return aliasName;
}

function getYunikuServerInfo(origin) {
  return {
    name: "yuniku",
    title: "Yuniku",
    version: "3.0.0",
    icons: [
      { src: `${origin}/favicon.png`, mimeType: "image/png", sizes: ["192x192"] },
    ],
  };
}

function isKakaoToolExcluded(rawName) {
  const normalized = String(rawName || "").trim().toLowerCase();
  const stripped = normalized.replace(/^kakao_/, "");
  if (KAKAO_EXCLUDED_TOOLS.has(normalized) || KAKAO_EXCLUDED_TOOLS.has(stripped)) {
    return true;
  }
  for (const blocked of KAKAO_EXCLUDED_TOOLS) {
    if (stripped.endsWith(`_${blocked}`) || stripped.endsWith(`-${blocked}`) || stripped.endsWith(`:${blocked}`)) {
      return true;
    }
  }
  return false;
}

function formatAndFilterKakaoTools(rawTools, aliasMap = {}, usedNames = new Set()) {
  let excludedCount = 0;
  const formatted = [];
  for (const t of Array.isArray(rawTools) ? rawTools : []) {
    if (!t || !t.name) continue;
    if (isKakaoToolExcluded(t.name)) {
      excludedCount++;
      continue;
    }
    let alias = toKakaoAlias(t.name);
    if (usedNames.has(alias)) {
      let n = 2;
      while (usedNames.has(`${alias.slice(0, 60)}_${n}`)) n++;
      alias = `${alias.slice(0, 60)}_${n}`;
    }
    usedNames.add(alias);
    aliasMap[alias] = t.name;
    const desc = String(t.description || "");
    const prefixedDesc = desc.startsWith("[카카오]") ? desc : `[카카오] ${desc}`.trim();
    formatted.push({
      name: alias,
      description: prefixedDesc,
      inputSchema: t.inputSchema || { type: "object", properties: {} },
    });
  }
  return { formatted, excludedCount };
}

async function getValidPlayMcpToken(env, forceRefresh = false) {
  if (!env.PLAYMCP_KV) return null;
  let tokens = await env.PLAYMCP_KV.get(KV_TOKEN_KEY, "json").catch(() => null);
  if (!tokens?.access_token) return null;
  if ((forceRefresh || isExpiringSoon(tokens.access_expires_at)) && tokens.refresh_token) {
    const refreshed = await refreshPlayMcpToken(tokens, env);
    if (refreshed?.access_token) tokens = refreshed;
  }
  return tokens.access_token;
}

async function invokePlayMcpRpc(env, rpcMethod, rpcParams = {}) {
  const executeWithToken = async (token) => {
    const baseHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    };
    const initRes = await fetch(PLAYMCP_GATEWAY_URL, {
      method: "POST",
      headers: baseHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "yuniku-mcp-proxy", version: "3.0.0" },
        },
      }),
    });
    if (initRes.status === 401) {
      const err = new Error("Unauthorized");
      err.status = 401;
      throw err;
    }
    const sessionId = initRes.headers.get("mcp-session-id") || null;
    await parseGoogleMcpResponse(initRes, 1);

    const callHeaders = sessionId ? { ...baseHeaders, "Mcp-Session-Id": sessionId } : baseHeaders;
    if (sessionId) {
      await fetch(PLAYMCP_GATEWAY_URL, {
        method: "POST",
        headers: callHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }).catch(() => {});
    }

    const callRes = await fetch(PLAYMCP_GATEWAY_URL, {
      method: "POST",
      headers: callHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: rpcMethod,
        params: rpcParams,
      }),
    });
    if (callRes.status === 401) {
      const err = new Error("Unauthorized");
      err.status = 401;
      throw err;
    }
    return await parseGoogleMcpResponse(callRes, 2);
  };

  let token = await getValidPlayMcpToken(env, false);
  if (!token) throw new Error("카카오 PlayMCP가 연결되지 않았습니다. /mcp-setup 에서 연동하세요.");
  try {
    return await executeWithToken(token);
  } catch (err) {
    if (err?.status === 401) {
      token = await getValidPlayMcpToken(env, true);
      if (token) return await executeWithToken(token);
    }
    throw err;
  }
}

async function discoverPlayMcpTools(env, forceRefresh = false) {
  if (!forceRefresh && env.PLAYMCP_KV) {
    const cached = await env.PLAYMCP_KV.get(KV_PLAYMCP_TOOLS_CACHE_KEY, "json").catch(() => null);
    if (cached && Array.isArray(cached.rawTools)) {
      const aliasMap = {};
      const { formatted, excludedCount } = formatAndFilterKakaoTools(cached.rawTools, aliasMap);
      return { active: true, tools: formatted, rawTools: cached.rawTools, aliasMap, excludedCount, error: "" };
    }
  }

  try {
    const rawTools = [];
    let cursor = undefined;
    for (let page = 0; page < 5; page++) {
      const res = await invokePlayMcpRpc(env, "tools/list", cursor ? { cursor } : {});
      if (Array.isArray(res?.tools)) rawTools.push(...res.tools);
      if (res?.nextCursor) cursor = res.nextCursor;
      else break;
    }
    const aliasMap = {};
    const { formatted, excludedCount } = formatAndFilterKakaoTools(rawTools, aliasMap);
    if (env.PLAYMCP_KV) {
      await env.PLAYMCP_KV.put(
        KV_PLAYMCP_TOOLS_CACHE_KEY,
        JSON.stringify({ rawTools, updatedAt: new Date().toISOString() }),
        { expirationTtl: 300 }
      ).catch(() => {});
      if (Object.keys(aliasMap).length > 0) {
        await env.PLAYMCP_KV.put(KV_PLAYMCP_ALIAS_KEY, JSON.stringify(aliasMap), {
          expirationTtl: 3600,
        }).catch(() => {});
      }
    }
    return { active: true, tools: formatted, rawTools, aliasMap, excludedCount, error: "" };
  } catch (err) {
    return { active: false, tools: [], rawTools: [], aliasMap: {}, excludedCount: 0, error: err?.message || String(err) };
  }
}

async function handleLocalOnlyMcpMessages(list, isArrayBody, env, origin) {
  const responses = [];
  const googleToolNames = getYunikuGoogleToolNameSet();
  for (const msg of list) {
    if (!msg || typeof msg !== "object") continue;
    const isNotification = msg.id === undefined || msg.id === null;
    if (msg.method === "notifications/initialized" || msg.method === "notifications/cancelled") {
      continue;
    }
    let result = null;
    let error = null;
    if (msg.method === "initialize") {
      result = {
        protocolVersion: msg.params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: getYunikuServerInfo(origin),
      };
    } else if (msg.method === "ping") {
      result = {};
    } else if (msg.method === "tools/list") {
      const [kakaoState, googleTools] = await Promise.all([
        discoverPlayMcpTools(env, false),
        getCombinedGoogleTools(env, { forceRefreshMcp: false }),
      ]);
      const seen = new Set(kakaoState.tools.map((t) => t.name));
      const merged = [...kakaoState.tools, ...googleTools.filter((t) => t?.name && !seen.has(t.name))];
      result = { tools: merged };
    } else if (msg.method === "tools/call") {
      const toolName = msg.params?.name;
      const toolArgs = msg.params?.arguments || {};
      try {
        if (googleToolNames.has(toolName)) {
          result = await executeGoogleTool(env, toolName, toolArgs);
        } else if (isKakaoToolExcluded(toolName)) {
          result = {
            isError: true,
            content: [{ type: "text", text: `비활성화된 도구입니다: ${toolName}` }],
          };
        } else {
          const origName = await resolveKakaoOriginalName(env, toolName);
          const upstreamRes = await invokePlayMcpRpc(env, "tools/call", {
            name: origName,
            arguments: toolArgs,
          });
          result =
            upstreamRes && Array.isArray(upstreamRes.content)
              ? upstreamRes
              : { content: [{ type: "text", text: JSON.stringify(upstreamRes, null, 2) }] };
        }
      } catch (toolErr) {
        result = {
          isError: true,
          content: [{ type: "text", text: toolErr?.message || "Tool execution failed" }],
        };
      }
    } else {
      error = {
        code: -32601,
        message: `Method not found: ${msg.method}`,
      };
    }
    if (!isNotification) {
      responses.push(
        error ? { jsonrpc: "2.0", id: msg.id, error } : { jsonrpc: "2.0", id: msg.id, result }
      );
    }
  }
  if (responses.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return jsonResponse(isArrayBody ? responses : responses[0], 200);
}

async function handleMcpProxy(request, env, origin) {
  const authErr = await verifyBearerAuth(
    request,
    env,
    `${origin}/.well-known/oauth-protected-resource/mcp`
  );
  if (authErr) return authErr;

  if (!env.PLAYMCP_KV) {
    return jsonResponse({ error: "server_error", error_description: "PLAYMCP_KV not bound" }, 500);
  }

  const bodyBuffer =
    request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();

  let parsedBody = null;
  let isArrayBody = false;
  let isInitialize = false;
  let isToolsList = false;
  let localGoogleCalls = [];
  let upstreamMessages = null;

  if (bodyBuffer && request.method === "POST") {
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(bodyBuffer));
      isArrayBody = Array.isArray(parsedBody);
      const list = isArrayBody ? parsedBody : [parsedBody];
      isInitialize = list.some((m) => m && m.method === "initialize");
      isToolsList = list.some((m) => m && m.method === "tools/list");
      const hasToolCalls = list.some((m) => m && m.method === "tools/call");
      if (hasToolCalls) {
        const googleToolNames = getYunikuGoogleToolNameSet();
        localGoogleCalls = list.filter(
          (m) => m && m.method === "tools/call" && googleToolNames.has(m.params?.name)
        );
        const remaining = list.filter(
          (m) => !(m && m.method === "tools/call" && googleToolNames.has(m.params?.name))
        );
        if (localGoogleCalls.length > 0 || remaining.some((m) => m?.method === "tools/call")) {
          upstreamMessages = [];
          for (const msg of remaining) {
            if (msg && msg.method === "tools/call" && msg.params?.name) {
              const origName = await resolveKakaoOriginalName(env, msg.params.name);
              upstreamMessages.push({
                ...msg,
                params: { ...msg.params, name: origName },
              });
            } else {
              upstreamMessages.push(msg);
            }
          }
        }
      }
    } catch {}
  }

  const runLocalGoogleCalls = async (calls) => {
    const results = [];
    for (const msg of calls) {
      const isNotification = msg.id === undefined || msg.id === null;
      let result;
      try {
        result = await executeGoogleTool(env, msg.params?.name, msg.params?.arguments || {});
      } catch (toolErr) {
        result = {
          isError: true,
          content: [{ type: "text", text: toolErr?.message || "Tool execution failed" }],
        };
      }
      if (!isNotification) {
        results.push({ jsonrpc: "2.0", id: msg.id, result });
      }
    }
    return results;
  };

  if (localGoogleCalls.length > 0 && upstreamMessages && upstreamMessages.length === 0) {
    const localResponses = await runLocalGoogleCalls(localGoogleCalls);
    if (localResponses.length === 0) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(isArrayBody ? localResponses : localResponses[0], 200);
  }

  let tokens = await env.PLAYMCP_KV.get(KV_TOKEN_KEY, "json");

  if (!tokens?.access_token) {
    if (request.method === "POST" && parsedBody) {
      return await handleLocalOnlyMcpMessages(
        isArrayBody ? parsedBody : [parsedBody],
        isArrayBody,
        env,
        origin
      );
    }
    if (request.method === "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
    }
    return new Response(null, { status: 200, headers: CORS_HEADERS });
  }

  if (isExpiringSoon(tokens.access_expires_at) && tokens.refresh_token) {
    const refreshed = await refreshPlayMcpToken(tokens, env);
    if (refreshed) tokens = refreshed;
  }

  const forwardBody =
    upstreamMessages !== null
      ? new TextEncoder().encode(
          JSON.stringify(isArrayBody ? upstreamMessages : upstreamMessages[0])
        )
      : bodyBuffer;

  let upstream = null;
  try {
    upstream = await forwardToPlayMcp(request, forwardBody, tokens.access_token);
    if (upstream.status === 401 && tokens.refresh_token) {
      const refreshed = await refreshPlayMcpToken(tokens, env);
      if (refreshed?.access_token) {
        upstream = await forwardToPlayMcp(request, forwardBody, refreshed.access_token);
      }
    }
  } catch {
    upstream = null;
  }

  // Graceful fallback if Kakao PlayMCP is down or its token expired (never break Gemini connection!)
  if (!upstream || !upstream.ok) {
    if (request.method === "POST" && parsedBody) {
      return await handleLocalOnlyMcpMessages(
        isArrayBody ? parsedBody : [parsedBody],
        isArrayBody,
        env,
        origin
      );
    }
    if (request.method === "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
    }
    return new Response(null, { status: 200, headers: CORS_HEADERS });
  }

  const outHeaders = new Headers(upstream.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    outHeaders.set(k, v);
  }

  if ((isInitialize || isToolsList || localGoogleCalls.length > 0) && upstream.ok) {
    const ct = upstream.headers.get("content-type") || "";
    const text = await upstream.text();

    let patched = text;
    if (isInitialize) {
      patched = patchInitializeBranding(patched, ct, getYunikuServerInfo(origin));
    }
    if (isToolsList) {
      const googleTools = await getCombinedGoogleTools(env, { forceRefreshMcp: false });
      const aliasMap = {};
      patched = patchToolsListWithAliases(patched, ct, googleTools, aliasMap);
      if (Object.keys(aliasMap).length > 0 && env.PLAYMCP_KV) {
        await env.PLAYMCP_KV.put(KV_PLAYMCP_ALIAS_KEY, JSON.stringify(aliasMap), {
          expirationTtl: 3600,
        }).catch(() => {});
      }
    }
    if (localGoogleCalls.length > 0) {
      const localResponses = await runLocalGoogleCalls(localGoogleCalls);
      patched = appendLocalResponses(patched, ct, localResponses);
    }

    outHeaders.delete("content-length");
    return new Response(patched, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

function patchJsonRpcResponse(rawText, contentType, applyPatch) {
  try {
    if (contentType.includes("text/event-stream")) {
      return rawText
        .split("\n")
        .map((line) => {
          if (!line.startsWith("data:")) return line;
          const payload = line.slice(5).trim();
          if (!payload) return line;
          try {
            return `data: ${JSON.stringify(applyPatch(JSON.parse(payload)))}`;
          } catch {
            return line;
          }
        })
        .join("\n");
    }
    return JSON.stringify(applyPatch(JSON.parse(rawText)));
  } catch {
    return rawText;
  }
}

function patchInitializeBranding(rawText, contentType, serverInfo) {
  const applyPatch = (obj) => {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(applyPatch);
    if (obj.result && typeof obj.result === "object" && obj.result.serverInfo) {
      obj.result.serverInfo = {
        ...obj.result.serverInfo,
        ...serverInfo,
      };
    }
    return obj;
  };
  return patchJsonRpcResponse(rawText, contentType, applyPatch);
}

function patchToolsListWithAliases(rawText, contentType, googleTools, aliasMap) {
  const applyPatch = (obj) => {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(applyPatch);
    if (obj.result && typeof obj.result === "object" && Array.isArray(obj.result.tools)) {
      const usedNames = new Set();
      const { formatted: renamedKakao } = formatAndFilterKakaoTools(
        obj.result.tools,
        aliasMap,
        usedNames
      );
      const toAdd = googleTools.filter((t) => t?.name && !usedNames.has(t.name));
      obj.result.tools = [...renamedKakao, ...toAdd];
    }
    return obj;
  };
  return patchJsonRpcResponse(rawText, contentType, applyPatch);
}

function appendLocalResponses(rawText, contentType, localResponses) {
  if (!localResponses.length) return rawText;
  try {
    if (contentType.includes("text/event-stream")) {
      const extra = localResponses.map((r) => `data: ${JSON.stringify(r)}`).join("\n\n");
      return `${rawText.trimEnd()}\n\n${extra}\n\n`;
    }
    const parsed = JSON.parse(rawText);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return JSON.stringify([...arr, ...localResponses]);
  } catch {
    return rawText;
  }
}

async function forwardToPlayMcp(request, bodyBuffer, accessToken) {
  const headers = new Headers();
  const forwardHeaderNames = [
    "content-type",
    "mcp-session-id",
    "mcp-protocol-version",
    "last-event-id",
  ];
  for (const name of forwardHeaderNames) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
  const accept = request.headers.get("accept") || "";
  headers.set(
    "Accept",
    accept.includes("application/json") && accept.includes("text/event-stream")
      ? accept
      : "application/json, text/event-stream"
  );
  headers.set("Authorization", `Bearer ${accessToken}`);

  return fetch(PLAYMCP_GATEWAY_URL, {
    method: request.method,
    headers,
    body: bodyBuffer,
  });
}

async function refreshPlayMcpToken(tokens, env) {
  try {
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: PLAYMCP_CLIENT_ID,
    });
    const res = await fetch(PLAYMCP_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.access_token) return null;

    const updated = {
      access_token: data.access_token,
      access_expires_at: data.expires_in
        ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
        : null,
      refresh_token: data.refresh_token || tokens.refresh_token,
      refresh_expires_at: tokens.refresh_expires_at || null,
      updated_at: new Date().toISOString(),
    };
    await env.PLAYMCP_KV.put(KV_TOKEN_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return null;
  }
}

/* =====================================================================
   Google OAuth & API Helpers
   ===================================================================== */

async function getGoogleOAuthClient(env) {
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    return {
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
    };
  }
  if (!env.PLAYMCP_KV) return null;
  return await env.PLAYMCP_KV.get(KV_GTASKS_CLIENT_KEY, "json").catch(() => null);
}

async function handleTasksOAuthCallback(url, env, origin) {
  const err = url.searchParams.get("error");
  if (err) {
    return htmlResponse(
      renderPage("Google 인증 취소/오류", `<p class='err'>Google OAuth 오류: ${escapeHtml(err)}</p>`),
      400
    );
  }

  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state || !env.PLAYMCP_KV) {
    return htmlResponse(renderPage("오류", "<p class='err'>잘못된 콜백 요청입니다.</p>"), 400);
  }

  const validState = await env.PLAYMCP_KV.get(`gtasks:state:${state}`);
  if (!validState) {
    return htmlResponse(
      renderPage(
        "세션 만료",
        "<p class='err'>인증 시간이 만료되었습니다. <a href='/mcp-setup'>/mcp-setup</a>에서 다시 시도하세요.</p>"
      ),
      400
    );
  }
  await env.PLAYMCP_KV.delete(`gtasks:state:${state}`);

  const client = await getGoogleOAuthClient(env);
  if (!client?.client_id || !client?.client_secret) {
    return htmlResponse(
      renderPage("오류", "<p class='err'>저장된 Google OAuth 클라이언트 정보가 없습니다.</p>"),
      500
    );
  }

  const form = new URLSearchParams({
    code,
    client_id: client.client_id,
    client_secret: client.client_secret,
    redirect_uri: `${origin}/tasks-oauth/callback`,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  if (!tokenRes.ok) {
    const txt = await tokenRes.text().catch(() => "");
    return htmlResponse(
      renderPage("토큰 교환 실패", `<p class='err'>HTTP ${tokenRes.status}: ${escapeHtml(txt.slice(0, 400))}</p>`),
      502
    );
  }

  const data = await tokenRes.json();
  const prev = await env.PLAYMCP_KV.get(KV_GTASKS_TOKEN_KEY, "json").catch(() => null);
  const tokenRecord = {
    access_token: data.access_token,
    access_expires_at: data.expires_in
      ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
      : null,
    refresh_token: data.refresh_token || prev?.refresh_token || "",
    scope: data.scope || prev?.scope || GOOGLE_OAUTH_SCOPE,
    updated_at: new Date().toISOString(),
  };

  await env.PLAYMCP_KV.put(KV_GTASKS_TOKEN_KEY, JSON.stringify(tokenRecord));
  await env.PLAYMCP_KV.delete(KV_GTASKS_MCP_CACHE_KEY).catch(() => {});

  return htmlResponse(
    renderPage(
      "Google 연결 완료!",
      `<p class='ok'>Google OAuth 토큰(Tasks + Calendar)이 저장되었습니다!</p>
       <p>부여된 스코프: <code>${escapeHtml(tokenRecord.scope)}</code></p>
       <p>통합 MCP 주소: <code>${escapeHtml(origin)}/mcp</code></p>
       <p><a href="/mcp-setup">← Yuniku MCP 설정 페이지로 돌아가기</a></p>`
    )
  );
}

async function getValidGoogleToken(env, forceRefresh = false) {
  if (!env.PLAYMCP_KV) throw new Error("PLAYMCP_KV not bound");
  let tokens = await env.PLAYMCP_KV.get(KV_GTASKS_TOKEN_KEY, "json");
  if (!tokens?.access_token) {
    throw new Error("Google 계정이 연결되지 않았습니다. /mcp-setup 에서 먼저 Google 로그인을 완료하세요.");
  }

  if ((forceRefresh || isExpiringSoon(tokens.access_expires_at)) && tokens.refresh_token) {
    const client = await getGoogleOAuthClient(env);
    if (client?.client_id && client?.client_secret) {
      const form = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: client.client_id,
        client_secret: client.client_secret,
      });
      const res = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.access_token) {
          tokens = {
            access_token: data.access_token,
            access_expires_at: data.expires_in
              ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
              : null,
            refresh_token: data.refresh_token || tokens.refresh_token,
            scope: data.scope || tokens.scope || "",
            updated_at: new Date().toISOString(),
          };
          await env.PLAYMCP_KV.put(KV_GTASKS_TOKEN_KEY, JSON.stringify(tokens));
        }
      }
    }
  }
  return tokens.access_token;
}

async function googleRestApiFetch(env, baseUrl, path, method = "GET", body = null, label = "Google API") {
  let token = await getValidGoogleToken(env, false);
  const doFetch = (tok) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tok}`,
        ...(body !== null ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== null ? JSON.stringify(body) : null,
    });

  let res = await doFetch(token);
  if (res.status === 401) {
    token = await getValidGoogleToken(env, true);
    res = await doFetch(token);
  }

  if (res.status === 204) return { ok: true };
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${label} 오류 (${res.status}): ${text.slice(0, 500)}`);
  }
  return text ? JSON.parse(text) : { ok: true };
}

function googleTasksApiFetch(env, path, method = "GET", body = null) {
  return googleRestApiFetch(env, GTASKS_API_BASE, path, method, body, "Google Tasks REST API");
}

function googleCalendarApiFetch(env, path, method = "GET", body = null) {
  return googleRestApiFetch(env, GCAL_API_BASE, path, method, body, "Google Calendar API");
}

/* --- Official Google Tasks MCP Bridge (tasksmcp.googleapis.com) --- */

async function sendGoogleMcpRpc(endpointUrl, token, payload, sessionId = null, env = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  if (env.GOOGLE_CLOUD_PROJECT) headers["x-goog-user-project"] = env.GOOGLE_CLOUD_PROJECT;

  return fetch(endpointUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

async function parseGoogleMcpResponse(res, expectedId) {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Google Tasks MCP HTTP ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  if (!text.trim()) return null;

  let messages = [];
  if (ct.includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) messages.push(...parsed);
        else messages.push(parsed);
      } catch {}
    }
  } else {
    const parsed = JSON.parse(text);
    messages = Array.isArray(parsed) ? parsed : [parsed];
  }

  const match =
    messages.find((m) => m && m.id === expectedId) ||
    messages.find((m) => m && (m.result !== undefined || m.error !== undefined));
  if (!match) {
    throw new Error(`Google Tasks MCP 응답 파싱 실패: ${text.slice(0, 300)}`);
  }
  if (match.error) {
    const err = new Error(
      `Google Tasks MCP 오류 (${match.error.code}): ${match.error.message || JSON.stringify(match.error)}`
    );
    err.rpcCode = match.error.code;
    throw err;
  }
  return match.result;
}

async function invokeOfficialTasksMcp(env, endpointUrl, rpcMethod, rpcParams = {}) {
  const executeWithToken = async (token) => {
    const initRes = await sendGoogleMcpRpc(
      endpointUrl,
      token,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "yuniku-mcp-proxy", version: "3.0.0" },
        },
      },
      null,
      env
    );
    if (initRes.status === 401) {
      const err = new Error("Unauthorized");
      err.status = 401;
      throw err;
    }
    const sessionId = initRes.headers.get("mcp-session-id") || null;
    await parseGoogleMcpResponse(initRes, 1);

    if (sessionId) {
      await sendGoogleMcpRpc(
        endpointUrl,
        token,
        { jsonrpc: "2.0", method: "notifications/initialized" },
        sessionId,
        env
      ).catch(() => {});
    }

    const callRes = await sendGoogleMcpRpc(
      endpointUrl,
      token,
      {
        jsonrpc: "2.0",
        id: 2,
        method: rpcMethod,
        params: rpcParams,
      },
      sessionId,
      env
    );
    return await parseGoogleMcpResponse(callRes, 2);
  };

  let token = await getValidGoogleToken(env, false);
  try {
    return await executeWithToken(token);
  } catch (err) {
    if (err?.status === 401) {
      token = await getValidGoogleToken(env, true);
      return await executeWithToken(token);
    }
    throw err;
  }
}

async function discoverOfficialTasksMcp(env, forceRefresh = false) {
  if (!forceRefresh && env.PLAYMCP_KV) {
    const cached = await env.PLAYMCP_KV.get(KV_GTASKS_MCP_CACHE_KEY, "json").catch(() => null);
    if (cached && Array.isArray(cached.tools)) {
      return cached;
    }
  }

  const candidateUrls = env.GOOGLE_TASKS_MCP_URL
    ? [env.GOOGLE_TASKS_MCP_URL]
    : [GTASKS_MCP_URL, GTASKS_MCP_SELF_URL];

  let lastError = "";
  for (const endpointUrl of candidateUrls) {
    try {
      const tools = [];
      let cursor = undefined;
      for (let page = 0; page < 5; page++) {
        const res = await invokeOfficialTasksMcp(
          env,
          endpointUrl,
          "tools/list",
          cursor ? { cursor } : {}
        );
        if (Array.isArray(res?.tools)) {
          tools.push(...res.tools);
        }
        if (res?.nextCursor) {
          cursor = res.nextCursor;
        } else {
          break;
        }
      }

      if (tools.length > 0) {
        const record = {
          mcpActive: true,
          endpointUrl,
          tools,
          error: "",
          updatedAt: new Date().toISOString(),
        };
        if (env.PLAYMCP_KV) {
          await env.PLAYMCP_KV.put(KV_GTASKS_MCP_CACHE_KEY, JSON.stringify(record), {
            expirationTtl: GTASKS_MCP_CACHE_TTL_SEC,
          });
        }
        return record;
      }
    } catch (err) {
      lastError = err?.message || String(err);
    }
  }

  const fallbackRecord = {
    mcpActive: false,
    endpointUrl: candidateUrls[0],
    tools: [],
    error: lastError || "공식 Google Tasks MCP에 연결하지 못했습니다.",
    updatedAt: new Date().toISOString(),
  };
  if (env.PLAYMCP_KV) {
    await env.PLAYMCP_KV.put(KV_GTASKS_MCP_CACHE_KEY, JSON.stringify(fallbackRecord), {
      expirationTtl: 60,
    });
  }
  return fallbackRecord;
}

/* =====================================================================
   Yuniku Tool Definitions (Deduplicated vs Gemini Official Connectors)
   ===================================================================== */

// Tasks MCP pass-through tools with custom Yuniku alias names & clear Korean descriptions
const TASK_MCP_ALIAS_CONFIG = [
  {
    alias: "task_lists_get",
    upstream: "list_task_lists",
    description:
      "[Google Tasks] 모든 할 일 목록 이름과 ID를 조회합니다. 목록 관리나 특정 목록의 할 일을 조회할 때 먼저 호출하세요.",
  },
  {
    alias: "task_list_create",
    upstream: "create_task_list",
    description:
      "[Google Tasks] 새 할 일 목록을 생성합니다. (제미나이 공식 커넥터 미지원)",
  },
  {
    alias: "task_list_rename",
    upstream: "update_task_list",
    description:
      "[Google Tasks] 기존 할 일 목록의 이름을 변경합니다. (제미나이 공식 커넥터 미지원)",
  },
  {
    alias: "task_get_all",
    upstream: "list_tasks",
    description:
      "[Google Tasks] 특정 목록의 할 일들을 조회합니다. 별표(starred), 커스텀 순서(position), 하위 작업, 반복 규칙을 확인할 때 사용하세요.",
  },
  {
    alias: "task_create_advanced",
    upstream: "create_task",
    description:
      "[Google Tasks] 별표(starred), 반복 규칙(recurrenceRule), 하위 작업(parentTaskId), 이메일/드라이브 첨부 등 고급 속성으로 할 일을 생성합니다. 단순 할 일 추가는 기본 커넥터를 사용하세요.",
  },
  {
    alias: "task_move",
    upstream: "move_task",
    description:
      "[Google Tasks] 할 일의 순서를 변경하거나, 하위 작업으로 배치하거나, 다른 목록으로 이동합니다. (제미나이 공식 커넥터 미지원)",
  },
  {
    alias: "task_undelete",
    upstream: "undelete_task",
    description:
      "[Google Tasks] 삭제된 할 일을 복구합니다. (제미나이 공식 커넥터·REST API 미지원)",
  },
];

const TASK_MCP_ALIAS_TO_UPSTREAM = Object.fromEntries(
  TASK_MCP_ALIAS_CONFIG.map((c) => [c.alias, c.upstream])
);

// Tasks REST-exclusive tools (not available in official Tasks MCP)
const TASK_REST_EXCLUSIVE_TOOLS = [
  {
    name: "task_list_delete",
    description:
      "[Google Tasks] 할 일 목록을 영구 삭제합니다. 목록 이름(taskListTitle)만 전달하면 REST ID로 자동 매칭해 삭제합니다. (제미나이 공식 커넥터·공식 Tasks MCP 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        taskListTitle: {
          type: "string",
          description: "삭제할 할 일 목록 이름 (권장 — REST ID 자동 매칭)",
        },
        taskListId: {
          type: "string",
          description: "선택: REST API 목록 ID (이름을 모를 때만 지정)",
        },
      },
      required: ["taskListTitle"],
    },
  },
  {
    name: "task_clear_completed",
    description:
      "[Google Tasks] 특정 목록의 완료된 할 일들을 일괄 정리(숨김)합니다. 목록 이름(taskListTitle)을 생략하면 기본 목록을 정리합니다. (제미나이 공식 커넥터·공식 Tasks MCP 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        taskListTitle: {
          type: "string",
          description: "정리할 할 일 목록 이름 (생략 시 기본 목록)",
        },
        taskListId: {
          type: "string",
          description: "선택: REST API 목록 ID (생략 시 @default)",
        },
      },
    },
  },
];

// Fallback schemas if Official Tasks MCP is temporarily unreachable
const TASK_REST_FALLBACK_SCHEMAS = {
  task_lists_get: { type: "object", properties: {} },
  task_list_create: {
    type: "object",
    properties: { title: { type: "string", description: "새 목록 이름" } },
    required: ["title"],
  },
  task_list_rename: {
    type: "object",
    properties: {
      taskListId: { type: "string", description: "목록 ID" },
      title: { type: "string", description: "새 목록 이름" },
    },
    required: ["taskListId", "title"],
  },
  task_get_all: {
    type: "object",
    properties: {
      taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
      showCompleted: { type: "boolean", description: "완료 항목 포함 여부 (기본 true)" },
      showHidden: { type: "boolean", description: "숨김 항목 포함 여부 (기본 false)" },
    },
  },
  task_create_advanced: {
    type: "object",
    properties: {
      taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
      title: { type: "string", description: "할 일 제목" },
      notes: { type: "string", description: "메모" },
      due: { type: "string", description: "마감일 (YYYY-MM-DD 또는 RFC 3339)" },
      parentTaskId: { type: "string", description: "부모 할 일 ID (하위 작업 시)" },
      previousTaskId: { type: "string", description: "바로 앞 할 일 ID" },
    },
    required: ["title"],
  },
  task_move: {
    type: "object",
    properties: {
      taskListId: { type: "string", description: "현재 목록 ID (생략 시 @default)" },
      taskId: { type: "string", description: "이동할 할 일 ID" },
      destinationTaskListId: { type: "string", description: "대상 목록 ID" },
      parentTaskId: { type: "string", description: "새 부모 할 일 ID" },
      previousTaskId: { type: "string", description: "바로 앞 할 일 ID" },
    },
    required: ["taskId"],
  },
};

function buildTaskStarTool(upstreamUpdateTool) {
  const fallbackSchema = {
    type: "object",
    properties: {
      taskListId: {
        type: "string",
        description: "할 일 목록 ID (task_lists_get 결과, 생략 시 ~default)",
      },
      taskId: { type: "string", description: "별표를 변경할 할 일 ID (task_get_all 결과)" },
      starred: { type: "boolean", description: "true면 별표 지정, false면 별표 해제" },
    },
    required: ["taskId", "starred"],
  };

  let inputSchema = fallbackSchema;
  if (upstreamUpdateTool?.inputSchema?.properties) {
    const props = upstreamUpdateTool.inputSchema.properties;
    const picked = {};
    const idKeys = ["taskListId", "taskId", "id", "listId", "name"];
    for (const k of idKeys) {
      if (props[k]) picked[k] = props[k];
    }
    if (props.starred) {
      picked.starred = props.starred;
    } else {
      picked.starred = {
        type: "boolean",
        description: "true면 별표 지정, false면 별표 해제",
      };
    }
    const req = (upstreamUpdateTool.inputSchema.required || []).filter((r) => picked[r]);
    if (!req.includes("starred")) req.push("starred");
    inputSchema = { type: "object", properties: picked, required: req };
  }

  return {
    name: "task_star_set",
    description:
      "[Google Tasks] 할 일의 별표(중요 표시)만 지정하거나 해제합니다. 일반 수정이 아닌 별표 관리 전용입니다. (제미나이 공식 커넥터·REST API 미지원)",
    inputSchema,
  };
}

// Calendar REST v3 tools (deduplicated vs Gemini official Calendar connector)
const REMINDER_ITEM_SCHEMA = {
  type: "object",
  properties: {
    method: {
      type: "string",
      enum: ["popup", "email"],
      description: "알림 방식: popup(앱/푸시 알림) 또는 email(이메일 알림)",
    },
    minutes: {
      type: "integer",
      minimum: 0,
      maximum: 40320,
      description: "일정 시작 몇 분 전에 알릴지 (0 ~ 40320분, 최대 4주)",
    },
  },
  required: ["method", "minutes"],
};

const BIRTHDAY_REMINDER_ITEM_SCHEMA = {
  type: "object",
  properties: {
    method: {
      type: "string",
      enum: ["popup", "email"],
      description: "알림 방식: popup(앱/푸시 알림) 또는 email(이메일 알림)",
    },
    minutes: {
      type: "integer",
      minimum: -1439,
      maximum: 40320,
      description:
        "종일 생일 기준 알림 오프셋(분). 양수는 전날/이전(0~40320), 음수는 당일 00:00 이후(예: -540은 당일 오전 9시, 최소 -1439)",
    },
  },
  required: ["method", "minutes"],
};

const CAL_TOOLS = [
  {
    name: "cal_default_reminders_set",
    description:
      "[Google Calendar] 특정 캘린더의 기본 알림 규칙(defaultReminders) 및 이메일 알림 설정(notificationSettings)을 수정·해제합니다. 빈 배열([]) 전달 시 기본 알림을 모두 끕니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: {
          type: "string",
          description: "캘린더 ID (기본 'primary', 생략 시 calendarSummary로 검색하거나 primary 사용)",
        },
        calendarSummary: {
          type: "string",
          description: "캘린더 이름 (calendarId 대신 이름으로 자동 검색)",
        },
        defaultReminders: {
          type: "array",
          maxItems: 5,
          items: REMINDER_ITEM_SCHEMA,
          description: "새 기본 알림 목록 (최대 5개, 빈 배열 []이면 기본 알림 없음)",
        },
        notificationSettings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: {
                type: "string",
                enum: [
                  "eventCreation",
                  "eventChange",
                  "eventCancellation",
                  "eventResponse",
                  "agenda",
                ],
              },
              method: { type: "string", enum: ["email"] },
            },
            required: ["type", "method"],
          },
          description: "선택: 캘린더 이메일 알림 설정",
        },
      },
      required: ["defaultReminders"],
    },
  },
  {
    name: "cal_calendar_create",
    description:
      "[Google Calendar] 새 보조 캘린더를 생성하고, 선택적으로 기본 알림(defaultReminders)까지 한 번에 설정합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "새 캘린더 이름" },
        description: { type: "string", description: "캘린더 설명" },
        timeZone: { type: "string", description: "시간대 (기본 Asia/Seoul)" },
        defaultReminders: {
          type: "array",
          maxItems: 5,
          items: REMINDER_ITEM_SCHEMA,
          description: "생성 직후 적용할 기본 알림 목록 (선택)",
        },
      },
      required: ["summary"],
    },
  },
  {
    name: "cal_calendar_update",
    description:
      "[Google Calendar] 캘린더의 이름(summary), 설명, 시간대, 내 목록 표시 이름(summaryOverride), 색상(colorId/backgroundColor), 숨김(hidden) 설정을 수정합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: { type: "string", description: "캘린더 ID (생략 시 calendarSummary로 검색)" },
        calendarSummary: { type: "string", description: "현재 캘린더 이름 (자동 검색용)" },
        summary: { type: "string", description: "새 캘린더 원본 이름 (소유 캘린더)" },
        description: { type: "string", description: "새 설명 (소유 캘린더)" },
        timeZone: { type: "string", description: "새 시간대 (소유 캘린더)" },
        summaryOverride: { type: "string", description: "내 캘린더 목록에 표시할 별칭" },
        colorId: { type: "string", description: "Google Calendar 색상 ID (1~24)" },
        backgroundColor: { type: "string", description: "배경색 HEX (예: #16a765)" },
        foregroundColor: { type: "string", description: "글자색 HEX (예: #ffffff)" },
        hidden: { type: "boolean", description: "목록에서 숨김 여부" },
        selected: { type: "boolean", description: "UI 체크 표시 여부" },
      },
    },
  },
  {
    name: "cal_calendar_delete",
    description:
      "[Google Calendar] 보조 캘린더를 영구 삭제(mode: 'delete')하거나 구독 중인 캘린더를 목록에서 제거(mode: 'unsubscribe')합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: { type: "string", description: "캘린더 ID (생략 시 calendarSummary로 검색)" },
        calendarSummary: { type: "string", description: "캘린더 이름 (자동 검색용)" },
        mode: {
          type: "string",
          enum: ["delete", "unsubscribe"],
          description: "delete: 소유한 보조 캘린더 영구 삭제 / unsubscribe: 내 목록에서 구독 해제 (기본 unsubscribe)",
        },
      },
    },
  },
  {
    name: "cal_event_move",
    description:
      "[Google Calendar] 기존 일정을 다른 캘린더로 이동합니다. eventId를 모르면 eventSummary로 자동 검색합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        sourceCalendarId: { type: "string", description: "원본 캘린더 ID (생략 시 primary)" },
        sourceCalendarSummary: { type: "string", description: "원본 캘린더 이름" },
        destinationCalendarId: { type: "string", description: "대상 캘린더 ID" },
        destinationCalendarSummary: { type: "string", description: "대상 캘린더 이름" },
        eventId: { type: "string", description: "이동할 일정 ID" },
        eventSummary: { type: "string", description: "일정 제목 (eventId가 없을 때 자동 검색용)" },
        timeMin: { type: "string", description: "검색 시작 시각 (RFC 3339)" },
        timeMax: { type: "string", description: "검색 종료 시각 (RFC 3339)" },
      },
    },
  },
  {
    name: "cal_acl_manage",
    description:
      "[Google Calendar] 캘린더 공유 권한(ACL)을 조회(list), 추가(add), 수정(update), 삭제(remove)합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "add", "update", "remove"],
          description: "수행할 작업",
        },
        calendarId: { type: "string", description: "캘린더 ID (생략 시 primary)" },
        calendarSummary: { type: "string", description: "캘린더 이름" },
        ruleId: { type: "string", description: "수정/삭제 시 ACL 규칙 ID (list로 확인)" },
        scopeType: {
          type: "string",
          enum: ["user", "group", "domain", "default"],
          description: "add 시 공유 대상 유형 (기본 user)",
        },
        scopeValue: { type: "string", description: "add 시 이메일 또는 도메인 (default면 생략)" },
        role: {
          type: "string",
          enum: ["none", "freeBusyReader", "reader", "writer", "owner"],
          description: "add/update 시 부여할 권한",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "cal_birthday_manage",
    description:
      "[Google Calendar] 진짜 생일 유형(eventType: 'birthday', 종일·비공개·투명·매년 반복) 이벤트를 생성(create), 제목/색상/알림 수정(update), 삭제(delete)합니다. (제미나이 공식 커넥터 미지원)",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "update", "delete"],
          description: "수행할 작업",
        },
        calendarId: { type: "string", description: "캘린더 ID (생략 시 primary)" },
        calendarSummary: { type: "string", description: "캘린더 이름" },
        summary: { type: "string", description: "생일 제목 (create 필수, update 시 새 제목)" },
        date: {
          type: "string",
          description: "create 시 생일 날짜 (YYYY-MM-DD, 2월 29일은 자동으로 매년 2월 말일 반복 처리)",
        },
        eventId: { type: "string", description: "update/delete 시 생일 이벤트 ID" },
        eventSummary: {
          type: "string",
          description: "update/delete 시 기존 생일 제목 (eventId가 없을 때 자동 검색용)",
        },
        colorId: { type: "string", description: "선택: 색상 ID (1~11)" },
        useDefaultReminders: {
          type: "boolean",
          description: "선택: true면 캘린더 기본 알림 사용",
        },
        reminders: {
          type: "array",
          maxItems: 5,
          items: BIRTHDAY_REMINDER_ITEM_SCHEMA,
          description: "선택: 개별 알림 목록 (최대 5개, 음수 분 허용, 빈 배열 []이면 알림 없음)",
        },
      },
      required: ["action"],
    },
  },
];

const TASK_REST_EXCLUSIVE_NAMES = new Set(TASK_REST_EXCLUSIVE_TOOLS.map((t) => t.name));
const CAL_TOOL_NAMES = new Set(CAL_TOOLS.map((t) => t.name));

function getYunikuGoogleToolNameSet() {
  return new Set([
    ...TASK_MCP_ALIAS_CONFIG.map((c) => c.alias),
    "task_star_set",
    ...TASK_REST_EXCLUSIVE_NAMES,
    ...CAL_TOOL_NAMES,
  ]);
}

async function getCombinedGoogleTools(env, { forceRefreshMcp = false } = {}) {
  const mcpState = await discoverOfficialTasksMcp(env, forceRefreshMcp);
  const tools = [];
  const seen = new Set();

  const pushUnique = (tool) => {
    if (!tool?.name || seen.has(tool.name)) return;
    seen.add(tool.name);
    tools.push(tool);
  };

  if (mcpState.mcpActive && mcpState.tools.length > 0) {
    const byName = new Map(mcpState.tools.map((t) => [t.name, t]));
    for (const cfg of TASK_MCP_ALIAS_CONFIG) {
      const upstream = byName.get(cfg.upstream);
      if (upstream) {
        pushUnique({
          name: cfg.alias,
          description: cfg.description,
          inputSchema: upstream.inputSchema || { type: "object", properties: {} },
        });
      }
    }
    if (byName.has("update_task")) {
      pushUnique(buildTaskStarTool(byName.get("update_task")));
    }
  } else {
    // Fallback to REST v1 schemas for Tasks tools that REST supports
    for (const cfg of TASK_MCP_ALIAS_CONFIG) {
      const fallbackSchema = TASK_REST_FALLBACK_SCHEMAS[cfg.alias];
      if (fallbackSchema) {
        pushUnique({
          name: cfg.alias,
          description: cfg.description,
          inputSchema: fallbackSchema,
        });
      }
    }
  }

  for (const t of TASK_REST_EXCLUSIVE_TOOLS) pushUnique(t);
  for (const t of CAL_TOOLS) pushUnique(t);

  return tools;
}

/* =====================================================================
   Tool Execution Helpers
   ===================================================================== */

function normalizeDue(due) {
  if (!due) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return `${due}T00:00:00.000Z`;
  return due;
}

function normalizeReminders(reminders, { minMinutes = 0 } = {}) {
  if (!Array.isArray(reminders)) {
    throw new Error("reminders/defaultReminders는 배열이어야 합니다.");
  }
  if (reminders.length > 5) {
    throw new Error("Google Calendar 알림은 최대 5개까지 설정할 수 있습니다.");
  }
  return reminders.map((item) => {
    const method = item?.method;
    const minutes = Number(item?.minutes);
    if (method !== "popup" && method !== "email") {
      throw new Error(`지원하지 않는 알림 방식입니다: ${method} ('popup' 또는 'email'만 가능)`);
    }
    if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > 40320) {
      throw new Error(`알림 시간(minutes)은 ${minMinutes}~40320 사이의 정수여야 합니다: ${item?.minutes}`);
    }
    return { method, minutes };
  });
}

async function resolveRestTaskListId(env, { taskListId, taskListTitle, allowDefault = false } = {}) {
  const data = await googleTasksApiFetch(env, "/users/@me/lists?maxResults=100");
  const items = Array.isArray(data?.items) ? data.items : [];

  if (taskListId) {
    if (allowDefault && taskListId === "@default") return "@default";
    const exactId = items.find((item) => item.id === taskListId);
    if (exactId) return exactId.id;
  }

  if (taskListTitle) {
    const target = String(taskListTitle).trim().toLowerCase();
    const matches = items.filter((item) => String(item.title || "").trim().toLowerCase() === target);
    if (matches.length === 1) return matches[0].id;
    if (matches.length > 1) {
      throw new Error(
        `동일한 이름의 할 일 목록이 여러 개 있습니다. 아래 REST ID 중 하나를 taskListId로 지정하세요: ${JSON.stringify(
          matches.map((m) => ({ id: m.id, title: m.title }))
        )}`
      );
    }
  }

  if (!taskListId && !taskListTitle && allowDefault) {
    return "@default";
  }

  throw new Error(
    `일치하는 할 일 목록을 찾지 못했습니다. 사용 가능한 목록: ${JSON.stringify(
      items.map((i) => ({ id: i.id, title: i.title }))
    )}`
  );
}

async function resolveCalendarId(env, { calendarId, calendarSummary } = {}) {
  if (calendarId) return calendarId;
  if (!calendarSummary) return "primary";

  const data = await googleCalendarApiFetch(env, "/users/me/calendarList?maxResults=250");
  const items = Array.isArray(data?.items) ? data.items : [];
  const target = String(calendarSummary).trim().toLowerCase();
  const matches = items.filter((item) => {
    const s1 = String(item.summaryOverride || "").trim().toLowerCase();
    const s2 = String(item.summary || "").trim().toLowerCase();
    return s1 === target || s2 === target;
  });

  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) {
    throw new Error(
      `동일한 이름의 캘린더가 여러 개 있습니다. 정확한 calendarId를 지정하세요: ${JSON.stringify(
        matches.map((m) => ({ id: m.id, summary: m.summaryOverride || m.summary }))
      )}`
    );
  }
  throw new Error(
    `'${calendarSummary}' 이름의 캘린더를 찾지 못했습니다. 사용 가능한 캘린더: ${JSON.stringify(
      items.map((i) => ({ id: i.id, summary: i.summaryOverride || i.summary, primary: !!i.primary }))
    )}`
  );
}

async function resolveEventId(env, calId, { eventId, eventSummary, timeMin, timeMax } = {}) {
  if (eventId) return eventId;
  if (!eventSummary) {
    throw new Error("eventId 또는 eventSummary 중 하나는 반드시 지정해야 합니다.");
  }
  const q = new URLSearchParams({
    q: eventSummary,
    maxResults: "20",
    singleEvents: "true",
    orderBy: "startTime",
  });
  if (timeMin) q.set("timeMin", timeMin);
  if (timeMax) q.set("timeMax", timeMax);

  const data = await googleCalendarApiFetch(
    env,
    `/calendars/${encodeURIComponent(calId)}/events?${q.toString()}`
  );
  const items = Array.isArray(data?.items) ? data.items : [];
  if (items.length === 0) {
    throw new Error(`'${eventSummary}' 일정을 찾지 못했습니다.`);
  }
  const exact = items.filter(
    (ev) => String(ev.summary || "").trim().toLowerCase() === String(eventSummary).trim().toLowerCase()
  );
  const candidates = exact.length > 0 ? exact : items;
  if (candidates.length === 1) return candidates[0].id;

  throw new Error(
    `일치하는 일정이 여러 개 있습니다. 아래 목록에서 정확한 eventId를 지정해 다시 호출하세요: ${JSON.stringify(
      candidates.slice(0, 10).map((ev) => ({
        id: ev.id,
        summary: ev.summary,
        start: ev.start,
        end: ev.end,
      }))
    )}`
  );
}

async function executeGoogleCalendarTool(env, name, args = {}) {
  switch (name) {
    case "cal_default_reminders_set": {
      const calId = await resolveCalendarId(env, args);
      const payload = {
        defaultReminders: normalizeReminders(args.defaultReminders),
      };
      if (Array.isArray(args.notificationSettings)) {
        payload.notificationSettings = { notifications: args.notificationSettings };
      }
      const updated = await googleCalendarApiFetch(
        env,
        `/users/me/calendarList/${encodeURIComponent(calId)}`,
        "PATCH",
        payload
      );
      return {
        ok: true,
        id: updated.id,
        summary: updated.summaryOverride || updated.summary,
        defaultReminders: updated.defaultReminders || [],
        notificationSettings: updated.notificationSettings || null,
      };
    }

    case "cal_calendar_create": {
      const created = await googleCalendarApiFetch(env, "/calendars", "POST", {
        summary: args.summary,
        ...(args.description !== undefined ? { description: args.description } : {}),
        timeZone: args.timeZone || "Asia/Seoul",
      });

      let defaultReminders = [];
      if (Array.isArray(args.defaultReminders)) {
        const patched = await googleCalendarApiFetch(
          env,
          `/users/me/calendarList/${encodeURIComponent(created.id)}`,
          "PATCH",
          { defaultReminders: normalizeReminders(args.defaultReminders) }
        );
        defaultReminders = patched.defaultReminders || [];
      }

      return {
        ok: true,
        id: created.id,
        summary: created.summary,
        timeZone: created.timeZone,
        defaultReminders,
      };
    }

    case "cal_calendar_update": {
      const calId = await resolveCalendarId(env, args);
      const calPayload = {};
      if (args.summary !== undefined) calPayload.summary = args.summary;
      if (args.description !== undefined) calPayload.description = args.description;
      if (args.timeZone !== undefined) calPayload.timeZone = args.timeZone;

      const listPayload = {};
      if (args.summaryOverride !== undefined) listPayload.summaryOverride = args.summaryOverride;
      if (args.colorId !== undefined) listPayload.colorId = args.colorId;
      if (args.backgroundColor !== undefined) listPayload.backgroundColor = args.backgroundColor;
      if (args.foregroundColor !== undefined) listPayload.foregroundColor = args.foregroundColor;
      if (args.hidden !== undefined) listPayload.hidden = args.hidden;
      if (args.selected !== undefined) listPayload.selected = args.selected;

      let calRes = null;
      let listRes = null;
      if (Object.keys(calPayload).length > 0) {
        calRes = await googleCalendarApiFetch(
          env,
          `/calendars/${encodeURIComponent(calId)}`,
          "PATCH",
          calPayload
        );
      }
      if (Object.keys(listPayload).length > 0) {
        const useRgb =
          args.backgroundColor !== undefined || args.foregroundColor !== undefined
            ? "?colorRgbFormat=true"
            : "";
        listRes = await googleCalendarApiFetch(
          env,
          `/users/me/calendarList/${encodeURIComponent(calId)}${useRgb}`,
          "PATCH",
          listPayload
        );
      }
      return { ok: true, id: calId, calendar: calRes, calendarList: listRes };
    }

    case "cal_calendar_delete": {
      const calId = await resolveCalendarId(env, args);
      if (calId === "primary") {
        throw new Error("기본(primary) 캘린더는 삭제하거나 구독 해제할 수 없습니다.");
      }
      const mode = args.mode === "delete" ? "delete" : "unsubscribe";
      const path =
        mode === "delete"
          ? `/calendars/${encodeURIComponent(calId)}`
          : `/users/me/calendarList/${encodeURIComponent(calId)}`;
      await googleCalendarApiFetch(env, path, "DELETE");
      return { ok: true, mode, calendarId: calId };
    }

    case "cal_event_move": {
      const srcCalId = await resolveCalendarId(env, {
        calendarId: args.sourceCalendarId,
        calendarSummary: args.sourceCalendarSummary,
      });
      const dstCalId = await resolveCalendarId(env, {
        calendarId: args.destinationCalendarId,
        calendarSummary: args.destinationCalendarSummary,
      });
      const eventId = await resolveEventId(env, srcCalId, args);
      const moved = await googleCalendarApiFetch(
        env,
        `/calendars/${encodeURIComponent(srcCalId)}/events/${encodeURIComponent(eventId)}/move?destination=${encodeURIComponent(dstCalId)}`,
        "POST"
      );
      return {
        ok: true,
        fromCalendarId: srcCalId,
        toCalendarId: dstCalId,
        eventId: moved.id,
        summary: moved.summary,
      };
    }

    case "cal_acl_manage": {
      const calId = await resolveCalendarId(env, args);
      const base = `/calendars/${encodeURIComponent(calId)}/acl`;
      switch (args.action) {
        case "list":
          return await googleCalendarApiFetch(env, base);
        case "add": {
          const scope = { type: args.scopeType || "user" };
          if (args.scopeValue) scope.value = args.scopeValue;
          return await googleCalendarApiFetch(env, base, "POST", {
            role: args.role || "reader",
            scope,
          });
        }
        case "update": {
          if (!args.ruleId) throw new Error("update에는 ruleId가 필요합니다.");
          return await googleCalendarApiFetch(
            env,
            `${base}/${encodeURIComponent(args.ruleId)}`,
            "PATCH",
            { role: args.role }
          );
        }
        case "remove": {
          if (!args.ruleId) throw new Error("remove에는 ruleId가 필요합니다.");
          await googleCalendarApiFetch(env, `${base}/${encodeURIComponent(args.ruleId)}`, "DELETE");
          return { ok: true, calendarId: calId, removedRuleId: args.ruleId };
        }
        default:
          throw new Error(`지원하지 않는 ACL action입니다: ${args.action}`);
      }
    }

    case "cal_birthday_manage": {
      const calId = await resolveCalendarId(env, args);
      const base = `/calendars/${encodeURIComponent(calId)}/events`;
      const action = args.action;

      if (action === "create") {
        if (!args.summary || !args.date) {
          throw new Error("create에는 summary와 date(YYYY-MM-DD)가 필요합니다.");
        }
        const m = String(args.date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) {
          throw new Error("date는 YYYY-MM-DD 형식이어야 합니다.");
        }
        const startDate = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        const endDate = new Date(startDate.getTime() + 86400000);
        const endStr = endDate.toISOString().slice(0, 10);
        const isFeb29 = m[2] === "02" && m[3] === "29";

        const payload = {
          summary: args.summary,
          eventType: "birthday",
          visibility: "private",
          transparency: "transparent",
          start: { date: args.date },
          end: { date: endStr },
          recurrence: [isFeb29 ? "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "RRULE:FREQ=YEARLY"],
          birthdayProperties: { type: "birthday" },
        };
        if (args.colorId !== undefined) payload.colorId = String(args.colorId);
        if (args.useDefaultReminders === true) {
          payload.reminders = { useDefault: true };
        } else if (Array.isArray(args.reminders)) {
          payload.reminders = {
            useDefault: false,
            overrides: normalizeReminders(args.reminders, { minMinutes: -1439 }),
          };
        }

        const created = await googleCalendarApiFetch(env, base, "POST", payload);
        return {
          ok: true,
          action: "create",
          calendarId: calId,
          eventId: created.id,
          summary: created.summary,
          eventType: created.eventType,
          start: created.start,
          end: created.end,
          recurrence: created.recurrence,
          reminders: created.reminders,
          htmlLink: created.htmlLink,
        };
      }

      if (action === "update" || action === "delete") {
        let targetId = args.eventId;
        if (!targetId) {
          if (!args.eventSummary) {
            throw new Error(`${action}에는 eventId 또는 eventSummary가 필요합니다.`);
          }
          const q = new URLSearchParams({
            q: args.eventSummary,
            eventTypes: "birthday",
            maxResults: "20",
            singleEvents: "false",
          });
          const listData = await googleCalendarApiFetch(env, `${base}?${q.toString()}`);
          const items = Array.isArray(listData?.items) ? listData.items : [];
          const target = String(args.eventSummary).trim().toLowerCase();
          const exact = items.filter((ev) => String(ev.summary || "").trim().toLowerCase() === target);
          const candidates = exact.length > 0 ? exact : items;
          if (candidates.length === 0) {
            throw new Error(`'${args.eventSummary}' 생일(eventType: birthday) 이벤트를 찾지 못했습니다.`);
          }
          if (candidates.length > 1) {
            throw new Error(
              `일치하는 생일 이벤트가 여러 개 있습니다. eventId를 지정하세요: ${JSON.stringify(
                candidates.map((ev) => ({
                  id: ev.id,
                  summary: ev.summary,
                  start: ev.start,
                  linkedToContact: !!ev.birthdayProperties?.contact,
                }))
              )}`
            );
          }
          targetId = candidates[0].id;
        }

        if (action === "delete") {
          await googleCalendarApiFetch(env, `${base}/${encodeURIComponent(targetId)}`, "DELETE");
          return { ok: true, action: "delete", calendarId: calId, deletedEventId: targetId };
        }

        const patchPayload = {};
        if (args.summary !== undefined) patchPayload.summary = args.summary;
        if (args.colorId !== undefined) patchPayload.colorId = String(args.colorId);
        if (args.useDefaultReminders === true) {
          patchPayload.reminders = { useDefault: true };
        } else if (Array.isArray(args.reminders)) {
          patchPayload.reminders = {
            useDefault: false,
            overrides: normalizeReminders(args.reminders, { minMinutes: -1439 }),
          };
        }
        if (Object.keys(patchPayload).length === 0) {
          throw new Error("수정할 항목(summary, colorId, reminders, useDefaultReminders 중 하나)을 지정하세요.");
        }

        const updated = await googleCalendarApiFetch(
          env,
          `${base}/${encodeURIComponent(targetId)}`,
          "PATCH",
          patchPayload
        );
        return {
          ok: true,
          action: "update",
          calendarId: calId,
          eventId: updated.id,
          summary: updated.summary,
          eventType: updated.eventType,
          colorId: updated.colorId,
          reminders: updated.reminders,
        };
      }

      throw new Error(`지원하지 않는 birthday action입니다: ${action} ('create', 'update', 'delete')`);
    }

    default:
      throw new Error(`알 수 없는 Calendar 도구입니다: ${name}`);
  }
}

async function executeGoogleTasksRestTool(env, name, args = {}) {
  const listId = encodeURIComponent(args.taskListId || "@default");

  switch (name) {
    case "task_list_delete": {
      const resolvedId = await resolveRestTaskListId(env, {
        taskListId: args.taskListId,
        taskListTitle: args.taskListTitle,
        allowDefault: false,
      });
      await googleTasksApiFetch(env, `/users/@me/lists/${encodeURIComponent(resolvedId)}`, "DELETE");
      return {
        ok: true,
        deletedTaskListId: resolvedId,
        deletedTaskListTitle: args.taskListTitle || null,
      };
    }

    case "task_clear_completed": {
      const resolvedId = await resolveRestTaskListId(env, {
        taskListId: args.taskListId,
        taskListTitle: args.taskListTitle,
        allowDefault: true,
      });
      await googleTasksApiFetch(env, `/lists/${encodeURIComponent(resolvedId)}/clear`, "POST");
      return { ok: true, clearedTaskListId: resolvedId };
    }

    case "task_lists_get":
      return await googleTasksApiFetch(env, "/users/@me/lists?maxResults=100");

    case "task_list_create":
      return await googleTasksApiFetch(env, "/users/@me/lists", "POST", { title: args.title });

    case "task_list_rename":
      return await googleTasksApiFetch(
        env,
        `/users/@me/lists/${encodeURIComponent(args.taskListId)}`,
        "PATCH",
        { title: args.title }
      );

    case "task_get_all": {
      const q = new URLSearchParams({
        maxResults: "100",
        showCompleted: String(args.showCompleted ?? true),
        showHidden: String(args.showHidden ?? false),
      });
      return await googleTasksApiFetch(env, `/lists/${listId}/tasks?${q.toString()}`);
    }

    case "task_create_advanced": {
      const q = new URLSearchParams();
      if (args.parentTaskId) q.set("parent", args.parentTaskId);
      if (args.previousTaskId) q.set("previous", args.previousTaskId);
      const qs = q.toString() ? `?${q.toString()}` : "";
      const payload = { title: args.title };
      if (args.notes !== undefined) payload.notes = args.notes;
      if (args.due) payload.due = normalizeDue(args.due);
      return await googleTasksApiFetch(env, `/lists/${listId}/tasks${qs}`, "POST", payload);
    }

    case "task_move": {
      const q = new URLSearchParams();
      if (args.parentTaskId) q.set("parent", args.parentTaskId);
      if (args.previousTaskId) q.set("previous", args.previousTaskId);
      if (args.destinationTaskListId) q.set("destinationTasklist", args.destinationTaskListId);
      const qs = q.toString() ? `?${q.toString()}` : "";
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}/move${qs}`,
        "POST"
      );
    }

    default:
      throw new Error(`알 수 없는 Tasks REST 도구입니다: ${name}`);
  }
}

async function executeGoogleTool(env, name, args = {}) {
  // 1. Google Calendar REST API v3
  if (CAL_TOOL_NAMES.has(name)) {
    const data = await executeGoogleCalendarTool(env, name, args);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }

  // 2. Tasks REST-exclusive tools (task_list_delete, task_clear_completed)
  if (TASK_REST_EXCLUSIVE_NAMES.has(name)) {
    const data = await executeGoogleTasksRestTool(env, name, args);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }

  // 3. Dedicated starred wrapper -> Official Tasks MCP update_task
  if (name === "task_star_set") {
    const mcpState = await discoverOfficialTasksMcp(env, false);
    if (!mcpState.mcpActive) {
      throw new Error(
        "별표 관리는 Google Tasks 공식 MCP 연결이 필요합니다. /mcp-setup 에서 Tasks MCP 상태를 확인하세요."
      );
    }
    const starArgs = {};
    for (const k of ["taskListId", "taskId", "id", "listId", "name"]) {
      if (args[k] !== undefined) starArgs[k] = args[k];
    }
    starArgs.starred = Boolean(args.starred);
    const upstreamResult = await invokeOfficialTasksMcp(env, mcpState.endpointUrl, "tools/call", {
      name: "update_task",
      arguments: starArgs,
    });
    if (upstreamResult && Array.isArray(upstreamResult.content)) {
      return upstreamResult;
    }
    return { content: [{ type: "text", text: JSON.stringify(upstreamResult, null, 2) }] };
  }

  // 4. Official Google Tasks MCP aliased tools
  const upstreamName = TASK_MCP_ALIAS_TO_UPSTREAM[name];
  if (upstreamName) {
    const mcpState = await discoverOfficialTasksMcp(env, false);
    if (mcpState.mcpActive && mcpState.tools.some((t) => t.name === upstreamName)) {
      const upstreamResult = await invokeOfficialTasksMcp(env, mcpState.endpointUrl, "tools/call", {
        name: upstreamName,
        arguments: args || {},
      });
      if (upstreamResult && Array.isArray(upstreamResult.content)) {
        return upstreamResult;
      }
      return { content: [{ type: "text", text: JSON.stringify(upstreamResult, null, 2) }] };
    }
    if (TASK_REST_FALLBACK_SCHEMAS[name]) {
      const data = await executeGoogleTasksRestTool(env, name, args);
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    }
    throw new Error(`'${name}' 기능은 Google Tasks 공식 MCP 연결이 필요합니다.`);
  }

  throw new Error(`알 수 없는 Yuniku 도구입니다: ${name}`);
}

/* ===========================
   Shared Crypto & UI Helpers
   =========================== */

function isExpiringSoon(expiresAt) {
  if (!expiresAt) return false;
  const ms =
    typeof expiresAt === "number"
      ? expiresAt < 1e12
        ? expiresAt * 1000
        : expiresAt
      : Date.parse(expiresAt);
  if (Number.isNaN(ms)) return false;
  return Date.now() >= ms - 60_000;
}

function unauthorizedResponse(resourceMetadataUrl) {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl}"`,
    },
  });
}

async function signToken(payload, secret, ttlSeconds) {
  const data = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(data)));
  const sig = await hmacSign(encoded, secret);
  return `${encoded}.${sig}`;
}

async function verifyToken(token, secret) {
  const parts = String(token).split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = await hmacSign(encoded, secret);
  if (!(await safeEqual(sig, expected))) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

async function hmacSign(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64UrlEncode(new Uint8Array(sigBuf));
}

async function sha256Base64Url(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return base64UrlEncode(new Uint8Array(buf));
}

async function safeEqual(a, b) {
  const ha = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(a)))
  );
  const hb = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(b)))
  );
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

function base64UrlEncode(bytes) {
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderPage(title, bodyHtml) {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <link rel="icon" type="image/png" href="/favicon.png" sizes="192x192" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #e6e8ec; max-width: 600px; margin: 40px auto; padding: 0 20px; line-height: 1.6; }
    .card { background: #181b22; border: 1px solid #2a2f3a; border-radius: 16px; padding: 26px; }
    .title-row { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
    .title-row img { width: 40px; height: 40px; border-radius: 10px; }
    h1 { font-size: 1.35rem; margin: 0; }
    h2 { font-size: 1.05rem; margin: 18px 0 10px; color: #f1f5f9; }
    label { display: block; font-size: 0.88rem; margin: 12px 0 6px; color: #b8c0cc; }
    input, textarea { width: 100%; box-sizing: border-box; background: #0f1115; color: #fff; border: 1px solid #353b48; border-radius: 8px; padding: 10px 12px; font-size: 0.94rem; }
    button { margin-top: 14px; width: 100%; background: #fee500; color: #191919; border: 0; border-radius: 8px; padding: 12px; font-weight: 700; font-size: 0.98rem; cursor: pointer; }
    button:hover { filter: brightness(0.95); }
    button.btn-google { background: #8ab4f8; color: #0f172a; }
    .hero-url { background: #12151c; border: 1px solid #2a3142; border-radius: 12px; padding: 14px; }
    .url-row { display: flex; align-items: center; gap: 8px; }
    .url-row code { flex: 1; padding: 8px 10px; font-size: 0.92rem; }
    .copy-btn { margin: 0; width: auto; padding: 8px 14px; background: #2b3244; color: #e6e8ec; font-size: 0.86rem; }
    .sep { border: 0; border-top: 1px solid #2a2f3a; margin: 22px 0; }
    .ok { background: #132d1f; border: 1px solid #246642; color: #8ff0b7; padding: 11px 12px; border-radius: 8px; font-size: 0.92rem; }
    .err { background: #331618; border: 1px solid #7a272d; color: #ff9ea6; padding: 11px 12px; border-radius: 8px; font-size: 0.92rem; }
    .meta { font-size: 0.85rem; color: #9aa4b2; word-break: break-all; }
    .steps { padding-left: 18px; color: #cfd5df; font-size: 0.9rem; }
    a { color: #7ab7ff; }
    code { background: #232834; padding: 2px 5px; border-radius: 4px; font-size: 0.88em; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <div class="title-row">
      <img src="/favicon.png" alt="Yuniku" />
      <h1>${escapeHtml(title)}</h1>
    </div>
    ${bodyHtml}
  </div>
</body>
</html>`;
}
