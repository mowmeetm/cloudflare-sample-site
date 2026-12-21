const PLAYMCP_GATEWAY_URL = "https://playmcp.kakao.com/mcp";
const PLAYMCP_OTT_EXCHANGE_URL = "https://playmcp.kakao.com/api/v1/auths/otts:exchange";
const PLAYMCP_TOKEN_URL = "https://playauth.kakao.com/playmcp/oauth2/token";
const PLAYMCP_CLIENT_ID = "HElMUWdVoroTsrXxezeTSemg8gXzzCKWARb5MJux8gY";
const KV_TOKEN_KEY = "playmcp:tokens";

const GTASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GTASKS_SCOPE = "https://www.googleapis.com/auth/tasks";
const KV_GTASKS_CLIENT_KEY = "gtasks:oauth_client";
const KV_GTASKS_TOKEN_KEY = "gtasks:tokens";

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
    path === "/tasks-mcp" ||
    path.startsWith("/tasks-mcp/") ||
    path === "/playmcp-setup" ||
    path === "/tasks-setup" ||
    path === "/tasks-oauth/callback" ||
    path === "/oauth/register" ||
    path === "/oauth/authorize" ||
    path === "/oauth/token" ||
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp" ||
    path === "/.well-known/oauth-protected-resource/tasks-mcp" ||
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

    if (path === "/.well-known/oauth-protected-resource/tasks-mcp") {
      return jsonResponse({
        resource: `${origin}/tasks-mcp`,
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

    if (path === "/playmcp-setup") {
      return await handlePlayMcpSetup(request, env);
    }

    if (path === "/tasks-setup") {
      return await handleTasksSetup(request, env, origin);
    }

    if (path === "/tasks-oauth/callback") {
      return await handleTasksOAuthCallback(url, env, origin);
    }

    if (path === "/mcp" || path.startsWith("/mcp/")) {
      return await handleMcpProxy(request, env, origin);
    }

    if (path === "/tasks-mcp" || path.startsWith("/tasks-mcp/")) {
      return await handleTasksMcp(request, env, origin);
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
      <p>Gemini에서 내 개인 MCP 서버에 연결하려고 합니다.</p>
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
        <button type="submit">Gemini 연결 승인</button>
      </form>
    `;
    return htmlResponse(renderPage("Gemini MCP 연결 승인", bodyHtml));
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
   Kakao PlayMCP Proxy (/mcp)
   =========================== */

async function handlePlayMcpSetup(request, env) {
  let messageHtml = "";

  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") || "");
    const rawOttInput = String(form.get("ott") || "").trim();

    if (!env.ADMIN_PASSWORD) {
      messageHtml = "<p class='err'>Cloudflare 환경 변수 <code>ADMIN_PASSWORD</code>를 먼저 설정하세요.</p>";
    } else if (!(await safeEqual(password, env.ADMIN_PASSWORD))) {
      messageHtml = "<p class='err'>관리자 비밀번호가 일치하지 않습니다.</p>";
    } else if (!env.PLAYMCP_KV) {
      messageHtml = "<p class='err'>Cloudflare KV 바인딩 <code>PLAYMCP_KV</code>가 설정되지 않았습니다.</p>";
    } else {
      const ott = extractOtt(rawOttInput);
      const res = await fetch(PLAYMCP_OTT_EXCHANGE_URL, {
        method: "POST",
        headers: { accept: "*/*", "Content-Type": "application/json" },
        body: JSON.stringify({ tokenValue: ott }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        messageHtml = `<p class='err'>OTT 교환 실패 (HTTP ${res.status}): ${escapeHtml(errText.slice(0, 300))}</p>`;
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
          messageHtml = `<p class='err'>응답에서 accessToken을 찾지 못했습니다: <code>${escapeHtml(JSON.stringify(data).slice(0, 300))}</code></p>`;
        } else {
          await env.PLAYMCP_KV.put(KV_TOKEN_KEY, JSON.stringify(tokenRecord));
          messageHtml = `<p class='ok'>PlayMCP 토큰이 성공적으로 저장되었습니다! 이제 Gemini에서 <code>/mcp</code> 주소로 연결하세요.</p>`;
        }
      }
    }
  }

  let statusHtml = "<p class='meta'>현재 저장된 PlayMCP 토큰: <strong>없음</strong></p>";
  if (env.PLAYMCP_KV) {
    const saved = await env.PLAYMCP_KV.get(KV_TOKEN_KEY, "json").catch(() => null);
    if (saved?.access_token) {
      statusHtml = `<p class='meta'>현재 저장된 PlayMCP 토큰: <strong>연결됨</strong> (갱신 시각: ${escapeHtml(saved.updated_at || "-")})</p>`;
    }
  }

  const bodyHtml = `
    ${messageHtml}
    ${statusHtml}
    <ol class="steps">
      <li><a href="https://playmcp.kakao.com/toolbox" target="_blank" rel="noreferrer">PlayMCP 도구함</a>에 접속해 원하는 도구를 담습니다.</li>
      <li><strong>[OpenClaw와 연결]</strong> 버튼을 누르고 생성된 프롬프트 전체(또는 <code>oneTimeToken</code> 값)를 복사합니다.</li>
      <li>아래에 붙여넣고 저장을 누릅니다.</li>
    </ol>
    <form method="POST" action="/playmcp-setup">
      <label>관리자 비밀번호 (ADMIN_PASSWORD)</label>
      <input type="password" name="password" required />
      <label>PlayMCP OTT (또는 OpenClaw 연결 프롬프트 전체)</label>
      <textarea name="ott" rows="4" required placeholder="oneTimeToken 값 또는 복사한 프롬프트 전체를 붙여넣으세요"></textarea>
      <button type="submit">OTT 교환 및 토큰 저장</button>
    </form>
  `;

  return htmlResponse(renderPage("PlayMCP 프록시 초기 설정", bodyHtml));
}

function extractOtt(input) {
  const match = input.match(/oneTimeToken["'\s:=]+([A-Za-z0-9._~+/=-]+)/i);
  if (match && match[1]) return match[1].trim();
  return input.trim();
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
  let localTasksCalls = [];
  let upstreamMessages = null;

  if (bodyBuffer && request.method === "POST") {
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(bodyBuffer));
      isArrayBody = Array.isArray(parsedBody);
      const list = isArrayBody ? parsedBody : [parsedBody];
      isInitialize = list.some((m) => m && m.method === "initialize");
      isToolsList = list.some((m) => m && m.method === "tools/list");
      const taskNames = new Set(GTASKS_TOOLS.map((t) => t.name));
      localTasksCalls = list.filter(
        (m) => m && m.method === "tools/call" && taskNames.has(m.params?.name)
      );
      if (localTasksCalls.length > 0) {
        upstreamMessages = list.filter(
          (m) => !(m && m.method === "tools/call" && taskNames.has(m.params?.name))
        );
      }
    } catch {}
  }

  const runLocalTaskCalls = async (calls) => {
    const results = [];
    for (const msg of calls) {
      const isNotification = msg.id === undefined || msg.id === null;
      let result;
      try {
        const data = await executeGoogleTasksTool(env, msg.params?.name, msg.params?.arguments || {});
        result = { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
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

  if (localTasksCalls.length > 0 && upstreamMessages && upstreamMessages.length === 0) {
    const localResponses = await runLocalTaskCalls(localTasksCalls);
    if (localResponses.length === 0) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(isArrayBody ? localResponses : localResponses[0], 200);
  }

  let tokens = await env.PLAYMCP_KV.get(KV_TOKEN_KEY, "json");
  if (!tokens?.access_token) {
    return jsonResponse(
      {
        error: "playmcp_not_configured",
        error_description: "Visit /playmcp-setup to link your PlayMCP OTT token first.",
      },
      503
    );
  }

  if (isExpiringSoon(tokens.access_expires_at) && tokens.refresh_token) {
    const refreshed = await refreshPlayMcpToken(tokens, env);
    if (refreshed) tokens = refreshed;
  }

  const forwardBody =
    localTasksCalls.length > 0 && upstreamMessages
      ? new TextEncoder().encode(JSON.stringify(upstreamMessages))
      : bodyBuffer;

  let upstream = await forwardToPlayMcp(request, forwardBody, tokens.access_token);

  if (upstream.status === 401 && tokens.refresh_token) {
    const refreshed = await refreshPlayMcpToken(tokens, env);
    if (refreshed?.access_token) {
      upstream = await forwardToPlayMcp(request, forwardBody, refreshed.access_token);
    }
  }

  const outHeaders = new Headers(upstream.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    outHeaders.set(k, v);
  }

  if ((isInitialize || isToolsList || localTasksCalls.length > 0) && upstream.ok) {
    const ct = upstream.headers.get("content-type") || "";
    const text = await upstream.text();

    let patched = text;
    if (isInitialize) {
      const kakaoIcons = [
        { src: `${origin}/mcp-icons/kakao.png`, mimeType: "image/png", sizes: ["128x128"] },
        { src: `${origin}/mcp-icons/kakao.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
      ];
      patched = patchInitializeIcons(patched, ct, {
        title: "Kakao PlayMCP & Google Tasks",
        icons: kakaoIcons,
      });
    }
    if (isToolsList) {
      patched = patchToolsList(patched, ct, GTASKS_TOOLS);
    }
    if (localTasksCalls.length > 0) {
      const localResponses = await runLocalTaskCalls(localTasksCalls);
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

function patchInitializeIcons(rawText, contentType, branding) {
  const applyPatch = (obj) => {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(applyPatch);
    if (obj.result && typeof obj.result === "object" && obj.result.serverInfo) {
      obj.result.serverInfo = {
        ...obj.result.serverInfo,
        title: branding.title,
        icons: branding.icons,
      };
    }
    return obj;
  };
  return patchJsonRpcResponse(rawText, contentType, applyPatch);
}

function patchToolsList(rawText, contentType, extraTools) {
  const applyPatch = (obj) => {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(applyPatch);
    if (obj.result && typeof obj.result === "object" && Array.isArray(obj.result.tools)) {
      const existingNames = new Set(obj.result.tools.map((t) => t && t.name));
      const toAdd = extraTools.filter((t) => !existingNames.has(t.name));
      obj.result.tools = [...obj.result.tools, ...toAdd];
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
    "accept",
    "content-type",
    "mcp-session-id",
    "mcp-protocol-version",
    "last-event-id",
  ];
  for (const name of forwardHeaderNames) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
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

/* ===========================
   Google Tasks MCP (/tasks-mcp)
   =========================== */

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

async function handleTasksSetup(request, env, origin) {
  const callbackUrl = `${origin}/tasks-oauth/callback`;
  let messageHtml = "";

  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") || "");
    const clientId = String(form.get("client_id") || "").trim();
    const clientSecret = String(form.get("client_secret") || "").trim();

    if (!env.ADMIN_PASSWORD) {
      messageHtml = "<p class='err'>Cloudflare 환경 변수 <code>ADMIN_PASSWORD</code>를 먼저 설정하세요.</p>";
    } else if (!(await safeEqual(password, env.ADMIN_PASSWORD))) {
      messageHtml = "<p class='err'>관리자 비밀번호가 일치하지 않습니다.</p>";
    } else if (!env.PLAYMCP_KV) {
      messageHtml = "<p class='err'>Cloudflare KV 바인딩 <code>PLAYMCP_KV</code>가 설정되지 않았습니다.</p>";
    } else {
      let existing = await getGoogleOAuthClient(env);
      const finalClientId = clientId || existing?.client_id || "";
      const finalClientSecret = clientSecret || existing?.client_secret || "";

      if (!finalClientId || !finalClientSecret) {
        messageHtml = "<p class='err'>Google OAuth 클라이언트 ID와 보안 비밀번호를 입력하세요.</p>";
      } else {
        await env.PLAYMCP_KV.put(
          KV_GTASKS_CLIENT_KEY,
          JSON.stringify({ client_id: finalClientId, client_secret: finalClientSecret })
        );

        const state = `gt_${crypto.randomUUID().replace(/-/g, "")}`;
        await env.PLAYMCP_KV.put(`gtasks:state:${state}`, "1", { expirationTtl: 600 });

        const authUrl = new URL(GOOGLE_AUTH_URL);
        authUrl.searchParams.set("client_id", finalClientId);
        authUrl.searchParams.set("redirect_uri", callbackUrl);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("scope", GTASKS_SCOPE);
        authUrl.searchParams.set("access_type", "offline");
        authUrl.searchParams.set("prompt", "consent");
        authUrl.searchParams.set("state", state);

        return Response.redirect(authUrl.toString(), 302);
      }
    }
  }

  const savedClient = await getGoogleOAuthClient(env);
  const savedTokens = env.PLAYMCP_KV
    ? await env.PLAYMCP_KV.get(KV_GTASKS_TOKEN_KEY, "json").catch(() => null)
    : null;

  const statusHtml = savedTokens?.access_token
    ? `<p class='ok'>Google Tasks 연결 상태: <strong>연결됨</strong> (갱신 시각: ${escapeHtml(savedTokens.updated_at || "-")})<br/>Gemini MCP 서버 URL (카카오 통합): <code>${escapeHtml(origin)}/mcp</code><br/>Google Tasks 단독 URL: <code>${escapeHtml(origin)}/tasks-mcp</code></p>`
    : `<p class='meta'>Google Tasks 연결 상태: <strong>미연결</strong></p>`;

  const bodyHtml = `
    ${messageHtml}
    ${statusHtml}
    <ol class="steps">
      <li><a href="https://console.cloud.google.com/apis/library/tasks.googleapis.com" target="_blank" rel="noreferrer">Google Cloud Console</a>에서 <strong>Google Tasks API</strong>를 사용 설정합니다.</li>
      <li><strong>OAuth 클라이언트 (웹 애플리케이션)</strong>의 <strong>승인된 리디렉션 URI</strong>에 아래 주소를 추가합니다:<br/><code>${escapeHtml(callbackUrl)}</code></li>
      <li>아래에 <code>ADMIN_PASSWORD</code>와 Google OAuth 클라이언트 ID·비밀번호를 입력하고 <strong>Google 계정으로 연결</strong>을 누르세요.</li>
    </ol>
    <form method="POST" action="/tasks-setup">
      <label>관리자 비밀번호 (ADMIN_PASSWORD)</label>
      <input type="password" name="password" required />
      <label>Google OAuth 클라이언트 ID ${savedClient?.client_id ? "(이미 저장됨 - 변경 시에만 입력)" : ""}</label>
      <input type="text" name="client_id" ${savedClient?.client_id ? "" : "required"} placeholder="xxxx.apps.googleusercontent.com" />
      <label>Google OAuth 클라이언트 보안 비밀번호 ${savedClient?.client_secret ? "(이미 저장됨 - 변경 시에만 입력)" : ""}</label>
      <input type="password" name="client_secret" ${savedClient?.client_secret ? "" : "required"} placeholder="GOCSPX-..." />
      <button type="submit">Google 계정으로 Tasks 연결하기</button>
    </form>
  `;

  return htmlResponse(renderPage("Google Tasks MCP 설정", bodyHtml));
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
      renderPage("세션 만료", "<p class='err'>인증 시간이 만료되었습니다. <a href='/tasks-setup'>/tasks-setup</a>에서 다시 시도하세요.</p>"),
      400
    );
  }
  await env.PLAYMCP_KV.delete(`gtasks:state:${state}`);

  const client = await getGoogleOAuthClient(env);
  if (!client?.client_id || !client?.client_secret) {
    return htmlResponse(renderPage("오류", "<p class='err'>저장된 Google OAuth 클라이언트 정보가 없습니다.</p>"), 500);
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
    updated_at: new Date().toISOString(),
  };

  await env.PLAYMCP_KV.put(KV_GTASKS_TOKEN_KEY, JSON.stringify(tokenRecord));

  return htmlResponse(
    renderPage(
      "Google Tasks 연결 완료!",
      `<p class='ok'>Google Tasks 토큰이 안전하게 저장되었습니다!</p>
       <p>이제 Gemini 웹의 <strong>MCP 서버에 연결</strong>에 아래 주소를 입력하세요:</p>
       <p><code>${escapeHtml(origin)}/tasks-mcp</code></p>
       <p class='meta'>(자동 등록이 지원되므로 클라이언트 ID/비밀번호는 비워두고 다음을 누르면 됩니다.)</p>`
    )
  );
}

async function getValidGoogleTasksToken(env, forceRefresh = false) {
  if (!env.PLAYMCP_KV) throw new Error("PLAYMCP_KV not bound");
  let tokens = await env.PLAYMCP_KV.get(KV_GTASKS_TOKEN_KEY, "json");
  if (!tokens?.access_token) {
    throw new Error("Google Tasks가 연결되지 않았습니다. /tasks-setup 에서 먼저 Google 로그인을 완료하세요.");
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
            updated_at: new Date().toISOString(),
          };
          await env.PLAYMCP_KV.put(KV_GTASKS_TOKEN_KEY, JSON.stringify(tokens));
        }
      }
    }
  }
  return tokens.access_token;
}

async function googleTasksApiFetch(env, path, method = "GET", body = null) {
  let token = await getValidGoogleTasksToken(env, false);
  const doFetch = (tok) =>
    fetch(`${GTASKS_API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tok}`,
        ...(body !== null ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== null ? JSON.stringify(body) : null,
    });

  let res = await doFetch(token);
  if (res.status === 401) {
    token = await getValidGoogleTasksToken(env, true);
    res = await doFetch(token);
  }

  if (res.status === 204) return { ok: true };
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Google Tasks API 오류 (${res.status}): ${text.slice(0, 400)}`);
  }
  return text ? JSON.parse(text) : { ok: true };
}

const GTASKS_TOOLS = [
  {
    name: "list_task_lists",
    description: "사용자의 모든 Google Tasks 할 일 목록(Task Lists)을 조회합니다.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_task_list",
    description: "새로운 Google Tasks 할 일 목록(Task List)을 생성합니다.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string", description: "새 목록 이름" } },
      required: ["title"],
    },
  },
  {
    name: "update_task_list",
    description: "기존 Google Tasks 할 일 목록의 이름을 변경합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID" },
        title: { type: "string", description: "새 목록 이름" },
      },
      required: ["taskListId", "title"],
    },
  },
  {
    name: "delete_task_list",
    description: "Google Tasks 할 일 목록을 삭제합니다.",
    inputSchema: {
      type: "object",
      properties: { taskListId: { type: "string", description: "삭제할 목록 ID" } },
      required: ["taskListId"],
    },
  },
  {
    name: "list_tasks",
    description: "특정 목록(기본값 @default)의 할 일들을 조회합니다. 하위 작업(parent) 정보도 함께 반환됩니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        showCompleted: { type: "boolean", description: "완료된 항목 포함 여부 (기본 true)" },
        showHidden: { type: "boolean", description: "숨겨진 항목 포함 여부 (기본 false)" },
      },
    },
  },
  {
    name: "get_task",
    description: "특정 할 일 1개의 상세 정보를 조회합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "할 일 ID" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "create_task",
    description: "새 할 일 또는 하위 작업(Subtask)을 생성합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        title: { type: "string", description: "할 일 제목" },
        notes: { type: "string", description: "메모/설명" },
        due: { type: "string", description: "마감일 (YYYY-MM-DD 또는 RFC 3339)" },
        parentTaskId: { type: "string", description: "하위 작업으로 넣을 부모 할 일 ID" },
        previousTaskId: { type: "string", description: "특정 할 일 바로 아래에 배치할 때 앞선 할 일 ID" },
      },
      required: ["title"],
    },
  },
  {
    name: "update_task",
    description: "기존 할 일의 제목, 메모, 마감일 또는 상태를 수정합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "할 일 ID" },
        title: { type: "string", description: "새 제목" },
        notes: { type: "string", description: "새 메모" },
        due: { type: "string", description: "새 마감일 (YYYY-MM-DD 또는 RFC 3339)" },
        status: { type: "string", enum: ["needsAction", "completed"], description: "상태" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "complete_task",
    description: "할 일을 완료(completed) 처리합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "할 일 ID" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "uncomplete_task",
    description: "완료된 할 일을 미완료(needsAction)로 되돌립니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "할 일 ID" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "move_task",
    description: "할 일을 다른 목록으로 옮기거나, 하위 작업 계층/순서(우선순위)를 재배치합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "현재 목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "이동할 할 일 ID" },
        destinationTaskListId: { type: "string", description: "옮길 대상 목록 ID" },
        parentTaskId: { type: "string", description: "새 부모 할 일 ID (하위 작업으로 이동 시)" },
        previousTaskId: { type: "string", description: "바로 위에 위치할 할 일 ID (순서 변경 시)" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "delete_task",
    description: "할 일을 삭제합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
        taskId: { type: "string", description: "삭제할 할 일 ID" },
      },
      required: ["taskId"],
    },
  },
  {
    name: "clear_completed_tasks",
    description: "특정 목록의 완료된 할 일들을 모두 정리(숨김)합니다.",
    inputSchema: {
      type: "object",
      properties: {
        taskListId: { type: "string", description: "목록 ID (생략 시 @default)" },
      },
    },
  },
];

function normalizeDue(due) {
  if (!due) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return `${due}T00:00:00.000Z`;
  return due;
}

async function executeGoogleTasksTool(env, name, args = {}) {
  const listId = encodeURIComponent(args.taskListId || "@default");

  switch (name) {
    case "list_task_lists":
      return await googleTasksApiFetch(env, "/users/@me/lists?maxResults=100");

    case "create_task_list":
      return await googleTasksApiFetch(env, "/users/@me/lists", "POST", { title: args.title });

    case "update_task_list":
      return await googleTasksApiFetch(
        env,
        `/users/@me/lists/${encodeURIComponent(args.taskListId)}`,
        "PATCH",
        { title: args.title }
      );

    case "delete_task_list":
      return await googleTasksApiFetch(
        env,
        `/users/@me/lists/${encodeURIComponent(args.taskListId)}`,
        "DELETE"
      );

    case "list_tasks": {
      const q = new URLSearchParams({
        maxResults: "100",
        showCompleted: String(args.showCompleted ?? true),
        showHidden: String(args.showHidden ?? false),
      });
      return await googleTasksApiFetch(env, `/lists/${listId}/tasks?${q.toString()}`);
    }

    case "get_task":
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}`
      );

    case "create_task": {
      const q = new URLSearchParams();
      if (args.parentTaskId) q.set("parent", args.parentTaskId);
      if (args.previousTaskId) q.set("previous", args.previousTaskId);
      const qs = q.toString() ? `?${q.toString()}` : "";
      const payload = { title: args.title };
      if (args.notes !== undefined) payload.notes = args.notes;
      if (args.due) payload.due = normalizeDue(args.due);
      return await googleTasksApiFetch(env, `/lists/${listId}/tasks${qs}`, "POST", payload);
    }

    case "update_task": {
      const payload = {};
      if (args.title !== undefined) payload.title = args.title;
      if (args.notes !== undefined) payload.notes = args.notes;
      if (args.due !== undefined) payload.due = normalizeDue(args.due);
      if (args.status !== undefined) {
        payload.status = args.status;
        if (args.status === "needsAction") payload.completed = null;
      }
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}`,
        "PATCH",
        payload
      );
    }

    case "complete_task":
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}`,
        "PATCH",
        { status: "completed" }
      );

    case "uncomplete_task":
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}`,
        "PATCH",
        { status: "needsAction", completed: null }
      );

    case "move_task": {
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

    case "delete_task":
      return await googleTasksApiFetch(
        env,
        `/lists/${listId}/tasks/${encodeURIComponent(args.taskId)}`,
        "DELETE"
      );

    case "clear_completed_tasks":
      return await googleTasksApiFetch(env, `/lists/${listId}/clear`, "POST");

    default:
      throw new Error(`알 수 없는 도구입니다: ${name}`);
  }
}

async function handleTasksMcp(request, env, origin) {
  const authErr = await verifyBearerAuth(
    request,
    env,
    `${origin}/.well-known/oauth-protected-resource/tasks-mcp`
  );
  if (authErr) return authErr;

  if (request.method === "DELETE") {
    return new Response(null, { status: 200, headers: CORS_HEADERS });
  }
  if (request.method === "GET") {
    return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      400
    );
  }

  const messages = Array.isArray(body) ? body : [body];
  const responses = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const isNotification = msg.id === undefined || msg.id === null;

    if (msg.method === "notifications/initialized" || msg.method === "notifications/cancelled") {
      continue;
    }

    let result = null;
    let error = null;

    try {
      if (msg.method === "initialize") {
        const requestedVersion = msg.params?.protocolVersion || "2025-11-25";
        result = {
          protocolVersion: requestedVersion,
          capabilities: { tools: {} },
          serverInfo: {
            name: "google-tasks-mcp",
            title: "Google Tasks",
            version: "1.0.0",
            description: "Google Tasks 목록·하위작업·이동·정렬 MCP",
            icons: [
              { src: `${origin}/favicon.png`, mimeType: "image/png", sizes: ["192x192"] },
              { src: `${origin}/mcp-icons/tasks.png`, mimeType: "image/png", sizes: ["128x128"] },
              { src: `${origin}/mcp-icons/tasks.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
            ],
          },
        };
      } else if (msg.method === "ping") {
        result = {};
      } else if (msg.method === "tools/list") {
        result = { tools: GTASKS_TOOLS };
      } else if (msg.method === "tools/call") {
        const toolName = msg.params?.name;
        const toolArgs = msg.params?.arguments || {};
        try {
          const data = await executeGoogleTasksTool(env, toolName, toolArgs);
          result = {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          };
        } catch (toolErr) {
          result = {
            isError: true,
            content: [{ type: "text", text: toolErr?.message || "Tool execution failed" }],
          };
        }
      } else {
        error = { code: -32601, message: `Method not found: ${msg.method}` };
      }
    } catch (e) {
      error = { code: -32603, message: e?.message || "Internal error" };
    }

    if (!isNotification) {
      responses.push(
        error
          ? { jsonrpc: "2.0", id: msg.id, error }
          : { jsonrpc: "2.0", id: msg.id, result }
      );
    }
  }

  if (responses.length === 0) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  return jsonResponse(Array.isArray(body) ? responses : responses[0], 200);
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
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/png" href="/favicon.png" sizes="192x192" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #e6e8ec; max-width: 560px; margin: 48px auto; padding: 0 20px; line-height: 1.6; }
    .card { background: #181b22; border: 1px solid #2a2f3a; border-radius: 14px; padding: 24px; }
    h1 { font-size: 1.3rem; margin-top: 0; }
    label { display: block; font-size: 0.9rem; margin: 14px 0 6px; color: #b8c0cc; }
    input, textarea { width: 100%; box-sizing: border-box; background: #0f1115; color: #fff; border: 1px solid #353b48; border-radius: 8px; padding: 10px 12px; font-size: 0.95rem; }
    button { margin-top: 18px; width: 100%; background: #fee500; color: #191919; border: 0; border-radius: 8px; padding: 12px; font-weight: 700; font-size: 1rem; cursor: pointer; }
    button:hover { filter: brightness(0.95); }
    .ok { background: #132d1f; border: 1px solid #246642; color: #8ff0b7; padding: 12px; border-radius: 8px; }
    .err { background: #331618; border: 1px solid #7a272d; color: #ff9ea6; padding: 12px; border-radius: 8px; }
    .meta { font-size: 0.85rem; color: #9aa4b2; word-break: break-all; }
    .steps { padding-left: 18px; color: #cfd5df; font-size: 0.92rem; }
    a { color: #7ab7ff; }
    code { background: #232834; padding: 2px 5px; border-radius: 4px; font-size: 0.88em; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    ${bodyHtml}
  </div>
</body>
</html>`;
}
