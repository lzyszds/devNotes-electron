/*
 * MITM 抓包与 Rewrite 调试引擎。
 *
 * 设计取舍（为什么是现在这个样子）：
 * 1. 不引入重型 MITM 依赖。仓库里没有 node-forge，也不希望为了一个默认关闭的调试功能
 *    再塞一个第三方库；因此根证书用系统 openssl CLI 生成/签发，叶证书按 host 缓存到磁盘。
 *    openssl 缺失时只让「白名单解密」不可用，代理本身仍能透明转发，并在错误里说清楚原因。
 * 2. 默认关闭、默认拒绝。只有命中 hostnames 白名单的 CONNECT 才会被 TLS 解密；其余流量
 *    经 sing-box mixed 入站原样透传（依旧会发一次 CONNECT，但绝不解密字节）。
 * 3. 上游一律走 127.0.0.1 的 sing-box mixed 端口（HTTP CONNECT），这样分流/节点选择仍然
 *    由 sing-box 负责，MITM 只做「本地调试层」，不碰用户的实际代理链路。
 * 4. 只有「应抓包」的请求才留 body：MITM 关闭、或 HTTPS 不在白名单时只记一条不含 body
 *    的轻量记录（便于确认开关状态），否则开着 MITM 会让全量流量的 body 都进内存。
 *    抓包数据只在内存里保留环形缓冲（500 条），超限时从最旧的整条会话开始丢。
 *    注意：上限按「已截断后的体积」计，500 条 × 2MB 的极端局面不在保护范围内；
 *    真要长期抓大响应，请把 maxBodyBytes 调小。
 * 5. 所有对外函数都做了异常兜底：主进程绝不能因为一条畸形请求或证书生成失败而崩溃。
 */
import { execFile } from 'child_process'
import { createHash, createPrivateKey, randomBytes, X509Certificate } from 'crypto'
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { promises as fsp } from 'fs'
import * as http from 'http'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import * as tls from 'tls'
import { app } from 'electron'
import Store from 'electron-store'
import type { AddressInfo } from 'net'
import type { Duplex } from 'stream'
import type {
  MitmConfig,
  MitmHeaderRewrite,
  MitmMapLocal,
  MitmSessionDetail,
  MitmSessionSummary,
  MitmUrlRewrite,
} from './types'

/* ------------------------------------------------------------------ */
/* 对外类型                                                            */
/* ------------------------------------------------------------------ */

export interface MitmStartOptions {
  listenPort: number
  /** sing-box mixed 入站地址，默认 127.0.0.1 */
  upstreamHost?: string
  /** sing-box mixed 入站端口；为 0 时直连目标（不经过 sing-box） */
  upstreamPort?: number
  config: MitmConfig
}

export interface MitmCaStatus {
  /** 没有根证书时为空串，方便直接映射到「未生成」状态 */
  caPath: string
  caTrusted: boolean
  /** SHA-256 指纹（AA:BB:… 形式） */
  certFingerprint: string
}

export interface MitmTrustResult {
  caTrusted: boolean
}

export interface MitmExportResult {
  path: string | null
}

export type MitmSessionListener = (session: MitmSessionSummary) => void

/* ------------------------------------------------------------------ */
/* 常量与模块状态                                                      */
/* ------------------------------------------------------------------ */

const CA_COMMON_NAME = 'devNotes MITM Root CA'
const MITM_DIR_NAME = 'proxy-mitm'
const CA_DAYS = 3650
/** 叶证书 397 天：Apple 对 TLS 服务端证书的 398 天上限，留一天余量 */
const LEAF_DAYS = 397
/** 环形缓冲条数 */
const MAX_SESSIONS = 500
/**
 * body 总预算。单条上限由用户配置（默认 2MB），但 500 条 sum 起来仍然可能过 GB；
 * 超出时优先丢弃最旧的整条会话，保证主进程内存可控。
 */
const MAX_RETAINED_BODY_BYTES = 64 * 1024 * 1024
/** CONNECT 上游响应头读取上限，防止畸形上游把内存顶爆 */
const MAX_UPSTREAM_HEADER_BYTES = 64 * 1024
const CONNECT_TIMEOUT_MS = 15_000
const TRUST_KEY = 'ca-trusted'
const SECURITY_BIN = '/usr/bin/security'

const EMPTY_CONFIG: MitmConfig = {
  enabled: false,
  hostnames: [],
  urlRewrites: [],
  headerRewrites: [],
  mapLocals: [],
  maxBodyBytes: 2 * 1024 * 1024,
}

interface CompiledRule<T> {
  rule: T
  re: RegExp
}

interface CompiledConfig {
  config: MitmConfig
  urlRewrites: CompiledRule<MitmUrlRewrite>[]
  requestHeaderRewrites: CompiledRule<MitmHeaderRewrite>[]
  responseHeaderRewrites: CompiledRule<MitmHeaderRewrite>[]
  mapLocals: CompiledRule<MitmMapLocal>[]
  maxBodyBytes: number
}

interface RequestTarget {
  /** 不带方括号的主机名 */
  host: string
  port: number
  tls: boolean
  /** origin-form：以 / 开头、带 query 的 path */
  path: string
  /** 用于 Rewrite 匹配的完整 URL */
  fullUrl: string
  hostHeader: string
  /** true 表示这条请求来自被解密的 CONNECT，必须重新校验白名单 */
  fromConnect: boolean
}

interface MitmSocketMeta {
  host: string
  port: number
  tls: boolean
  fromConnect: boolean
}

interface MitmSocket extends net.Socket {
  __mitmTarget?: MitmSocketMeta
}

type HeaderMap = Record<string, string | string[]>

interface ShortCircuit {
  status: number
  headers: HeaderMap
  body: Buffer
}

interface SessionRecord {
  summary: MitmSessionSummary
  detail: MitmSessionDetail
  bodyBytes: number
}

interface CommitParams {
  startedAt: number
  method: string
  url: string
  status: number
  requestHeaders: HeaderMap
  requestBody: { base64?: string; truncated: boolean }
  responseHeaders: HeaderMap
  responseBody: { base64?: string; truncated: boolean }
  requestBytes: number
  responseBytes: number
  contentType?: string
  rewritten: boolean
}

let compiled: CompiledConfig = compileConfig(EMPTY_CONFIG)

let proxyServer: http.Server | null = null
/**
 * 专门接收「CONNECT 解密后 socket」的 HTTP 服务。它从不 listen，
 * 只把已经完成 TLS 握手的 TLSSocket 通过 emit('connection') 交给它解析。
 * 和监听服务分开是为了避免 server.close() 把两类连接混在一起管理。
 */
const mitmHttpServer = http.createServer(onRequest)

let listenPort = 0
let upstreamHost = '127.0.0.1'
let upstreamPort = 0

const activeSockets = new Set<net.Socket>()
const sessions: SessionRecord[] = []
let retainedBodyBytes = 0
const listeners = new Set<MitmSessionListener>()

const leafContexts = new Map<string, tls.SecureContext>()
const pendingLeafContexts = new Map<string, Promise<tls.SecureContext>>()

/** 所有 openssl / CA 文件操作串行化，避免并发签发时抢同一个 CA key / 缓存文件 */
let certLock: Promise<void> = Promise.resolve()

/* ------------------------------------------------------------------ */
/* 通用小工具                                                          */
/* ------------------------------------------------------------------ */

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeHostname(host: string): string {
  let next = String(host || '').trim().toLowerCase()
  if (next.startsWith('[') && next.endsWith(']')) next = next.slice(1, -1)
  if (next.endsWith('.')) next = next.slice(0, -1)
  return next
}

function formatHostHeader(host: string, port: number, isTls: boolean): string {
  const hostPart = net.isIP(host) === 6 ? `[${host}]` : host
  const isDefault = (isTls && port === 443) || (!isTls && port === 80)
  return isDefault ? hostPart : `${hostPart}:${port}`
}

/** 解析 CONNECT 的 authority，或 Host 头；IPv6 用 [::1]:443 形式 */
function parseHostPort(raw: string, fallbackPort: number): { host: string; port: number } {
  const value = String(raw || '').trim()
  if (!value) return { host: '', port: fallbackPort }
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    if (end > 0) {
      const host = normalizeHostname(value.slice(0, end + 1))
      const rest = value.slice(end + 1)
      const port = rest.startsWith(':') ? Number(rest.slice(1)) : fallbackPort
      return { host, port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallbackPort }
    }
  }
  const colon = value.lastIndexOf(':')
  // 只有恰好一个冒号才是 host:port；裸 IPv6 地址不拆
  if (colon > 0 && value.indexOf(':') === colon) {
    const host = normalizeHostname(value.slice(0, colon))
    const port = Number(value.slice(colon + 1))
    return { host, port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallbackPort }
  }
  return { host: normalizeHostname(value), port: fallbackPort }
}

/** glob → 正则：`*.example.com` 只匹配子域，不匹配根域，和 Surge 的直觉一致 */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

/**
 * 白名单匹配：支持 `*.example.com`、`example.com`、`-exclude.com` / `!exclude.com`。
 * 排除项优先级最高；列表里没有正向规则时一律不拦截（默认拒绝解密）。
 */
function matchHost(hostname: string, patterns: string[]): boolean {
  if (!compiled.config.enabled) return false
  const host = normalizeHostname(hostname)
  if (!host) return false
  let hasPositive = false
  let hitPositive = false
  for (const raw of patterns) {
    if (typeof raw !== 'string') continue
    let pattern = raw.trim()
    if (!pattern) continue
    let negate = false
    if (pattern.startsWith('-') || pattern.startsWith('!')) {
      negate = true
      pattern = pattern.slice(1).trim()
    }
    if (!pattern) continue
    // 允许用户误贴协议 / 路径 / 端口，这里做一次宽松清理
    pattern = pattern.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/\/.*$/, '')
    const fromHostPort = parseHostPort(pattern, 0)
    if (fromHostPort.port > 0) pattern = fromHostPort.host
    pattern = normalizeHostname(pattern)
    if (!pattern) continue

    if (pattern === '*') {
      if (negate) return false
      hasPositive = true
      hitPositive = true
      continue
    }
    if (globToRegExp(pattern).test(host)) {
      if (negate) return false
      hasPositive = true
      hitPositive = true
    }
  }
  return hasPositive && hitPositive
}

function headerSize(headers: HeaderMap): number {
  let total = 0
  for (const [name, value] of Object.entries(headers)) {
    const values = Array.isArray(value) ? value : [value]
    for (const item of values) total += Buffer.byteLength(name) + 2 + Buffer.byteLength(item) + 2
  }
  return total
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

function cloneHeaderMap(headers: http.IncomingHttpHeaders): HeaderMap {
  const out: HeaderMap = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) out[name.toLowerCase()] = value
  }
  return out
}

function stripHopByHop(headers: HeaderMap): void {
  for (const name of HOP_BY_HOP) delete headers[name]
}

/** WebSocket 升级必须保留 Connection / Upgrade，只清掉代理专用头 */
function stripProxyHeaders(headers: HeaderMap): void {
  delete headers['proxy-connection']
  delete headers['proxy-authorization']
}

function trackSocket(socket: net.Socket): void {
  activeSockets.add(socket)
  socket.once('close', () => activeSockets.delete(socket))
  // 没有 error 监听时，EventEmitter 的 'error' 会直接抛到主进程；统一兜底
  socket.on('error', () => {})
}

function bindSockets(a: net.Socket, b: net.Socket): void {
  a.pipe(b)
  b.pipe(a)
  const destroyBoth = () => {
    a.destroy()
    b.destroy()
  }
  a.on('error', destroyBoth)
  b.on('error', destroyBoth)
  a.on('close', () => b.destroy())
  b.on('close', () => a.destroy())
}

/* ------------------------------------------------------------------ */
/* 配置编译与 Rewrite                                                  */
/* ------------------------------------------------------------------ */

function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern)
  } catch {
    console.error(`[proxy/mitm] 忽略无效正则：${pattern}`)
    return null
  }
}

function compileList<T>(
  rules: T[] | undefined,
  getPattern: (rule: T) => string,
): CompiledRule<T>[] {
  const out: CompiledRule<T>[] = []
  for (const rule of Array.isArray(rules) ? rules : []) {
    const pattern = getPattern(rule)
    if (typeof pattern !== 'string' || !pattern) continue
    const re = compileRegex(pattern)
    if (re) out.push({ rule, re })
  }
  return out
}

function compileConfig(input: MitmConfig): CompiledConfig {
  const safe = input && typeof input === 'object' ? input : EMPTY_CONFIG
  const config: MitmConfig = {
    enabled: Boolean(safe.enabled),
    hostnames: Array.isArray(safe.hostnames) ? safe.hostnames.filter((item) => typeof item === 'string') : [],
    urlRewrites: Array.isArray(safe.urlRewrites) ? safe.urlRewrites : [],
    headerRewrites: Array.isArray(safe.headerRewrites) ? safe.headerRewrites : [],
    mapLocals: Array.isArray(safe.mapLocals) ? safe.mapLocals : [],
    maxBodyBytes:
      Number.isFinite(safe.maxBodyBytes) && safe.maxBodyBytes > 0
        ? Math.floor(safe.maxBodyBytes)
        : EMPTY_CONFIG.maxBodyBytes,
  }
  const urlRewrites = compileList(config.urlRewrites, (rule) => rule.pattern)
  const headerRewrites = compileList(config.headerRewrites, (rule) => rule.urlPattern)
  return {
    config,
    urlRewrites,
    requestHeaderRewrites: headerRewrites.filter(({ rule }) => rule.direction === 'request'),
    responseHeaderRewrites: headerRewrites.filter(({ rule }) => rule.direction === 'response'),
    mapLocals: compileList(config.mapLocals, (rule) => rule.urlPattern),
    maxBodyBytes: config.maxBodyBytes,
  }
}

/** 实时替换白名单 / Rewrite 规则；不需要重启监听端口 */
export function updateConfig(config: MitmConfig): void {
  compiled = compileConfig(config)
}

function applyHeaderRewrites(headers: HeaderMap, direction: 'request' | 'response', url: string): boolean {
  const rules = direction === 'request' ? compiled.requestHeaderRewrites : compiled.responseHeaderRewrites
  let changed = false
  for (const { rule, re } of rules) {
    if (!rule.enabled) continue
    if (!re.test(url)) continue
    const name = String(rule.name || '').toLowerCase()
    if (!name) continue
    switch (rule.op) {
      case 'remove':
        if (name in headers) {
          delete headers[name]
          changed = true
        }
        break
      case 'set':
        headers[name] = rule.value ?? ''
        changed = true
        break
      case 'add': {
        const next = rule.value ?? ''
        const prev = headers[name]
        headers[name] =
          prev === undefined ? next : Array.isArray(prev) ? [...prev, next] : [prev, next]
        changed = true
        break
      }
      default:
        break
    }
  }
  return changed
}

function evaluateUrlRewrite(fullUrl: string): ShortCircuit | null {
  for (const { rule, re } of compiled.urlRewrites) {
    if (!rule.enabled) continue
    if (!re.test(fullUrl)) continue
    switch (rule.action) {
      case 'redirect-302':
      case 'redirect-307': {
        const location = rule.target ? fullUrl.replace(re, rule.target) : fullUrl
        return {
          status: rule.action === 'redirect-302' ? 302 : 307,
          headers: { location, 'content-length': '0' },
          body: Buffer.alloc(0),
        }
      }
      case 'reject':
        return {
          status: 403,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          body: Buffer.from('Blocked by devNotes MITM', 'utf8'),
        }
      case 'reject-200':
        return { status: 200, headers: { 'content-length': '0' }, body: Buffer.alloc(0) }
      case 'reject-dict':
        return {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: Buffer.from('{}', 'utf8'),
        }
      default:
        return null
    }
  }
  return null
}

function findMapLocal(fullUrl: string): MitmMapLocal | null {
  for (const { rule, re } of compiled.mapLocals) {
    if (!rule.enabled) continue
    if (re.test(fullUrl)) return rule
  }
  return null
}

/* ------------------------------------------------------------------ */
/* 抓包会话与环形缓冲                                                  */
/* ------------------------------------------------------------------ */

class BodyCapture {
  private readonly chunks: Buffer[] = []
  private captured = 0
  total = 0
  truncated = false

  constructor(private readonly limit: number) {}

  push(chunk: Buffer | string): void {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    if (!buffer.length) return
    this.total += buffer.length
    if (this.captured >= this.limit) {
      this.truncated = true
      return
    }
    const remain = this.limit - this.captured
    if (buffer.length > remain) {
      this.chunks.push(buffer.subarray(0, remain))
      this.captured += remain
      this.truncated = true
    } else {
      this.chunks.push(buffer)
      this.captured += buffer.length
    }
  }

  drain(): { base64?: string; truncated: boolean } {
    const base64 = this.captured > 0 ? Buffer.concat(this.chunks).toString('base64') : undefined
    return { base64, truncated: this.truncated }
  }
}

/**
 * 接住 res.destroy()。
 *
 * 上游失败等路径里我们直接毁掉响应；如果响应头还没发，http 会接着抛一个
 * ERR_STREAM_PREMATURE_CLOSE —— 那是我们主动断的，不是异常，吞掉即可，
 * 否则 clientError 会把 socket 当成「坏客户端」去回 400。
 */
function suppressDestroyErrors(res: http.ServerResponse): void {
  res.on('error', () => {
    /* 主动 destroy 产生的 premature close，无需处理 */
  })
}

function emitSession(summary: MitmSessionSummary): void {
  for (const listener of listeners) {
    try {
      listener(summary)
    } catch {
      /* 单个订阅者抛错不能影响其他订阅者 */
    }
  }
}

function pushSession(record: SessionRecord): void {
  sessions.push(record)
  retainedBodyBytes += record.bodyBytes
  // 条数或 body 总量超限时，从最旧的整条会话开始丢，保证计数与内存同时受控
  while (sessions.length > MAX_SESSIONS || (retainedBodyBytes > MAX_RETAINED_BODY_BYTES && sessions.length > 1)) {
    const removed = sessions.shift()
    if (!removed) break
    retainedBodyBytes -= removed.bodyBytes
  }
  emitSession(record.summary)
}

function commitSession(params: CommitParams): void {
  const base64Bytes = (value?: string) => (value ? Math.floor((value.length * 3) / 4) : 0)
  const bodyBytes =
    base64Bytes(params.requestBody.base64) + base64Bytes(params.responseBody.base64)
  const detail: MitmSessionDetail = {
    id: randomBytes(8).toString('hex'),
    request: {
      method: params.method,
      url: params.url,
      headers: params.requestHeaders,
      bodyBase64: params.requestBody.base64,
      bodyTruncated: params.requestBody.truncated || undefined,
    },
    response: {
      status: params.status,
      headers: params.responseHeaders,
      bodyBase64: params.responseBody.base64,
      bodyTruncated: params.responseBody.truncated || undefined,
    },
  }
  const summary: MitmSessionSummary = {
    id: detail.id,
    t: params.startedAt,
    method: params.method,
    url: params.url,
    status: params.status,
    duration: Math.max(0, Date.now() - params.startedAt),
    requestBytes: params.requestBytes,
    responseBytes: params.responseBytes,
    contentType: params.contentType,
    rewritten: params.rewritten || undefined,
  }
  pushSession({ summary, detail, bodyBytes })
}

export function getSessions(): MitmSessionSummary[] {
  // 返回副本，避免调用方改动内部数组；界面按时间倒序展示，新抓的排最前
  return sessions.map((record) => record.summary).slice().reverse()
}

export function getSession(id: string): MitmSessionDetail | null {
  return sessions.find((record) => record.summary.id === id)?.detail ?? null
}

export function clearSessions(): void {
  sessions.length = 0
  retainedBodyBytes = 0
}

export function subscribe(cb: MitmSessionListener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/* ------------------------------------------------------------------ */
/* openssl 调用                                                        */
/* ------------------------------------------------------------------ */

interface ExecOutcome {
  code: number
  stdout: string
  stderr: string
  spawnError?: NodeJS.ErrnoException
}

/**
 * 所有外部命令都走 execFile + 参数数组，绝不拼 shell 字符串。
 * 期望「退出码非 0」也是正常结果的命令（security / certutil 查询）因此统一返回 outcome，
 * 只有进程根本起不来时才在 spawnError 上体现。
 */
function runExec(bin: string, args: string[], timeout = 15_000): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const typed = error as (NodeJS.ErrnoException & { code?: string | number }) | null
        const rawCode = typed?.code
        const code = typeof rawCode === 'number' ? rawCode : error ? 1 : 0
        resolve({
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          spawnError: rawCode === 'ENOENT' ? (typed ?? undefined) : undefined,
        })
      },
    )
  })
}

function shortExecError(outcome: ExecOutcome): string {
  const text = (outcome.stderr || outcome.stdout || '').trim()
  if (!text) return `退出码 ${outcome.code}`
  return text.slice(0, 400)
}

let opensslPromise: Promise<string> | null = null

function opensslCandidates(): string[] {
  if (process.platform === 'darwin') {
    return ['/usr/bin/openssl', '/usr/local/bin/openssl', '/opt/homebrew/bin/openssl', 'openssl']
  }
  if (process.platform === 'win32') {
    return [
      'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
      'C:\\Program Files\\OpenSSL-Win32\\bin\\openssl.exe',
      'openssl.exe',
      'openssl',
    ]
  }
  return ['/usr/bin/openssl', '/usr/local/bin/openssl', 'openssl']
}

async function findOpenssl(): Promise<string> {
  for (const candidate of opensslCandidates()) {
    if (path.isAbsolute(candidate) && !existsSync(candidate)) continue
    const outcome = await runExec(candidate, ['version'], 5000)
    if (outcome.code === 0) return candidate
  }
  throw new Error(
    '未找到 openssl，无法生成或签发 MITM 证书。macOS 通常自带 /usr/bin/openssl；' +
      'Windows 可安装 Git for Windows 后重试。',
  )
}

function resolveOpenssl(): Promise<string> {
  if (!opensslPromise) {
    opensslPromise = findOpenssl().catch((error: unknown) => {
      opensslPromise = null // 允许用户安装后不重启应用直接重试
      throw error
    })
  }
  return opensslPromise
}

function withCertLock<T>(task: () => Promise<T>): Promise<T> {
  const next = certLock.then(() => task(), () => task())
  certLock = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

/* ------------------------------------------------------------------ */
/* 本地 CA 管理                                                        */
/* ------------------------------------------------------------------ */

function mitmDir(): string {
  return path.join(app.getPath('userData'), MITM_DIR_NAME)
}

function certsDir(): string {
  return path.join(mitmDir(), 'certs')
}

function caKeyPath(): string {
  return path.join(mitmDir(), 'ca.key')
}

function caPemPath(): string {
  return path.join(mitmDir(), 'ca.pem')
}

function ensureMitmDir(): string {
  const dir = mitmDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  mkdirSync(certsDir(), { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try {
      chmodSync(dir, 0o700)
      chmodSync(certsDir(), 0o700)
    } catch {
      /* 部分只读挂载点会失败，不影响证书使用 */
    }
  }
  return dir
}

function chmodPrivate(file: string): void {
  if (process.platform === 'win32') return
  try {
    chmodSync(file, 0o600)
  } catch {
    /* 权限设置失败时继续；证书本身仍可用 */
  }
}

function loadCaPem(): string | null {
  try {
    return readFileSync(caPemPath(), 'utf8')
  } catch {
    return null
  }
}

interface CaIdentity {
  pem: string
  /** SHA-256，用于 macOS 精确比对 */
  sha256: string
  /** SHA-1，用于 certutil 查找 */
  sha1: string
}

function loadCaIdentity(): CaIdentity | null {
  const pem = loadCaPem()
  if (!pem) return null
  try {
    const cert = new X509Certificate(pem)
    return { pem, sha256: cert.fingerprint256.toUpperCase(), sha1: cert.fingerprint.toUpperCase() }
  } catch {
    return null
  }
}

function caFilesUsable(): boolean {
  try {
    const pem = readFileSync(caPemPath(), 'utf8')
    const keyPem = readFileSync(caKeyPath(), 'utf8')
    const cert = new X509Certificate(pem)
    const key = createPrivateKey(keyPem)
    return Boolean(cert.ca) && cert.checkPrivateKey(key) && new Date(cert.validTo).getTime() > Date.now()
  } catch {
    return false
  }
}

/* ---------------- 信任状态持久化（electron-store 兜底） ---------------- */

let trustStore: Store | null | undefined

function trustStateStore(): Store | null {
  if (trustStore !== undefined) return trustStore
  try {
    // 独立文件，避免与主配置的 electron-store 实例互相覆盖
    trustStore = new Store({ name: 'proxy-mitm-trust' })
  } catch {
    // app 尚未 ready 等情况：不缓存失败，下次调用再试
    return null
  }
  return trustStore
}

function rememberTrust(fingerprint: string, trusted: boolean): void {
  const store = trustStateStore()
  if (!store) return
  try {
    store.set(TRUST_KEY, { fingerprint, trusted })
  } catch {
    /* 持久化失败不影响本次会话内的判断 */
  }
}

function readStoredTrust(): { fingerprint: string; trusted: boolean } | null {
  const store = trustStateStore()
  if (!store) return null
  try {
    const raw = store.get(TRUST_KEY) as { fingerprint?: unknown; trusted?: unknown } | undefined
    if (raw && typeof raw.fingerprint === 'string' && typeof raw.trusted === 'boolean') {
      return { fingerprint: raw.fingerprint, trusted: raw.trusted }
    }
  } catch {
    /* 忽略损坏数据 */
  }
  return null
}

/* ---------------- 各平台信任检测 ---------------- */

function loginKeychainPath(): string {
  const modern = path.join(os.homedir(), 'Library', 'Keychains', 'login.keychain-db')
  if (existsSync(modern)) return modern
  const legacy = path.join(os.homedir(), 'Library', 'Keychains', 'login.keychain')
  return legacy
}

function macKeychains(): string[] {
  return [loginKeychainPath(), '/Library/Keychains/System.keychain']
}

/**
 * macOS 没有可靠的「查询信任设置」命令，业界通用做法是查证书是否在钥匙串里，
 * 并且用 SHA-256 指纹精确比对 —— 只看 CN 会把历史遗留的旧根证书误判为已信任。
 * 返回 null 表示无法检测（命令不存在），交给 electron-store 里的布尔值兜底。
 */
async function detectMacTrust(sha256: string): Promise<boolean | null> {
  if (!existsSync(SECURITY_BIN)) return null
  const wanted = sha256.replace(/:/g, '').toUpperCase()
  let checked = false
  for (const keychain of macKeychains()) {
    if (!existsSync(keychain)) continue
    const outcome = await runExec(
      SECURITY_BIN,
      ['find-certificate', '-a', '-Z', '-c', CA_COMMON_NAME, keychain],
      8000,
    )
    if (outcome.spawnError) return null
    checked = true
    const matches = outcome.stdout.match(/SHA-256 hash:\s*([0-9A-Fa-f]+)/g) ?? []
    for (const line of matches) {
      const hash = line.replace(/SHA-256 hash:\s*/i, '').trim().toUpperCase()
      if (hash === wanted) return true
    }
  }
  return checked ? false : null
}

async function detectWindowsTrust(sha1: string): Promise<boolean | null> {
  const thumbprint = sha1.replace(/:/g, '').toUpperCase()
  // 机器级和用户级都查一遍：addstore 默认写机器级，但企业环境也可能只信任用户级
  for (const args of [
    ['-store', 'Root', thumbprint],
    ['-user', '-store', 'Root', thumbprint],
  ]) {
    const outcome = await runExec('certutil.exe', args, 15_000)
    if (outcome.spawnError) return null
    if (outcome.code === 0) return true
  }
  return false
}

async function detectTrust(identity: CaIdentity): Promise<boolean | null> {
  if (process.platform === 'darwin') return detectMacTrust(identity.sha256)
  if (process.platform === 'win32') return detectWindowsTrust(identity.sha1)
  return null
}

/* ---------------- 对外 CA 操作 ---------------- */

export async function getCaStatus(): Promise<MitmCaStatus> {
  const identity = loadCaIdentity()
  if (!identity || !caFilesUsable()) {
    return { caPath: '', caTrusted: false, certFingerprint: '' }
  }
  const detected = await detectTrust(identity)
  let trusted: boolean
  if (detected === null) {
    const stored = readStoredTrust()
    trusted = Boolean(stored && stored.trusted && stored.fingerprint === identity.sha256)
  } else {
    trusted = detected
    // 把检测结果回写，方便下次检测命令不可用时仍有合理默认值
    rememberTrust(identity.sha256, trusted)
  }
  return { caPath: caPemPath(), caTrusted: trusted, certFingerprint: identity.sha256 }
}

const CA_CONFIG = `[req]
prompt = no
distinguished_name = dn
x509_extensions = v3_ca

[dn]
C = CN
O = devNotes
CN = ${CA_COMMON_NAME}

[v3_ca]
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
basicConstraints = critical,CA:true
keyUsage = critical,digitalSignature,keyCertSign,cRLSign
`

async function generateCaInternal(): Promise<MitmCaStatus> {
  const dir = ensureMitmDir()
  // 已存在且可用就直接复用，绝不静默覆盖：用户可能已经信任了它
  if (caFilesUsable()) return getCaStatus()

  rmSync(caKeyPath(), { force: true })
  rmSync(caPemPath(), { force: true })
  // 换 CA 后旧叶证书全部失效，直接清空缓存
  rmSync(certsDir(), { recursive: true, force: true })
  mkdirSync(certsDir(), { recursive: true, mode: 0o700 })
  leafContexts.clear()
  pendingLeafContexts.clear()

  const openssl = await resolveOpenssl()
  const configPath = path.join(dir, 'ca.cnf')
  writeFileSync(configPath, CA_CONFIG, { mode: 0o600 })

  try {
    const keyOutcome = await runExec(openssl, ['genrsa', '-out', caKeyPath(), '2048'], 60_000)
    if (keyOutcome.code !== 0) {
      throw new Error(`生成根证书私钥失败：${shortExecError(keyOutcome)}`)
    }
    chmodPrivate(caKeyPath())

    const certOutcome = await runExec(
      openssl,
      ['req', '-x509', '-new', '-key', caKeyPath(), '-sha256', '-days', String(CA_DAYS), '-config', configPath, '-out', caPemPath()],
      60_000,
    )
    if (certOutcome.code !== 0) {
      rmSync(caKeyPath(), { force: true })
      rmSync(caPemPath(), { force: true })
      throw new Error(`生成根证书失败：${shortExecError(certOutcome)}`)
    }
  } finally {
    rmSync(configPath, { force: true })
  }

  if (!caFilesUsable()) throw new Error('根证书生成后校验失败，请重试或检查 openssl 版本')

  const identity = loadCaIdentity()
  if (identity) rememberTrust(identity.sha256, false)
  return getCaStatus()
}

/** 生成（或复用）本地 2048-bit RSA 根证书；重复调用是幂等的 */
export async function generateCa(): Promise<MitmCaStatus> {
  return withCertLock(generateCaInternal)
}

/** 把根证书加入系统/用户信任存储；失败时抛出带中文说明的 Error */
export async function trustCa(): Promise<MitmTrustResult> {
  const status = await getCaStatus()
  if (!status.caPath) throw new Error('尚未生成 MITM 根证书，请先生成后再信任')

  if (process.platform === 'darwin') {
    const keychain = loginKeychainPath()
    // 先按约定使用 -d（管理员域）执行；部分非管理员环境会直接失败，
    // 此时退回用户级信任设置，效果等价且不需要提权。
    let outcome = await runExec(
      SECURITY_BIN,
      ['add-trusted-cert', '-d', '-r', 'trustRoot', '-k', keychain, caPemPath()],
      120_000,
    )
    if (outcome.code !== 0) {
      outcome = await runExec(
        SECURITY_BIN,
        ['add-trusted-cert', '-r', 'trustRoot', '-k', keychain, caPemPath()],
        120_000,
      )
    }
    if (outcome.code !== 0) {
      throw new Error(`信任根证书失败：${shortExecError(outcome)}（可能需要输入系统密码）`)
    }
  } else if (process.platform === 'win32') {
    const outcome = await runExec('certutil.exe', ['-addstore', '-f', 'Root', caPemPath()], 120_000)
    if (outcome.code !== 0) {
      throw new Error(`信任根证书失败：${shortExecError(outcome)}（请以管理员身份运行）`)
    }
  } else {
    throw new Error('当前系统暂不支持一键信任，请手动把 proxy-mitm/ca.pem 导入系统信任存储')
  }

  // 命令成功即认为写入成功；检测可能因钥匙串缓存短暂滞后，因此同时写兜底标记
  rememberTrust(status.certFingerprint, true)
  return { caTrusted: true }
}

/** 从信任存储移除并删除本地私钥 / 叶证书缓存 */
export async function removeCa(): Promise<MitmTrustResult> {
  const identity = loadCaIdentity()

  if (process.platform === 'darwin' && existsSync(SECURITY_BIN)) {
    for (const keychain of macKeychains()) {
      if (!existsSync(keychain)) continue
      // System.keychain 通常需要 root；删不掉不算致命错误，仍要继续清理本地文件
      await runExec(SECURITY_BIN, ['delete-certificate', '-c', CA_COMMON_NAME, keychain], 30_000)
    }
  } else if (process.platform === 'win32') {
    await runExec('certutil.exe', ['-delstore', 'Root', CA_COMMON_NAME], 30_000)
    await runExec('certutil.exe', ['-user', '-delstore', 'Root', CA_COMMON_NAME], 30_000)
  }

  rmSync(caKeyPath(), { force: true })
  rmSync(caPemPath(), { force: true })
  rmSync(certsDir(), { recursive: true, force: true })
  leafContexts.clear()
  pendingLeafContexts.clear()
  if (identity) rememberTrust(identity.sha256, false)

  // 以清理后的实际检测结果为准：System.keychain 删不掉时仍会返回 true
  const stillTrusted = identity ? (await detectTrust(identity)) === true : false
  return { caTrusted: stillTrusted }
}

/** 导出根证书到下载目录，没有证书时返回 null */
export async function exportCa(): Promise<MitmExportResult> {
  if (!existsSync(caPemPath())) return { path: null }
  let targetDir: string
  try {
    targetDir = app.getPath('downloads')
  } catch {
    targetDir = app.getPath('userData')
  }
  try {
    mkdirSync(targetDir, { recursive: true })
    const target = path.join(targetDir, 'devNotes-MITM-CA.pem')
    copyFileSync(caPemPath(), target)
    return { path: target }
  } catch (error) {
    throw new Error(`导出根证书失败：${errorMessage(error)}`)
  }
}

/* ------------------------------------------------------------------ */
/* 动态叶证书                                                          */
/* ------------------------------------------------------------------ */

function leafExtensions(host: string): string {
  const sanType = net.isIP(host) ? 'IP' : 'DNS'
  return [
    'basicConstraints = critical,CA:FALSE',
    'keyUsage = critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage = serverAuth',
    `subjectAltName = ${sanType}:${host}`,
    'authorityKeyIdentifier = keyid,issuer',
    '',
  ].join('\n')
}

async function buildLeafContext(host: string): Promise<tls.SecureContext> {
  if (!caFilesUsable()) {
    throw new Error('MITM 根证书不可用，请先在代理设置的「抓包与改写」中生成并信任根证书')
  }
  const caPem = readFileSync(caPemPath(), 'utf8')
  const caCert = new X509Certificate(caPem)
  const caTag = caCert.fingerprint256.replace(/:/g, '').slice(0, 16).toLowerCase()
  const hostHash = createHash('sha256').update(host).digest('hex').slice(0, 32)
  ensureMitmDir()
  const certPath = path.join(certsDir(), `${caTag}-${hostHash}.crt`)
  const keyPath = path.join(certsDir(), `${caTag}-${hostHash}.key`)

  // 磁盘缓存：只有「由当前 CA 签发 + 私钥匹配 + 未临近过期」才复用
  if (existsSync(certPath) && existsSync(keyPath)) {
    try {
      const cachedCert = readFileSync(certPath, 'utf8')
      const cachedKey = readFileSync(keyPath, 'utf8')
      const cert = new X509Certificate(cachedCert)
      const key = createPrivateKey(cachedKey)
      const validEnough = new Date(cert.validTo).getTime() - Date.now() > 24 * 60 * 60 * 1000
      if (cert.checkIssued(caCert) && cert.checkPrivateKey(key) && validEnough) {
        return tls.createSecureContext({ cert: cachedCert, key: cachedKey })
      }
    } catch {
      /* 缓存损坏，走重新签发 */
    }
  }

  const openssl = await resolveOpenssl()
  const tmpBase = path.join(certsDir(), `${caTag}-${hostHash}.${randomBytes(4).toString('hex')}`)
  const csrPath = `${tmpBase}.csr`
  const extPath = `${tmpBase}.ext`

  try {
    const keyOutcome = await runExec(openssl, ['genrsa', '-out', keyPath, '2048'], 60_000)
    if (keyOutcome.code !== 0) throw new Error(`生成站点私钥失败：${shortExecError(keyOutcome)}`)
    chmodPrivate(keyPath)

    // CN 最长 64 字符（X.509 限制），现代客户端实际只看 SAN，所以超长时截断 CN 即可
    const commonName = host.length > 64 ? host.slice(0, 64) : host
    const csrOutcome = await runExec(
      openssl,
      ['req', '-new', '-key', keyPath, '-subj', `/CN=${commonName}`, '-out', csrPath],
      60_000,
    )
    if (csrOutcome.code !== 0) throw new Error(`生成证书请求失败：${shortExecError(csrOutcome)}`)

    writeFileSync(extPath, leafExtensions(host), { mode: 0o600 })
    // 用随机 serial 而不是 -CAcreateserial，避免并发签发时争抢 ca.srl
    const serial = `0x${randomBytes(16).toString('hex')}`
    const signOutcome = await runExec(
      openssl,
      [
        'x509',
        '-req',
        '-in',
        csrPath,
        '-CA',
        caPemPath(),
        '-CAkey',
        caKeyPath(),
        '-set_serial',
        serial,
        '-days',
        String(LEAF_DAYS),
        '-sha256',
        '-extfile',
        extPath,
        '-out',
        certPath,
      ],
      60_000,
    )
    if (signOutcome.code !== 0) throw new Error(`签发站点证书失败：${shortExecError(signOutcome)}`)

    return tls.createSecureContext({
      cert: readFileSync(certPath, 'utf8'),
      key: readFileSync(keyPath, 'utf8'),
    })
  } finally {
    rmSync(csrPath, { force: true })
    rmSync(extPath, { force: true })
  }
}

function getLeafContext(hostname: string): Promise<tls.SecureContext> {
  const host = normalizeHostname(hostname)
  const cached = leafContexts.get(host)
  if (cached) return Promise.resolve(cached)
  const pending = pendingLeafContexts.get(host)
  if (pending) return pending
  const task = withCertLock(() => buildLeafContext(host))
  pendingLeafContexts.set(host, task)
  return task
    .then((context) => {
      leafContexts.set(host, context)
      return context
    })
    .finally(() => {
      pendingLeafContexts.delete(host)
    })
}

/* ------------------------------------------------------------------ */
/* 上游连接（sing-box mixed 入站）                                     */
/* ------------------------------------------------------------------ */

function isSelfTarget(host: string, port: number): boolean {
  // 避免 upstreamPort 与目标端口相同且目标是本机时形成 CONNECT 死循环
  if (port !== upstreamPort) return false
  const normalized = normalizeHostname(host)
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

function connectDirect(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`连接 ${formatHostHeader(host, port, false)} 超时`))
    }, CONNECT_TIMEOUT_MS)
    timer.unref()
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.setNoDelay(true)
      resolve(socket)
    })
    socket.once('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`连接 ${formatHostHeader(host, port, false)} 失败：${errorMessage(error)}`))
    })
  })
}

/**
 * 向 127.0.0.1:<mixedPort> 发一条 HTTP CONNECT，拿回一条已经连到目标的原始 socket。
 * 非白名单流量和所有上游转发都走这里，sing-box 的分流/节点选择因此保持不变。
 */
function connectViaUpstream(targetHost: string, targetPort: number): Promise<net.Socket> {
  if (!upstreamPort || isSelfTarget(targetHost, targetPort)) {
    return connectDirect(targetHost, targetPort)
  }
  const authority = formatHostHeader(targetHost, targetPort, false)
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: upstreamHost, port: upstreamPort })
    let settled = false
    let buffer = Buffer.alloc(0)

    const cleanup = () => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onError)
      socket.off('close', onClose)
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      socket.destroy()
      reject(error)
    }
    const timer = setTimeout(() => fail(new Error(`连接上游代理 ${upstreamHost}:${upstreamPort} 超时`)), CONNECT_TIMEOUT_MS)
    timer.unref()
    const onError = (error: Error) => fail(new Error(`连接上游代理失败：${errorMessage(error)}`))
    const onClose = () => fail(new Error('上游代理在建立隧道前关闭了连接'))
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > MAX_UPSTREAM_HEADER_BYTES) {
        fail(new Error('上游代理响应头过大'))
        return
      }
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const headerText = buffer.subarray(0, headerEnd).toString('latin1')
      const statusMatch = headerText.match(/^HTTP\/\d\.\d\s+(\d{3})/)
      const status = statusMatch ? Number(statusMatch[1]) : 0
      if (status !== 200) {
        fail(new Error(`上游代理拒绝建立隧道（HTTP ${status || '未知'}）`))
        return
      }
      if (settled) return
      settled = true
      cleanup()
      socket.pause()
      const rest = buffer.subarray(headerEnd + 4)
      // CONNECT 响应头和数据可能在同一包里到达，剩余字节必须塞回流，否则会丢首包
      if (rest.length) socket.unshift(rest)
      resolve(socket)
    }

    socket.on('data', onData)
    socket.on('error', onError)
    socket.on('close', onClose)
    socket.write(
      `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Connection: keep-alive\r\n\r\n`,
    )
  })
}

async function openUpstream(host: string, port: number, useTls: boolean): Promise<net.Socket> {
  const raw = await connectViaUpstream(host, port)
  if (!useTls) return raw
  return new Promise<net.Socket>((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket: raw,
      servername: net.isIP(host) ? undefined : host,
      ALPNProtocols: ['http/1.1'],
      // 默认校验上游证书；MITM 只负责本地解密，不能顺手把上游校验也关掉
      rejectUnauthorized: true,
    })
    const onError = (error: Error) => {
      raw.destroy()
      reject(new Error(`与目标建立 TLS 失败：${errorMessage(error)}`))
    }
    tlsSocket.once('error', onError)
    tlsSocket.once('secureConnect', () => {
      tlsSocket.off('error', onError)
      // 留一个空监听，避免后续 error 事件没有监听者而让主进程崩溃
      tlsSocket.on('error', () => {})
      resolve(tlsSocket)
    })
  })
}

/* ------------------------------------------------------------------ */
/* 目标解析                                                            */
/* ------------------------------------------------------------------ */

function resolveTarget(req: http.IncomingMessage): RequestTarget {
  const rawUrl = req.url || '/'

  // 作为普通 HTTP 代理收到 absolute-form 请求（浏览器访问 http:// 时就是这种）
  if (/^https?:\/\//i.test(rawUrl)) {
    const url = new URL(rawUrl)
    const isTls = url.protocol === 'https:'
    const host = normalizeHostname(url.hostname)
    const port = Number(url.port) || (isTls ? 443 : 80)
    const hostHeader = formatHostHeader(host, port, isTls)
    return {
      host,
      port,
      tls: isTls,
      path: `${url.pathname || '/'}${url.search}`,
      fullUrl: rawUrl,
      hostHeader,
      fromConnect: false,
    }
  }

  // CONNECT 解密后的 origin-form 请求：目标在 socket 上预先标好
  const meta = (req.socket as MitmSocket).__mitmTarget
  if (meta) {
    const pathPart = rawUrl.startsWith('/') ? rawUrl : rawUrl === '*' ? '*' : `/${rawUrl}`
    const hostHeader = formatHostHeader(meta.host, meta.port, meta.tls)
    return {
      host: meta.host,
      port: meta.port,
      tls: meta.tls,
      path: pathPart,
      fullUrl: `${meta.tls ? 'https' : 'http'}://${hostHeader}${pathPart === '*' ? '/' : pathPart}`,
      hostHeader,
      fromConnect: meta.fromConnect,
    }
  }

  // 兜底：直接用 Host 头（例如用户手动 curl -x 打到了端口上）
  const fromHost = parseHostPort(req.headers.host || '', 80)
  if (!fromHost.host) throw new Error('无法识别请求目标，请通过系统代理访问')
  const pathPart = rawUrl.startsWith('/') ? rawUrl : rawUrl === '*' ? '*' : `/${rawUrl}`
  const hostHeader = formatHostHeader(fromHost.host, fromHost.port, false)
  return {
    host: fromHost.host,
    port: fromHost.port,
    tls: false,
    path: pathPart,
    fullUrl: `http://${hostHeader}${pathPart === '*' ? '/' : pathPart}`,
    hostHeader,
    fromConnect: false,
  }
}

/**
 * 是否允许抓包 / 改写。
 * - HTTPS（含 CONNECT 解密）必须命中白名单，否则连抓包都不做；
 * - 明文 HTTP 本身没有「解密」动作，开启 MITM 后允许抓包/改写（这也是 Surge 的行为）。
 */
function shouldInspect(target: RequestTarget): boolean {
  if (!compiled.config.enabled) return false
  if (target.tls || target.fromConnect) return matchHost(target.host, compiled.config.hostnames)
  return true
}

/* ------------------------------------------------------------------ */
/* HTTP 请求处理                                                       */
/* ------------------------------------------------------------------ */

function sendErrorResponse(res: http.ServerResponse, status: number, message: string): void {
  const body = Buffer.from(message, 'utf8')
  if (res.headersSent || res.writableEnded) {
    suppressDestroyErrors(res)
    res.destroy()
    return
  }
  try {
    res.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(body.length),
      connection: 'close',
    })
    res.end(body)
  } catch {
    suppressDestroyErrors(res)
    res.destroy()
  }
}

function writeShortCircuitResponse(req: http.IncomingMessage, res: http.ServerResponse, shortCircuit: ShortCircuit): void {
  const headers: HeaderMap = { ...shortCircuit.headers, connection: 'close' }
  headers['content-length'] = String(shortCircuit.body.length)
  try {
    res.writeHead(shortCircuit.status, headers)
    res.end(req.method === 'HEAD' ? undefined : shortCircuit.body)
  } catch {
    res.destroy()
  }
}

function guessContentType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.json':
      return 'application/json; charset=utf-8'
    case '.html':
    case '.htm':
      return 'text/html; charset=utf-8'
    case '.js':
    case '.mjs':
      return 'application/javascript; charset=utf-8'
    case '.css':
      return 'text/css; charset=utf-8'
    case '.svg':
      return 'image/svg+xml'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.txt':
    case '.md':
    case '.xml':
      return 'text/plain; charset=utf-8'
    default:
      return 'application/octet-stream'
  }
}

function mockContentType(mock: string, explicit?: string): string {
  if (explicit) return explicit
  const trimmed = mock.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'application/json; charset=utf-8'
  return 'text/plain; charset=utf-8'
}

async function serveMapLocal(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  rule: MitmMapLocal,
  target: RequestTarget,
  startedAt: number,
  requestHeaders: HeaderMap,
  requestCapture: BodyCapture,
  rewritten: boolean,
): Promise<void> {
  const responseCapture = new BodyCapture(compiled.maxBodyBytes)
  let status = Number.isInteger(rule.mockStatus) && (rule.mockStatus as number) > 0 ? (rule.mockStatus as number) : 200
  let contentType = 'text/plain; charset=utf-8'
  let body: Buffer | null = null
  let filePath: string | null = null

  try {
    if (rule.localPath) {
      filePath = path.resolve(rule.localPath)
      const stat = await fsp.stat(filePath)
      if (!stat.isFile()) throw new Error('路径不是文件')
      contentType = guessContentType(filePath)
    } else {
      body = Buffer.from(rule.mockBody ?? '', 'utf8')
      contentType = mockContentType(rule.mockBody ?? '', rule.mockContentType)
      responseCapture.push(body)
    }
  } catch (error) {
    const message = `Map Local 无法读取本地文件：${errorMessage(error)}`
    const errorBody = Buffer.from(message, 'utf8')
    responseCapture.push(errorBody)
    sendErrorResponse(res, 502, message)
    commitSession({
      startedAt,
      method: req.method || 'GET',
      url: target.fullUrl,
      status: 502,
      requestHeaders,
      requestBody: requestCapture.drain(),
      responseHeaders: { 'content-type': 'text/plain; charset=utf-8' },
      responseBody: { base64: errorBody.toString('base64'), truncated: false },
      requestBytes: requestCapture.total + headerSize(requestHeaders),
      responseBytes: errorBody.length,
      contentType: 'text/plain; charset=utf-8',
      rewritten: true,
    })
    return
  }

  const responseHeaders: HeaderMap = { 'content-type': contentType }
  if (rule.mockContentType && body) responseHeaders['content-type'] = rule.mockContentType
  if (applyHeaderRewrites(responseHeaders, 'response', target.fullUrl)) {
    /* 命中响应头改写，rewritten 已由调用方置位 */
  }
  responseHeaders.connection = 'close'

  if (body) {
    responseHeaders['content-length'] = String(body.length)
  } else if (filePath) {
    try {
      const stat = await fsp.stat(filePath)
      responseHeaders['content-length'] = String(stat.size)
    } catch {
      /* stat 已成功过，这里失败也不影响流式读取 */
    }
  }

  try {
    res.writeHead(status, responseHeaders)
  } catch (error) {
    sendErrorResponse(res, 502, `Map Local 响应头无效：${errorMessage(error)}`)
    return
  }

  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    commitSession({
      startedAt,
      method: req.method || 'GET',
      url: target.fullUrl,
      status,
      requestHeaders,
      requestBody: requestCapture.drain(),
      responseHeaders,
      responseBody: responseCapture.drain(),
      requestBytes: requestCapture.total + headerSize(requestHeaders),
      responseBytes: responseCapture.total + headerSize(responseHeaders),
      contentType,
      rewritten: true,
    })
  }

  if (body) {
    res.end(req.method === 'HEAD' ? undefined : body)
    finish()
    return
  }

  const stream = createReadStream(filePath as string)
  stream.on('data', (chunk: Buffer) => responseCapture.push(chunk))
  stream.on('error', (error) => {
    console.error('[proxy/mitm] Map Local 读取失败：', error)
    suppressDestroyErrors(res)
    res.destroy()
    finish()
  })
  stream.on('end', finish)
  stream.pipe(res)
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const startedAt = Date.now()
  let target: RequestTarget
  try {
    target = resolveTarget(req)
  } catch (error) {
    sendErrorResponse(res, 400, errorMessage(error))
    return
  }

  const inspect = shouldInspect(target)
  const requestHeaders = cloneHeaderMap(req.headers)
  stripHopByHop(requestHeaders)
  requestHeaders.connection = 'close'
  if (!requestHeaders.host) requestHeaders.host = target.hostHeader
  let rewritten = false
  if (inspect && applyHeaderRewrites(requestHeaders, 'request', target.fullUrl)) rewritten = true

  // 短路 / Map Local 分支用 0 上限：只排空请求体不让客户端卡住，不占用内存
  const requestCapture = new BodyCapture(inspect ? compiled.maxBodyBytes : 0)
  let captureHooked = false
  const hookRequestCapture = () => {
    if (captureHooked) return
    captureHooked = true
    req.on('data', (chunk: Buffer) => requestCapture.push(chunk))
  }
  req.on('error', () => {
    /* 客户端断开由下方 res close / upstream error 收尾 */
  })

  if (inspect) {
    const shortCircuit = evaluateUrlRewrite(target.fullUrl)
    if (shortCircuit) {
      hookRequestCapture()
      req.resume()
      const responseCapture = new BodyCapture(compiled.maxBodyBytes)
      responseCapture.push(shortCircuit.body)
      let committed = false
      const commit = () => {
        if (committed) return
        committed = true
        commitSession({
          startedAt,
          method: req.method || 'GET',
          url: target.fullUrl,
          status: shortCircuit.status,
          requestHeaders,
          requestBody: requestCapture.drain(),
          responseHeaders: { ...shortCircuit.headers, connection: 'close' },
          responseBody: responseCapture.drain(),
          requestBytes: requestCapture.total + headerSize(requestHeaders),
          responseBytes: responseCapture.total + headerSize(shortCircuit.headers),
          contentType: firstHeader(shortCircuit.headers['content-type']),
          rewritten: true,
        })
      }
      // 必须在写入响应之前挂上，否则极短的响应可能在 end() 里就触发 finish
      res.once('finish', commit)
      res.once('close', commit)
      writeShortCircuitResponse(req, res, shortCircuit)
      return
    }

    const mapped = findMapLocal(target.fullUrl)
    if (mapped) {
      hookRequestCapture()
      req.resume()
      await serveMapLocal(req, res, mapped, target, startedAt, requestHeaders, requestCapture, true)
      return
    }
  }

  let upstreamSocket: net.Socket
  try {
    upstreamSocket = await openUpstream(target.host, target.port, target.tls)
  } catch (error) {
    req.resume()
    const message = `无法连接目标服务器：${errorMessage(error)}`
    const body = Buffer.from(message, 'utf8')
    let committed = false
    const commit = () => {
      if (committed) return
      committed = true
      commitSession({
        startedAt,
        method: req.method || 'GET',
        url: target.fullUrl,
        status: 502,
        requestHeaders,
        requestBody: requestCapture.drain(),
        responseHeaders: { 'content-type': 'text/plain; charset=utf-8' },
        responseBody: { base64: body.toString('base64'), truncated: false },
        requestBytes: requestCapture.total + headerSize(requestHeaders),
        responseBytes: body.length,
        contentType: 'text/plain; charset=utf-8',
        rewritten,
      })
    }
    res.once('finish', commit)
    res.once('close', commit)
    sendErrorResponse(res, 502, message)
    return
  }

  trackSocket(upstreamSocket)
  hookRequestCapture()

  const upstreamReq = http.request({
    method: req.method,
    path: target.path,
    headers: requestHeaders,
    host: target.host,
    port: target.port,
    agent: false,
    // 已经建好的隧道 socket 直接交给 http 客户端，不再重复建连
    createConnection: () => upstreamSocket,
  })

  const responseCapture = new BodyCapture(inspect ? compiled.maxBodyBytes : 0)
  let responseHeadersForLog: HeaderMap = {}
  let status = 502
  let committed = false
  const commit = (finalStatus: number) => {
    if (committed) return
    committed = true
    commitSession({
      startedAt,
      method: req.method || 'GET',
      url: target.fullUrl,
      status: finalStatus,
      requestHeaders,
      requestBody: requestCapture.drain(),
      responseHeaders: responseHeadersForLog,
      responseBody: responseCapture.drain(),
      requestBytes: requestCapture.total + headerSize(requestHeaders),
      responseBytes: responseCapture.total + headerSize(responseHeadersForLog),
      contentType: firstHeader(responseHeadersForLog['content-type']),
      rewritten,
    })
  }

  upstreamReq.on('response', (upstreamRes) => {
    status = upstreamRes.statusCode ?? 502
    const responseHeaders = cloneHeaderMap(upstreamRes.headers)
    stripHopByHop(responseHeaders)
    responseHeaders.connection = 'close'
    if (inspect && applyHeaderRewrites(responseHeaders, 'response', target.fullUrl)) rewritten = true
    responseHeadersForLog = responseHeaders

    upstreamRes.on('data', (chunk: Buffer) => responseCapture.push(chunk))
    upstreamRes.on('end', () => commit(status))
    upstreamRes.on('error', () => {
      suppressDestroyErrors(res)
      res.destroy()
      commit(status)
    })
    try {
      res.writeHead(status, responseHeaders)
    } catch (error) {
      console.error('[proxy/mitm] 响应头写入失败：', error)
      upstreamRes.destroy()
      suppressDestroyErrors(res)
      res.destroy()
      commit(502)
      return
    }
    upstreamRes.pipe(res)
    res.on('close', () => {
      if (!res.writableFinished) upstreamRes.destroy()
    })
  })

  upstreamReq.on('error', (error) => {
    if (res.headersSent) {
      suppressDestroyErrors(res)
      res.destroy()
      commit(status)
      return
    }
    const message = `请求上游失败：${errorMessage(error)}`
    const body = Buffer.from(message, 'utf8')
    sendErrorResponse(res, 502, message)
    responseHeadersForLog = { 'content-type': 'text/plain; charset=utf-8' }
    responseCapture.push(body)
    commit(502)
  })

  // 60 秒无数据视为上游卡死；正常的大文件下载会因为持续有数据而不会触发
  upstreamReq.setTimeout(60_000, () => upstreamReq.destroy(new Error('上游响应超时')))

  res.on('close', () => {
    if (!res.writableFinished) {
      upstreamReq.destroy()
      commit(status)
    }
  })

  req.pipe(upstreamReq)
}

function onRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  void handleRequest(req, res).catch((error) => {
    console.error('[proxy/mitm] 处理请求失败：', error)
    sendErrorResponse(res, 502, `MITM 内部错误：${errorMessage(error)}`)
  })
}

/* ------------------------------------------------------------------ */
/* WebSocket 升级                                                      */
/* ------------------------------------------------------------------ */

function parseRawHeaderBlock(
  buffer: Buffer,
): { status: number; headers: HeaderMap; headerBytes: number } | null {
  const text = buffer.toString('latin1')
  const end = text.indexOf('\r\n\r\n')
  if (end < 0) return null
  const lines = text.slice(0, end).split('\r\n')
  const statusLine = lines.shift() ?? ''
  const status = Number((statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/) ?? [])[1]) || 0
  const headers: HeaderMap = {}
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (!name) continue
    const prev = headers[name]
    headers[name] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value]
  }
  return { status, headers, headerBytes: end + 4 }
}

async function performUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const client = socket as unknown as net.Socket
  let target: RequestTarget
  try {
    target = resolveTarget(req)
  } catch {
    client.destroy()
    return
  }

  const inspect = shouldInspect(target)
  const startedAt = Date.now()
  const requestHeaders = cloneHeaderMap(req.headers)
  stripProxyHeaders(requestHeaders)
  if (!requestHeaders.host) requestHeaders.host = target.hostHeader
  let rewritten = false
  if (inspect && applyHeaderRewrites(requestHeaders, 'request', target.fullUrl)) rewritten = true

  let upstream: net.Socket
  try {
    upstream = await openUpstream(target.host, target.port, target.tls)
  } catch (error) {
    console.error('[proxy/mitm] WebSocket 上游连接失败：', error)
    client.destroy()
    return
  }
  trackSocket(upstream)

  let rawRequest = `${req.method || 'GET'} ${target.path} HTTP/1.1\r\n`
  for (const [name, value] of Object.entries(requestHeaders)) {
    const values = Array.isArray(value) ? value : [value]
    for (const item of values) rawRequest += `${name}: ${item}\r\n`
  }
  rawRequest += '\r\n'
  upstream.write(rawRequest)
  // http server 在 upgrade 事件里会把请求头之后的剩余字节交给我们，必须原样前送
  if (head && head.length) upstream.write(head)

  if (inspect) {
    let headerBuffer = Buffer.alloc(0)
    let captured = false
    const commitUpgrade = (parsed: { status: number; headers: HeaderMap; headerBytes: number }) => {
      if (captured) return
      captured = true
      upstream.off('data', onData)
      commitSession({
        startedAt,
        method: req.method || 'GET',
        url: target.fullUrl,
        status: parsed.status || 101,
        requestHeaders,
        requestBody: { truncated: false },
        responseHeaders: parsed.headers,
        responseBody: { truncated: false },
        requestBytes: Buffer.byteLength(rawRequest),
        responseBytes: parsed.headerBytes,
        contentType: firstHeader(parsed.headers['content-type']),
        rewritten,
      })
    }
    const onData = (chunk: Buffer) => {
      if (captured) return
      headerBuffer = Buffer.concat([headerBuffer, chunk])
      if (headerBuffer.length > MAX_UPSTREAM_HEADER_BYTES) {
        captured = true
        upstream.off('data', onData)
        return
      }
      const parsed = parseRawHeaderBlock(headerBuffer)
      if (parsed) commitUpgrade(parsed)
    }
    upstream.on('data', onData)
    upstream.once('close', () => {
      // 上游没给响应头就断开时，也要留下一条可见记录，方便排查握手失败
      if (!captured) {
        captured = true
        commitSession({
          startedAt,
          method: req.method || 'GET',
          url: target.fullUrl,
          status: 0,
          requestHeaders,
          requestBody: { truncated: false },
          responseHeaders: {},
          responseBody: { truncated: false },
          requestBytes: Buffer.byteLength(rawRequest),
          responseBytes: 0,
          rewritten,
        })
      }
    })
  }

  // 只做字节透传，不解码 WebSocket 帧 —— 抓帧会让 CPU 和内存都失控
  bindSockets(client, upstream)
}

/**
 * Node 在 clientError 之后会尝试自动回 400，也可能已经写过 CONNECT 的 200；
 * 已经写出过任何字节时只销毁，避免在隧道中间插入一段 HTTP 错误把后续流量搞乱。
 */
function onClientError(error: NodeJS.ErrnoException, socket: net.Socket): void {
  if (error.code === 'ECONNRESET' || !socket.writable || socket.bytesWritten > 0) {
    socket.destroy()
    return
  }
  try {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  } catch {
    socket.destroy()
  }
}

function onUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
  void performUpgrade(req, socket, head).catch((error) => {
    console.error('[proxy/mitm] WebSocket 转发失败：', error)
    try {
      socket.destroy()
    } catch {
      /* 已关闭 */
    }
  })
}

mitmHttpServer.on('request', onRequest)
mitmHttpServer.on('upgrade', onUpgrade)
mitmHttpServer.on('clientError', onClientError)

/* ------------------------------------------------------------------ */
/* CONNECT：白名单解密 / 非白名单透明隧道                              */
/* ------------------------------------------------------------------ */

function writeConnectError(socket: net.Socket, status: number, message: string): void {
  const body = Buffer.from(message, 'utf8')
  const reason = status === 502 ? 'Bad Gateway' : 'Bad Request'
  try {
    // 头和 body 必须一次写完：先 end(headers) 再 write(body) 会因为流已结束而丢 body
    socket.end(
      `HTTP/1.1 ${status} ${reason}\r\n` +
        'Content-Type: text/plain; charset=utf-8\r\n' +
        `Content-Length: ${body.length}\r\n` +
        'Proxy-Agent: devNotes-MITM\r\n' +
        'Connection: close\r\n\r\n' +
        message,
    )
  } catch {
    socket.destroy()
  }
}

async function handleConnect(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): Promise<void> {
  trackSocket(clientSocket)
  const { host, port } = parseHostPort(req.url || '', 443)
  if (!host) {
    writeConnectError(clientSocket, 400, 'CONNECT 缺少目标主机')
    return
  }

  const whitelisted = matchHost(host, compiled.config.hostnames)

  // 非白名单：整段字节直接透传，绝不碰 TLS 内容
  if (!whitelisted) {
    let upstream: net.Socket
    try {
      upstream = await connectViaUpstream(host, port)
    } catch (error) {
      writeConnectError(clientSocket, 502, `连接上游失败：${errorMessage(error)}`)
      return
    }
    trackSocket(upstream)
    clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: devNotes-MITM\r\n\r\n')
    if (head && head.length) upstream.write(head)
    bindSockets(clientSocket, upstream)
    return
  }

  let secureContext: tls.SecureContext
  try {
    secureContext = await getLeafContext(host)
  } catch (error) {
    writeConnectError(clientSocket, 502, `无法为 ${host} 签发站点证书：${errorMessage(error)}`)
    return
  }

  clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: devNotes-MITM\r\n\r\n')

  // CONNECT 响应头之后客户端可能已经发来 TLS ClientHello，这些字节在 head 里，
  // 必须先 unshift 回 socket，否则 TLS 握手会缺首包。
  if (head && head.length) clientSocket.unshift(head)

  let tlsSocket: tls.TLSSocket
  try {
    tlsSocket = new tls.TLSSocket(clientSocket, {
      isServer: true,
      secureContext,
      // 只谈 HTTP/1.1：HTTP/2 需要另一套解析器，且 MITM 场景收益不大
      ALPNProtocols: ['http/1.1'],
      SNICallback: (servername, callback) => {
        const sni = normalizeHostname(servername)
        if (!sni) {
          callback(new Error('缺少 SNI'))
          return
        }
        if (!matchHost(sni, compiled.config.hostnames)) {
          // 防止 CONNECT 到白名单域、SNI 却指向别的域（域名前置）被悄悄解密
          callback(new Error(`SNI ${sni} 不在 MITM 白名单内，已拒绝解密`))
          return
        }
        getLeafContext(sni).then(
          (context) => callback(null, context),
          (error: unknown) => callback(new Error(errorMessage(error))),
        )
      },
    })
  } catch (error) {
    clientSocket.destroy()
    return
  }

  const meta: MitmSocketMeta = { host, port, tls: true, fromConnect: true }
  ;(tlsSocket as MitmSocket).__mitmTarget = meta
  ;(clientSocket as MitmSocket).__mitmTarget = meta
  trackSocket(tlsSocket)
  tlsSocket.on('error', () => {
    clientSocket.destroy()
  })
  // 把解密后的字节流交给「不监听」的 HTTP 服务解析；每个请求都会再走 white list 校验
  mitmHttpServer.emit('connection', tlsSocket)
}

function handleConnectBoundary(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
  void handleConnect(req, socket as net.Socket, head).catch((error) => {
    console.error('[proxy/mitm] CONNECT 处理失败：', error)
    try {
      socket.destroy()
    } catch {
      /* 已关闭 */
    }
  })
}

/* ------------------------------------------------------------------ */
/* 监听生命周期                                                        */
/* ------------------------------------------------------------------ */

export async function startMitm(options: MitmStartOptions): Promise<number> {
  // 允许热重启：先停掉旧监听，避免端口占用
  await stopMitm()
  updateConfig(options.config ?? EMPTY_CONFIG)

  upstreamHost = (options.upstreamHost || '127.0.0.1').trim() || '127.0.0.1'
  upstreamPort =
    Number.isInteger(options.upstreamPort) && (options.upstreamPort as number) > 0
      ? Math.trunc(options.upstreamPort as number)
      : 0

  const server = http.createServer(onRequest)
  server.on('connect', handleConnectBoundary)
  server.on('upgrade', onUpgrade)
  server.on('connection', (socket) => trackSocket(socket))
  server.on('clientError', onClientError)
  // 抓包可能包含长轮询 / 大文件；请求超时交给上游 socket 的 60s 空闲超时控制
  server.requestTimeout = 0
  server.headersTimeout = 60_000
  server.keepAliveTimeout = 5000

  proxyServer = server

  await new Promise<void>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      proxyServer = null
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`MITM 端口 ${options.listenPort} 已被占用，请换一个端口`))
      } else {
        reject(new Error(`启动 MITM 监听失败：${errorMessage(error)}`))
      }
    }
    const onListening = () => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    // 只绑回环地址：系统代理在本机使用，绝不能把解密端口暴露到局域网
    server.listen({ port: options.listenPort || 0, host: '127.0.0.1' })
  })

  const address = server.address() as AddressInfo | null
  listenPort = address?.port ?? options.listenPort ?? 0
  return listenPort
}

export async function stopMitm(): Promise<void> {
  const server = proxyServer
  proxyServer = null
  listenPort = 0

  // 先强拆所有活跃 socket，再 close()，否则 keep-alive / WebSocket 会让 close 一直等
  for (const socket of activeSockets) {
    try {
      socket.destroy()
    } catch {
      /* 已关闭 */
    }
  }
  activeSockets.clear()

  if (!server) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1500)
    timer.unref()
    server.close(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export function isRunning(): boolean {
  return proxyServer !== null
}

export function getListenPort(): number {
  return listenPort
}
