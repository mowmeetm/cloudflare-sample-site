const PLAYMCP_GATEWAY_URL = "https://playmcp.kakao.com/mcp";
const PLAYMCP_OTT_EXCHANGE_URL = "https://playmcp.kakao.com/api/v1/auths/otts:exchange";
const PLAYMCP_TOKEN_URL = "https://playauth.kakao.com/playmcp/oauth2/token";
const PLAYMCP_CLIENT_ID = "HElMUWdVoroTsrXxezeTSemg8gXzzCKWARb5MJux8gY";
const KV_TOKEN_KEY = "playmcp:tokens";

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
    path === "/playmcp-setup" ||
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
      return await handleSetup(request, env);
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
      <p>Gemini에서 내 카카오 PlayMCP 프록시에 연결하려고 합니다.</p>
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
    return htmlResponse(renderPage("Gemini PlayMCP 연결 승인", bodyHtml));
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

async function handleSetup(request, env) {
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
        headers: {
          accept: "*/*",
          "Content-Type": "application/json",
        },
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
  const secret = env.TOKEN_SECRET || env.ADMIN_PASSWORD;
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);

  if (!match || !secret) {
    return unauthorizedResponse(origin);
  }

  const payload = await verifyToken(match[1], secret);
  if (!payload || payload.typ !== "access") {
    return unauthorizedResponse(origin);
  }

  if (!env.PLAYMCP_KV) {
    return jsonResponse({ error: "server_error", error_description: "PLAYMCP_KV not bound" }, 500);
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

  const bodyBuffer =
    request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();

  let upstream = await forwardToPlayMcp(request, bodyBuffer, tokens.access_token);

  if (upstream.status === 401 && tokens.refresh_token) {
    const refreshed = await refreshPlayMcpToken(tokens, env);
    if (refreshed?.access_token) {
      upstream = await forwardToPlayMcp(request, bodyBuffer, refreshed.access_token);
    }
  }

  const outHeaders = new Headers(upstream.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    outHeaders.set(k, v);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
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

function isExpiringSoon(expiresAt) {
  if (!expiresAt) return false;
  const ms = typeof expiresAt === "number" ? (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) : Date.parse(expiresAt);
  if (Number.isNaN(ms)) return false;
  return Date.now() >= ms - 60_000;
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

function unauthorizedResponse(origin) {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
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
  const ha = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(a))));
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(b))));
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
    code { background: #232834; padding: 2px 5px; border-radius: 4px; font-size: 0.88em; }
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
