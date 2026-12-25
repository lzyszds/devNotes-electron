import { MAP, MINIMAX_MODELS, isMinimax, toExposed, toUpstream } from "./mapping"
import dashboardHtml from "../dashboard.html"

export interface Env {
  DB: D1Database
  UPSTREAM_BASE_URL: string
  MINIMAX_BASE_URL?: string
}

type UsageKind = "ok" | "error"
type UsageInput = {
  kind: UsageKind
  exposed: string
  upstream: string
  fresh?: number
  cacheRead?: number
  out?: number
  sid?: string
  status?: number
  note?: string
}

type RemoteSummary =
  | { supported: true; http: number; data: any }
  | { supported: false; http?: number; error?: string; hint?: string }

const SESSION_COOKIE = "oc_proxy_session"
const DEFAULT_MINIMAX_BASE_URL = "https://api.minimaxi.com/anthropic"
const SECURITY_HEADERS: Record<string, string> = {
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-content-type-options": "nosniff",
}

function responseHeaders(extra: Record<string, string> = {}): Headers {
  const headers = new Headers(SECURITY_HEADERS)
  for (const [key, value] of Object.entries(extra)) headers.set(key, value)
  return headers
}

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders({ "content-type": "application/json; charset=utf-8", ...extra }),
  })
}

function errorResponse(message: string, status: number, type = "api_error"): Response {
  return json({ type: "error", error: { type, message } }, status)
}

function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get("cookie") ?? ""
  const out: Record<string, string> = {}
  for (const part of raw.split(";")) {
    const index = part.indexOf("=")
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    try { out[key] = decodeURIComponent(value) } catch { out[key] = value }
  }
  return out
}

function bearerToken(request: Request): string | null {
  const apiKey = request.headers.get("x-api-key")?.trim()
  if (apiKey) return apiKey
  const authorization = request.headers.get("authorization")?.trim() ?? ""
  if (authorization.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice(7).trim()
    if (token) return token
  }
  return null
}

function requestToken(request: Request): string | null {
  return bearerToken(request) ?? parseCookies(request)[SESSION_COOKIE] ?? null
}

function requireToken(request: Request): string | Response {
  const token = requestToken(request)
  return token || errorResponse("An API token is required.", 401, "authentication_error")
}

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization, x-api-key, anthropic-version, anthropic-beta",
    "access-control-expose-headers": "content-type, retry-after",
  }
}

function upstreamHeaders(request: Request, token: string, sid: string): Headers {
  const headers = new Headers({
    "content-type": "application/json",
    "authorization": `Bearer ${token}`,
    "x-api-key": token,
    "anthropic-version": request.headers.get("anthropic-version") ?? "2023-06-01",
    "x-opencode-session": sid,
  })
  const beta = request.headers.get("anthropic-beta")
  if (beta) headers.set("anthropic-beta", beta)
  return headers
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("")
}

async function sessionFor(body: any): Promise<string> {
  const seed = JSON.stringify(body?.system ?? "") + "||" + JSON.stringify((body?.messages ?? [])[0] ?? "")
  return (await sha256(seed)).slice(0, 32)
}

function lastNumber(text: string, expression: RegExp): number | null {
  let value: number | null = null
  for (const match of text.matchAll(expression)) value = Number(match[1])
  return value
}

function usageFromText(text: string) {
  return {
    fresh: lastNumber(text, /"input_tokens"\s*:\s*(\d+)/g) ?? lastNumber(text, /"prompt_cache_miss_tokens"\s*:\s*(\d+)/g) ?? 0,
    cacheRead: lastNumber(text, /"cache_read_input_tokens"\s*:\s*(\d+)/g) ?? lastNumber(text, /"prompt_cache_hit_tokens"\s*:\s*(\d+)/g) ?? 0,
    out: lastNumber(text, /"output_tokens"\s*:\s*(\d+)/g) ?? 0,
  }
}

function recordUsage(env: Env, input: UsageInput): Promise<void> {
  return env.DB.prepare(
    `INSERT INTO usage (created_at, kind, exposed, upstream, fresh, cache_read, output_tokens, sid, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    new Date().toISOString(), input.kind, input.exposed, input.upstream,
    input.fresh ?? 0, input.cacheRead ?? 0, input.out ?? 0,
    input.sid ?? null, input.status ?? null, input.note?.slice(0, 200) ?? null,
  ).run().then(() => undefined)
}

function auditStream(
  stream: ReadableStream<Uint8Array>,
  env: Env,
  exposed: string,
  upstream: string,
  sid: string,
): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ""
  return (async () => {
    const reader = stream.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) buffer += decoder.decode(value, { stream: true })
        if (buffer.length > 400_000) buffer = buffer.slice(-200_000)
      }
      await recordUsage(env, { kind: "ok", exposed, upstream, sid, ...usageFromText(buffer) })
    } finally {
      reader.releaseLock()
    }
  })()
}

function normalizeRemote(data: any): any {
  const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null
  const quota = data?.quota ?? {}
  const today = data?.usage?.today ?? {}
  const all = data?.usage?.total ?? {}
  const limit = number(quota.limit) ?? number(quota.total) ?? number(data?.limit) ?? number(data?.total)
  const used = number(quota.used) ?? number(data?.used) ?? number(data?.consumed) ?? number(data?.total_used)
  const subscriptionSource = data?.subscription && typeof data.subscription === "object" ? data.subscription : data
  const pick = (key: string) => number(subscriptionSource?.[key])
  const daily = pick("daily_usage_usd")
  const weekly = pick("weekly_usage_usd")
  const monthly = pick("monthly_usage_usd")

  return {
    mode: data?.mode ?? null,
    valid: data?.isValid ?? data?.is_valid ?? data?.isActive ?? data?.is_active ?? null,
    status: data?.status ?? null,
    unit: data?.unit ?? data?.currency ?? "USD",
    balance: number(data?.remaining) ?? number(data?.balance) ?? number(data?.available) ?? number(quota.remaining),
    quota: limit !== null || used !== null ? { limit, used } : null,
    rateLimits: Array.isArray(data?.rate_limits) ? data.rate_limits.map((x: any) => ({
      window: x.window ?? "?", limit: number(x.limit), used: number(x.used),
      remaining: number(x.remaining), resetAt: x.reset_at ?? x.resetAt ?? null,
    })) : [],
    today: { requests: number(today.requests) ?? 0, tokens: number(today.total_tokens) ?? 0, cost: number(today.actual_cost) },
    allTime: { requests: number(all.requests) ?? 0, tokens: number(all.total_tokens) ?? 0, cost: number(all.actual_cost) },
    subscription: daily === null && weekly === null && monthly === null ? null : {
      daily, dailyLimit: pick("daily_limit_usd"), weekly, weeklyLimit: pick("weekly_limit_usd"),
      monthly, monthlyLimit: pick("monthly_limit_usd"),
      windowStart: subscriptionSource?.weekly_window_start ?? subscriptionSource?.window_start ?? null,
      expiresAt: subscriptionSource?.expires_at ?? null,
    },
    raw: data,
  }
}

async function fetchRemote(baseUrl: string, token: string, days = 30): Promise<RemoteSummary> {
  const url = `${baseUrl.replace(/\/+$/, "")}/usage?days=${days}`
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, "x-api-key": token },
    })
    const text = await response.text()
    let data: any
    try { data = JSON.parse(text) } catch { data = null }
    if (!response.ok || !data || typeof data !== "object") {
      return { supported: false, http: response.status, hint: text.trim().slice(0, 200) }
    }
    return { supported: true, http: response.status, data: normalizeRemote(data) }
  } catch (error) {
    return { supported: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function localSummary(env: Env, days: number) {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()
  const [totalResult, rowsResult] = await Promise.all([
    env.DB.prepare(`SELECT kind, COUNT(*) AS requests FROM usage GROUP BY kind`).all(),
    env.DB.prepare(`SELECT created_at AS t, kind, exposed, upstream, fresh, cache_read AS cacheRead, output_tokens AS out, sid
                    FROM usage WHERE created_at >= ? ORDER BY id DESC LIMIT 10000`).bind(cutoff).all(),
  ])
  const total = { requests: 0, fresh: 0, cacheRead: 0, out: 0, errors: 0 }
  for (const row of totalResult.results as any[]) {
    if (row.kind === "error") total.errors = Number(row.requests)
    else total.requests = Number(row.requests)
  }
  const dayMap = new Map<string, any>()
  const modelMap = new Map<string, any>()
  const bucket = () => ({ requests: 0, fresh: 0, cacheRead: 0, out: 0 })
  const add = (target: any, row: any) => {
    target.requests++
    target.fresh += Number(row.fresh) || 0
    target.cacheRead += Number(row.cacheRead) || 0
    target.out += Number(row.out) || 0
  }
  for (const row of rowsResult.results as any[]) {
    if (row.kind === "error") continue
    const day = String(row.t).slice(0, 10)
    if (!dayMap.has(day)) dayMap.set(day, bucket())
    add(dayMap.get(day), row)
    const key = `${row.exposed}\u0000${row.upstream}`
    if (!modelMap.has(key)) modelMap.set(key, bucket())
    add(modelMap.get(key), row)
  }
  const withRate = (value: any) => ({ ...value, hitRate: value.fresh + value.cacheRead ? value.cacheRead / (value.fresh + value.cacheRead) : null })
  return {
    ledger: "cloudflare-d1",
    days,
    total,
    byDay: [...dayMap.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, value]) => ({ day, bucket: value, hitRate: withRate(value).hitRate })),
    byModel: [...modelMap.entries()].sort((a, b) => b[1].requests - a[1].requests).map(([key, value]) => {
      const [exposed, upstream] = key.split("\u0000")
      return { exposed, upstream, bucket: value, hitRate: withRate(value).hitRate }
    }),
  }
}

async function proxyMessages(request: Request, env: Env, ctx: ExecutionContext, token: string): Promise<Response> {
  let body: any
  try { body = await request.json() } catch { return errorResponse("Invalid JSON body.", 400, "invalid_request_error") }

  const requestedModel = body?.model
  const exposed = isMinimax(requestedModel) ? requestedModel : toExposed(requestedModel)
  const upstreamModel = isMinimax(requestedModel) ? MINIMAX_MODELS[requestedModel] : toUpstream(exposed)
  const upstreamBase = isMinimax(requestedModel)
    ? (env.MINIMAX_BASE_URL ?? DEFAULT_MINIMAX_BASE_URL)
    : env.UPSTREAM_BASE_URL
  body.model = upstreamModel
  const sid = await sessionFor(body)
  let upstream: Response
  try {
    upstream = await fetch(`${upstreamBase.replace(/\/+$/, "")}/messages`, {
      method: "POST",
      headers: upstreamHeaders(request, token, sid),
      body: JSON.stringify(body),
    })
  } catch (error) {
    const note = error instanceof Error ? error.message : String(error)
    ctx.waitUntil(recordUsage(env, { kind: "error", exposed, upstream: upstreamModel, sid, note }))
    return errorResponse(`Upstream unreachable: ${note}`, 502)
  }

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "")
    ctx.waitUntil(recordUsage(env, { kind: "error", exposed, upstream: upstreamModel, sid, status: upstream.status, note: text }))
    return new Response(text, {
      status: upstream.status,
      headers: responseHeaders({ "content-type": upstream.headers.get("content-type") ?? "application/json", ...corsHeaders() }),
    })
  }
  if (!upstream.body) return new Response(null, { status: upstream.status, headers: responseHeaders(corsHeaders()) })

  if (!body.stream) {
    const text = await upstream.text()
    ctx.waitUntil(recordUsage(env, { kind: "ok", exposed, upstream: upstreamModel, sid, ...usageFromText(text) }))
    return new Response(text, {
      status: upstream.status,
      headers: responseHeaders({ "content-type": upstream.headers.get("content-type") ?? "application/json", ...corsHeaders() }),
    })
  }

  const [clientStream, auditStreamBody] = upstream.body.tee()
  ctx.waitUntil(auditStream(auditStreamBody, env, exposed, upstreamModel, sid))
  const headers = new Headers(upstream.headers)
  headers.set("content-type", upstream.headers.get("content-type") ?? "text/event-stream")
  headers.set("cache-control", "no-cache, no-transform")
  for (const [key, value] of Object.entries(corsHeaders())) headers.set(key, value)
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value)
  return new Response(clientStream, { status: upstream.status, headers })
}

async function listRequests(env: Env, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 200, 1), 2000)
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0)
  const kind = url.searchParams.get("kind")
  const where = kind === "ok" || kind === "error" ? "WHERE kind = ?" : ""
  const count = kind === "ok" || kind === "error"
    ? await env.DB.prepare(`SELECT COUNT(*) AS total FROM usage ${where}`).bind(kind).first<{ total: number }>()
    : await env.DB.prepare("SELECT COUNT(*) AS total FROM usage").first<{ total: number }>()
  const query = `SELECT created_at AS t, kind, exposed, upstream, fresh, cache_read AS cacheRead, output_tokens AS out, sid, status, note
                 FROM usage ${where} ORDER BY id DESC LIMIT ? OFFSET ?`
  const rows = kind === "ok" || kind === "error"
    ? await env.DB.prepare(query).bind(kind, limit, offset).all()
    : await env.DB.prepare(query).bind(limit, offset).all()
  return json({ generatedAt: new Date().toISOString(), total: Number(count?.total ?? 0), limit, offset, kind: kind ?? null, rows: rows.results })
}

async function probeModels(env: Env, request: Request, token: string): Promise<Response> {
  const models = MAP.expose.filter((item) => !isMinimax(item.id))
  const results = await Promise.all(models.map(async ({ id }) => {
    const started = Date.now()
    const exposed = toExposed(id)
    const upstreamModel = toUpstream(exposed)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const response = await fetch(`${env.UPSTREAM_BASE_URL.replace(/\/+$/, "")}/messages`, {
        method: "POST",
        signal: controller.signal,
        headers: { ...Object.fromEntries(upstreamHeaders(request, token, "probe")), accept: "text/event-stream" },
        body: JSON.stringify({ model: upstreamModel, max_tokens: 8, stream: true, messages: [{ role: "user", content: "hi" }] }),
      })
      if (!response.ok) return { model: id, ok: false, status: response.status, ttfbMs: null, totalMs: Date.now() - started, echoedModel: null, error: (await response.text()).slice(0, 200) }
      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      let ttfbMs: number | null = null
      if (reader) for (;;) {
        const next = await reader.read()
        if (next.done) break
        if (ttfbMs === null && next.value?.length) ttfbMs = Date.now() - started
        buffer += decoder.decode(next.value, { stream: true })
      }
      return { model: id, ok: true, status: response.status, ttfbMs, totalMs: Date.now() - started, echoedModel: buffer.match(/"model"\s*:\s*"([^"]+)"/)?.[1] ?? null, error: null }
    } catch (error) {
      return { model: id, ok: false, status: 0, ttfbMs: null, totalMs: Date.now() - started, echoedModel: null, error: error instanceof Error ? error.message : String(error) }
    } finally { clearTimeout(timer) }
  }))
  return json({ generatedAt: new Date().toISOString(), results })
}

async function remoteKeyLookup(env: Env, request: Request, token: string): Promise<Response> {
  let body: any
  try { body = await request.json() } catch { return errorResponse("Invalid JSON body.", 400, "invalid_request_error") }
  const key = typeof body?.key === "string" ? body.key.trim() : ""
  if (key.length < 8 || key.length > 512) return errorResponse("key is invalid.", 400, "invalid_request_error")
  const remote = await fetchRemote(env.UPSTREAM_BASE_URL, key, 30)
  return json({ generatedAt: new Date().toISOString(), upstream: env.UPSTREAM_BASE_URL, keyTail: `...${key.slice(-4)}`, remote })
}

const LOGIN_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>oc-proxy 登录</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f1f4fb;color:#151a2b;font:16px system-ui,-apple-system,sans-serif}.card{width:min(420px,calc(100% - 32px));padding:28px;border-radius:20px;background:#fff;box-shadow:0 18px 50px #23325a1f}h1{margin:0 0 8px;font-size:22px}p{color:#5b6478;line-height:1.6;margin:0 0 22px}label{display:block;font-size:14px;font-weight:600;margin-bottom:8px}input{width:100%;min-height:48px;box-sizing:border-box;padding:12px;border:1px solid #b8c0d0;border-radius:10px;font:inherit}button{width:100%;min-height:48px;margin-top:16px;border:0;border-radius:10px;background:#3b5bd9;color:#fff;font:600 15px system-ui;cursor:pointer}small{display:block;margin-top:16px;color:#7d879c;line-height:1.5}@media(prefers-color-scheme:dark){body{background:#12151d;color:#f3f5fa}.card{background:#202530;box-shadow:0 18px 50px #0006}p,small{color:#aab3c5}input{background:#161a23;color:#fff;border-color:#566075}}</style></head><body><main class="card"><h1>oc-proxy</h1><p>请输入你的 API token。token 只保存在当前登录 Cookie 中，并按请求转发到上游，不会写入服务端账本。</p><form method="post" action="/dashboard/login"><label for="token">API token</label><input id="token" name="token" type="password" autocomplete="current-password" required autofocus><button type="submit">进入看板</button></form><small>Claude Desktop 或其他客户端仍应把 token 配置在自己的 API Key 设置中。</small></main></body></html>`

function dashboardResponse(request: Request): Response {
  return new Response(dashboardHtml, {
    headers: responseHeaders({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }),
  })
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: responseHeaders(corsHeaders()) })

    if (request.method === "POST" && url.pathname === "/dashboard/login") {
      const form = await request.formData().catch(() => null)
      const token = String(form?.get("token") ?? "").trim()
      if (token.length < 8 || token.length > 512) return new Response(LOGIN_HTML, { status: 400, headers: responseHeaders({ "content-type": "text/html; charset=utf-8" }) })
      return new Response(null, {
        status: 303,
        headers: responseHeaders({
          location: "/",
          "set-cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
        }),
      })
    }
    if (request.method === "POST" && url.pathname === "/dashboard/logout") {
      return new Response(null, { status: 303, headers: responseHeaders({ location: "/", "set-cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, "clear-site-data": '"cookies", "storage"' }) })
    }
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/dashboard")) {
      return requestToken(request) ? dashboardResponse(request) : new Response(LOGIN_HTML, { headers: responseHeaders({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }) })
    }

    const tokenOrResponse = requireToken(request)
    if (tokenOrResponse instanceof Response) return tokenOrResponse
    const token = tokenOrResponse

    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true })
    if (request.method === "GET" && url.pathname === "/v1/models") {
      return json({ object: "list", data: MAP.expose.map(({ id, name }) => ({ id, object: "model", created: 1790000000, owned_by: "oc-proxy-worker", display_name: name })) }, 200, corsHeaders())
    }
    if (request.method === "POST" && url.pathname === "/v1/messages/count_tokens") {
      let body: any
      try { body = await request.json() } catch { return errorResponse("Invalid JSON body.", 400, "invalid_request_error") }
      const chars = JSON.stringify(body?.messages ?? []).length + JSON.stringify(body?.system ?? "").length + JSON.stringify(body?.tools ?? []).length
      return json({ input_tokens: Math.ceil(chars / 3.5) }, 200, corsHeaders())
    }
    if (request.method === "POST" && url.pathname === "/v1/messages") return proxyMessages(request, env, ctx, token)
    if (request.method === "GET" && url.pathname === "/usage") {
      const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 7, 1), 365)
      const [local, remote] = await Promise.all([localSummary(env, days), fetchRemote(env.UPSTREAM_BASE_URL, token, 30)])
      return json({ generatedAt: new Date().toISOString(), windowDays: days, local, remote })
    }
    if (request.method === "GET" && url.pathname === "/usage/requests") return listRequests(env, request)
    if (request.method === "POST" && url.pathname === "/usage/key") return remoteKeyLookup(env, request, token)
    if (request.method === "GET" && url.pathname === "/probe/models") return probeModels(env, request, token)

    return errorResponse(`Not found: ${url.pathname}`, 404, "not_found")
  },
}
