import { app, clipboard, ClipboardItem, nativeImage, shell } from 'electron'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import type { AddressInfo } from 'net'
import { LAN_TRANSFER_PAGE } from './lanTransferPage'

/*
 * 局域网中转台：一个二维码，同一 Wi-Fi 下的任意设备扫一次就能双向传。
 * - 设备 → 电脑：图片、文件、文字。文件落到应用数据目录，图片 / 文字可以自动复制到剪贴板。
 * - 电脑 → 设备：电脑添加的文件和文字，对方页面上列出来点击下载或复制。
 * 服务只在工具打开期间运行；配对令牌持久化（见 loadPairing），只有用户点「更换」才换。
 */

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024
const MAX_TEXT_CHARS = 100_000
/**
 * 收件箱条数上限。每收一件都要重写 inbox.json，且文件条目占真实磁盘 ——
 * 无限制时「手机一直往里发」会让数组与 JSON 无限增长。200 条足够一天的
 * 中转使用，超出的旧条目连同落盘文件一起淘汰（只淘汰本次新收之前就有的，
 * 避免把刚收到的挤掉）。
 */
const MAX_INBOX_ENTRIES = 200

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/bmp': 'bmp',
}

/**
 * peerName 是收到那一刻的设备显示名快照：设备被移除 / 换了 IP（peerId 跟着变）之后，
 * 旧条目还能说出是谁发来的，而不是退化成「未知设备」。
 */
export type InboxEntry =
  | { kind: 'file'; id: string; name: string; size: number; mime: string; receivedAt: number; peerId?: string; peerName?: string }
  | { kind: 'text'; id: string; text: string; receivedAt: number; peerId?: string; peerName?: string; edited?: boolean }

export type OutboxEntry =
  | { kind: 'file'; id: string; name: string; size: number; path: string; addedAt: number }
  | { kind: 'text'; id: string; text: string; addedAt: number; edited?: boolean }

export interface LanStatus {
  running: boolean
  url: string | null
}

export type InboxEvent = { entry: InboxEntry }

/** 对端设备类型：靠 UA + 落地页报上来的 Client Hints 判断，不再说「手机」 */
export type LanDeviceKind = 'phone' | 'tablet' | 'desktop' | 'bot' | 'unknown'

export interface LanPeer {
  id: string
  /** 对方在落地页填的名字；没填就是按 UA / Client Hints 推断出来的型号 */
  name: string
  /** 本机给这台设备起的备注名；优先于 name 显示，没有备注时不存在 */
  alias?: string
  /** true = 名字是对方自己填的；false = 我们推断的 */
  named: boolean
  kind: LanDeviceKind
  /** 如 "iOS 17.5" / "Android 14" / "Windows 11"；认不出来时为空串 */
  os: string
  /** 如 "Safari 17" / "Chrome 126" / "微信 8" */
  browser: string
  /** 机型，如 "Pixel 8" / "SM-S9180"；iPhone / 桌面拿不到时为空串 */
  model: string
  ip: string
  ua: string
  /** 落地页报上来的屏幕，如 "390x844@3" */
  screen: string
  language: string
  firstSeen: number
  lastSeen: number
  requests: number
  uploads: number
  downloads: number
  /** 最近 PEER_ONLINE_MS 内还有请求就算在线（落地页每 2s 轮询一次） */
  online: boolean
}

/** 大图预览：原字节直出（Chromium 解得动的格式）或主进程解码后按需降采样 */
export interface LanImagePayload {
  dataUrl: string
  /** true = 超过预算被缩过，界面上要提示「已按 4096px 预览」 */
  downscaled: boolean
  /** 主进程解码过才有值；原字节直出时为 0，交给渲染层读 naturalWidth */
  width: number
  height: number
  bytes: number
}

const dataDir = () => path.join(app.getPath('userData'), 'lan-transfer')
const filesDir = () => {
  const dir = path.join(dataDir(), 'files')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const indexFile = () => path.join(dataDir(), 'inbox.json')

let inbox: InboxEntry[] = []
let inboxLoaded = false
let outbox: OutboxEntry[] = []
let server: http.Server | null = null
let port = 0
let token = ''
let autoCopy = true
let onInbox: ((event: InboxEvent) => void) | null = null

/* ---------------- 配对令牌（持久化） ---------------- */

const pairingFile = () => path.join(dataDir(), 'pairing.json')
/** 固定默认端口：避开常见开发端口与系统高位随机端口，重启电脑后不易撞车 */
const DEFAULT_LAN_PORT = 48620
const PORT_FALLBACK_ATTEMPTS = 10

interface Pairing {
  token: string
  /** 上次成功监听的端口；下次优先复用，地址里的哈希和端口都不变 */
  port: number
}

let pairing: Pairing | null = null

/**
 * 令牌和端口同步落盘。
 *
 * 只有用户显式调用 rotateLanToken()（点「更换」）才会更换令牌；
 * 首次生成或修复损坏文件时立刻同步写入 pairing.json，避免异步写入未完成就退出导致重启换哈希。
 */
function loadPairing(): Pairing {
  if (pairing) return pairing
  let token = ''
  let port = 0
  let dirty = false
  try {
    const parsed = JSON.parse(fs.readFileSync(pairingFile(), 'utf8')) as Partial<Pairing>
    if (typeof parsed?.token === 'string' && /^[a-f0-9]{32}$/.test(parsed.token)) token = parsed.token
    if (Number.isInteger(parsed?.port) && (parsed.port as number) > 0 && (parsed.port as number) < 65536) {
      port = parsed.port as number
    }
  } catch {
    // 首次使用 / 文件损坏：下面重新生成并落盘
    dirty = true
  }
  if (!token) {
    token = crypto.randomBytes(16).toString('hex')
    dirty = true
  }
  if (!port) {
    port = DEFAULT_LAN_PORT
    dirty = true
  }
  pairing = { token, port }
  if (dirty) savePairing()
  return pairing
}

function savePairing() {
  if (!pairing) return
  try {
    fs.mkdirSync(dataDir(), { recursive: true })
    fs.writeFileSync(pairingFile(), JSON.stringify(pairing), 'utf8')
  } catch {
    // 磁盘只读等极端情况不阻塞服务启动
  }
}

/**
 * 收件文件 + 缩略图的索引缓存：id → 磁盘文件名。
 * 原来每次取缩略图/复制/定位都要 readdirSync 整个目录再线性 find，用到就扫一遍；
 * 有缓存后只有「新收到的文件」和「删掉的条目」才更新索引。
 */
const storedFileIndex = new Map<string, string>()

function indexStoredFile(name: string) {
  const dot = name.indexOf('.')
  if (dot > 0) storedFileIndex.set(name.slice(0, dot), name)
}

function loadStoredFileIndex(): string[] {
  let names: string[]
  try {
    names = fs.readdirSync(path.join(dataDir(), 'files'))
  } catch {
    return []
  }
  for (const name of names) {
    if (!name.endsWith('.part')) indexStoredFile(name)
  }
  return names
}

function loadInbox() {
  if (inboxLoaded) return
  inboxLoaded = true
  try {
    const parsed = JSON.parse(fs.readFileSync(indexFile(), 'utf8')) as InboxEntry[]
    if (Array.isArray(parsed)) inbox = parsed
  } catch {
    inbox = []
  }
  loadStoredFileIndex()
}

let inboxSaveTimer: ReturnType<typeof setTimeout> | null = null

function saveInbox() {
  // 防抖异步写：手机连续发多个文件时会连续触发，同步 writeFileSync
  // 会把主进程（以及整个 UI）卡在这些小 IO 上
  if (inboxSaveTimer) clearTimeout(inboxSaveTimer)
  inboxSaveTimer = setTimeout(() => {
    inboxSaveTimer = null
    const payload = JSON.stringify(inbox)
    void fs.promises
      .mkdir(dataDir(), { recursive: true })
      .then(() => fs.promises.writeFile(indexFile(), payload))
      .catch(() => {})
  }, 300)
}

/** 删掉文件条目在磁盘上的实体（收件箱淘汰 / 删除 / 清空共用） */
function removeInboxFiles(entries: InboxEntry[]) {
  const dir = path.join(dataDir(), 'files')
  for (const entry of entries) {
    if (entry.kind !== 'file') continue
    // 索引里有确切文件名就不必扫目录；没有（老数据/启动前）再退化成前缀扫描
    const known = storedFileIndex.get(entry.id)
    storedFileIndex.delete(entry.id)
    if (known) {
      void fs.promises.rm(path.join(dir, known), { force: true }).catch(() => {})
      continue
    }
    fs.promises
      .readdir(dir)
      .then((names) => {
        for (const name of names) {
          if (!name.startsWith(`${entry.id}.`)) continue
          void fs.promises.rm(path.join(dir, name), { force: true }).catch(() => {})
        }
      })
      .catch(() => {})
  }
}

/** 入库统一入口：头部插入 + 上限裁剪 + 淘汰文件 + 落盘 */
function pushInbox(entry: InboxEntry) {
  inbox = [entry, ...inbox]
  const dropped = inbox.slice(MAX_INBOX_ENTRIES)
  if (dropped.length > 0) {
    inbox = inbox.slice(0, MAX_INBOX_ENTRIES)
    removeInboxFiles(dropped)
  }
  saveInbox()
}

function newId() {
  return crypto.randomBytes(8).toString('hex')
}

/* ---------------- 对端设备识别 ---------------- */

/** 落地页每 2s 轮询一次 /state，45s 内还有请求就认为设备还连着 */
const PEER_ONLINE_MS = 45_000
const MAX_PEERS = 50
const PEER_TTL_MS = 14 * 24 * 60 * 60 * 1000

type StoredPeer = Omit<LanPeer, 'online'>

const peersFile = () => path.join(dataDir(), 'peers.json')
const peers = new Map<string, StoredPeer>()
let peersLoaded = false
let peersSaveTimer: ReturnType<typeof setTimeout> | null = null

function loadPeers() {
  if (peersLoaded) return
  peersLoaded = true
  try {
    const parsed = JSON.parse(fs.readFileSync(peersFile(), 'utf8')) as StoredPeer[]
    if (!Array.isArray(parsed)) return
    for (const peer of parsed) {
      if (peer && typeof peer.id === 'string' && typeof peer.name === 'string') peers.set(peer.id, peer)
    }
  } catch {
    // 首次使用 / 文件损坏：当作没有历史设备
  }
}

/**
 * 落盘只跟「身份字段变了」有关：lastSeen / requests 每次请求都在动，
 * 跟着写盘等于每台设备每 2s 写一次小文件，没意义。
 */
function savePeers() {
  if (peersSaveTimer) clearTimeout(peersSaveTimer)
  peersSaveTimer = setTimeout(() => {
    peersSaveTimer = null
    const payload = JSON.stringify([...peers.values()])
    void fs.promises
      .mkdir(dataDir(), { recursive: true })
      .then(() => fs.promises.writeFile(peersFile(), payload))
      .catch(() => {})
  }, 500)
}

function prunePeers(now: number) {
  for (const [id, peer] of peers) {
    if (now - peer.lastSeen > PEER_TTL_MS) peers.delete(id)
  }
  if (peers.size <= MAX_PEERS) return
  const sorted = [...peers.entries()].sort((a, b) => b[1].lastSeen - a[1].lastSeen)
  peers.clear()
  for (const [id, peer] of sorted.slice(0, MAX_PEERS)) peers.set(id, peer)
}

interface PeerHints {
  name: string
  screen: string
  language: string
  platform: string
  platformVersion: string
  model: string
  touch: number
}

function headerText(req: http.IncomingMessage, name: string): string {
  const raw = req.headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return ''
  let text = String(value)
  // 落地页先 encodeURIComponent 再放进请求头（非 ASCII 不能直接进 header）
  try {
    text = decodeURIComponent(text)
  } catch {
    // 不是合法编码就按原样用
  }
  return text.replace(/[\u0000-\u001f\u007f]/g, '').trim()
}

/**
 * 局域网是 http，Chromium 不会发 Sec-CH-UA-*（Client Hints 只在安全上下文里发），
 * 所以设备信息改由落地页自己采集后放进 X-Lan-* 请求头送过来。
 */
function readHints(req: http.IncomingMessage): PeerHints {
  return {
    name: headerText(req, 'x-lan-device').slice(0, 40),
    screen: headerText(req, 'x-lan-screen').slice(0, 32),
    language: headerText(req, 'x-lan-lang').slice(0, 16),
    platform: headerText(req, 'x-lan-platform').slice(0, 32),
    platformVersion: headerText(req, 'x-lan-platform-version').slice(0, 16),
    model: headerText(req, 'x-lan-model').slice(0, 48),
    touch: Number(headerText(req, 'x-lan-touch')) || 0,
  }
}

function pick(re: RegExp, text: string): string {
  return re.exec(text)?.[1] ?? ''
}

/** 版本号只取主版本，够用来区分「谁的浏览器」 */
function major(version: string): string {
  return version.split('.')[0] ?? ''
}

function detectBrowser(ua: string): string {
  if (/MicroMessenger\//i.test(ua)) return `微信 ${major(pick(/MicroMessenger\/([\d.]+)/i, ua))}`.trim()
  if (/QQ\//i.test(ua)) return 'QQ'
  if (/Weibo/i.test(ua)) return '微博'
  if (/DingTalk/i.test(ua)) return '钉钉'
  if (/AlipayClient/i.test(ua)) return '支付宝'
  const edge = pick(/Edg(?:A|iOS)?\/([\d.]+)/i, ua)
  if (edge) return `Edge ${major(edge)}`
  const opera = pick(/(?:OPR|Opera)[/ ]([\d.]+)/i, ua)
  if (opera) return `Opera ${major(opera)}`
  const samsung = pick(/SamsungBrowser\/([\d.]+)/i, ua)
  if (samsung) return `三星浏览器 ${major(samsung)}`
  const firefox = pick(/F(?:irefox|iOS)\/([\d.]+)/i, ua)
  if (firefox) return `Firefox ${major(firefox)}`
  const crios = pick(/CriOS\/([\d.]+)/i, ua)
  if (crios) return `Chrome ${major(crios)}`
  const chrome = pick(/Chrome\/([\d.]+)/i, ua)
  if (chrome) return `Chrome ${major(chrome)}`
  if (/Safari\//i.test(ua)) return `Safari ${major(pick(/Version\/([\d.]+)/i, ua))}`.trim()
  return '未知浏览器'
}

function detectOs(ua: string, hints: PeerHints): string {
  if (/HarmonyOS|OpenHarmony/i.test(ua)) {
    const version = pick(/HarmonyOS[ /]?([\d.]+)/i, ua)
    return version ? `HarmonyOS ${version}` : 'HarmonyOS'
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const version = pick(/OS (\d+[._]\d+(?:[._]\d+)?)/, ua).replace(/_/g, '.')
    return version ? `iOS ${version}` : 'iOS'
  }
  if (/Android/i.test(ua)) {
    const version = pick(/Android (\d+(?:\.\d+)*)/, ua) || major(hints.platformVersion)
    return version ? `Android ${version}` : 'Android'
  }
  if (/CrOS/i.test(ua)) return 'ChromeOS'
  if (/Windows/i.test(ua) || /Windows/i.test(hints.platform)) {
    // UA 里 Win10 与 Win11 都是 NT 10.0，只能靠 Client Hints 的 platformVersion（≥13 才是 11）
    const hinted = Number(major(hints.platformVersion))
    if (Number.isFinite(hinted) && hinted > 0) return `Windows ${hinted >= 13 ? 11 : 10}`
    const nt = pick(/Windows NT ([\d.]+)/, ua)
    return nt === '10.0' ? 'Windows 10 / 11' : nt ? `Windows ${nt}` : 'Windows'
  }
  if (/Mac OS X|Macintosh/i.test(ua) || /macOS/i.test(hints.platform)) {
    const version = (hints.platformVersion || pick(/Mac OS X (\d+[._]\d+(?:[._]\d+)?)/, ua)).replace(/_/g, '.')
    const short = version.split('.').slice(0, 2).join('.')
    return short ? `macOS ${short}` : 'macOS'
  }
  if (/Linux|X11/i.test(ua)) return 'Linux'
  return ''
}

function detectDevice(ua: string, hints: PeerHints): { kind: LanDeviceKind; os: string; browser: string; model: string; fallback: string } {
  const browser = detectBrowser(ua)
  const os = detectOs(ua, hints)
  if (/bot|crawler|spider|slurp|curl\/|wget\/|python-requests|go-http-client|okhttp|java\//i.test(ua)) {
    return { kind: 'bot', os, browser: '脚本 / 爬虫', model: '', fallback: '脚本 / 爬虫' }
  }
  const model =
    hints.model ||
    // Android 的机型夹在「Android x.y;」和「)」之间，例如 "Pixel 8 Build/UQ1A"
    pick(/Android [\d.]+; ([^;)]+)/i, ua)
      .replace(/\s*Build.*$/i, '')
      .replace(/\s*wv$/i, '')
      .trim()
  if (/iPhone|iPod/i.test(ua)) return { kind: 'phone', os, browser, model, fallback: model || 'iPhone' }
  if (/iPad/i.test(ua)) {
    return { kind: 'tablet', os: os.replace(/^iOS\b/, 'iPadOS'), browser, model, fallback: model || 'iPad' }
  }
  if (/Android/i.test(ua)) {
    const tablet = !/Mobile/i.test(ua) || /tab|pad|fold/i.test(model)
    return { kind: tablet ? 'tablet' : 'phone', os, browser, model, fallback: model || (tablet ? 'Android 平板' : 'Android 手机') }
  }
  // iPadOS 13+ 把 UA 伪装成 Macintosh（版本号也停在 10.15），只能靠触点数把它从 Mac 里摘出来
  if (/Macintosh|Mac OS X/i.test(ua) && hints.touch > 1) {
    return { kind: 'tablet', os: 'iPadOS', browser, model, fallback: model || 'iPad' }
  }
  if (/Windows|Macintosh|Mac OS X|CrOS|Linux|X11/i.test(ua)) {
    return { kind: 'desktop', os, browser, model, fallback: os ? `${os.split(' ')[0]} 电脑` : '电脑' }
  }
  return { kind: 'unknown', os, browser, model, fallback: os || '未知设备' }
}

/** Node 给的 IPv4 可能是 ::ffff:192.168.1.5 这种映射形式 */
function normalizeIp(address: string): string {
  return address.replace(/^::ffff:/, '') || '未知'
}

/**
 * 每个过了令牌校验的请求都会走到这里：对端设备按「IP + UA」聚成一条记录。
 * 名字、机型这类字段每次请求都覆盖 —— 对方可能刚在落地页改了名字，
 * 浏览器升级也会让 UA 变（此时会多出一条新记录，旧记录自然沉底）。
 */
function touchPeer(req: http.IncomingMessage): StoredPeer {
  loadPeers()
  const ip = normalizeIp(req.socket.remoteAddress ?? '')
  const ua = String(req.headers['user-agent'] ?? '')
  const hints = readHints(req)
  const info = detectDevice(ua, hints)
  const id = crypto.createHash('sha1').update(`${ip}|${ua}`).digest('hex').slice(0, 12)
  const now = Date.now()
  const prev = peers.get(id)
  const identity = (peer: StoredPeer) =>
    JSON.stringify([peer.name, peer.alias, peer.named, peer.kind, peer.os, peer.browser, peer.model, peer.screen, peer.language])
  const before = prev ? identity(prev) : ''

  const peer: StoredPeer = prev ?? {
    id,
    name: info.fallback,
    named: false,
    kind: info.kind,
    os: info.os,
    browser: info.browser,
    model: info.model,
    ip,
    ua,
    screen: '',
    language: '',
    firstSeen: now,
    lastSeen: now,
    requests: 0,
    uploads: 0,
    downloads: 0,
  }
  peer.ip = ip
  peer.ua = ua
  peer.kind = info.kind
  peer.os = info.os || peer.os
  peer.browser = info.browser || peer.browser
  peer.model = info.model || peer.model
  peer.screen = hints.screen || peer.screen
  peer.language = hints.language || peer.language
  peer.named = Boolean(hints.name)
  peer.name = hints.name || info.fallback
  peer.lastSeen = now
  peer.requests += 1
  peers.set(id, peer)
  prunePeers(now)
  if (identity(peer) !== before) savePeers()
  return peer
}

/** 显示名：本机备注优先，其次才是对方自己填的名字 / 推断出来的型号 */
export function peerDisplayName(peer: Pick<LanPeer, 'name' | 'alias'>): string {
  return peer.alias?.trim() || peer.name
}

/** 给设备起备注名；传空串表示清掉备注，恢复成对方自己的名字 */
export function renamePeer(id: string, alias: string): LanPeer[] {
  loadPeers()
  const peer = peers.get(id)
  if (peer) {
    const next = String(alias ?? '').trim().slice(0, 40)
    if (next) peer.alias = next
    else delete peer.alias
    savePeers()
  }
  return listPeers()
}

/**
 * 把设备从列表里忘掉。它发来的收件内容原样保留（靠条目上的 peerName 快照继续署名），
 * 设备本身还在线的话，下一次请求会按新的 firstSeen 重新出现。
 */
export function removePeer(id: string): LanPeer[] {
  loadPeers()
  if (peers.delete(id)) savePeers()
  return listPeers()
}

export function listPeers(): LanPeer[] {
  loadPeers()
  const now = Date.now()
  return [...peers.values()]
    .map((peer) => ({ ...peer, online: now - peer.lastSeen < PEER_ONLINE_MS }))
    .sort((a, b) => {
      if (a.online !== b.online) return Number(b.online) - Number(a.online)
      // 在线设备每 2s 轮询一次都会刷新 lastSeen，按 lastSeen 排会让多台在线设备每隔几秒互相跳动；
      // 改为按首次接入时间稳定排序，离线历史设备仍按最近活动时间倒序。
      if (a.online) return a.firstSeen - b.firstSeen || a.id.localeCompare(b.id)
      return b.lastSeen - a.lastSeen || a.firstSeen - b.firstSeen
    })
}

/** 只认纯文件名，防止通过 IPC 传 ../ 之类的路径 */
function safeName(name: string) {
  return path.basename(name) === name && !name.startsWith('.') ? name : null
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('内容太长'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function receiveFile(req: http.IncomingMessage, res: http.ServerResponse, peer: StoredPeer) {
  const mime = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim().toLowerCase()
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > MAX_UPLOAD_BYTES) {
    sendJson(res, 413, { ok: false, error: '文件超过 200 MB' })
    req.resume()
    return
  }

  const rawName = decodeURIComponent(String(req.headers['x-filename'] ?? 'file'))
  const origExt = path.extname(rawName).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '')
  const ext = EXT_BY_MIME[mime] ?? (origExt || 'bin')
  const id = newId()
  const storedName = `${id}.${ext}`
  const target = path.join(filesDir(), storedName)
  const tmp = `${target}.part`

  let written = 0
  let aborted = false
  const out = fs.createWriteStream(tmp)

  const fail = (status: number, error: string) => {
    if (aborted) return
    aborted = true
    req.unpipe(out)
    req.resume()
    out.destroy()
    fs.rm(tmp, { force: true }, () => {})
    sendJson(res, status, { ok: false, error })
  }

  req.on('data', (chunk: Buffer) => {
    written += chunk.length
    if (written > MAX_UPLOAD_BYTES) fail(413, '文件超过 200 MB')
  })
  req.on('error', () => fail(400, '上传中断'))
  req.pipe(out)
  out.on('error', () => fail(500, '写入电脑失败'))
  out.on('finish', () => {
    if (aborted) return
    fs.rename(tmp, target, (err) => {
      if (err) return fail(500, '保存失败')
      indexStoredFile(storedName)
      const entry: InboxEntry = {
        kind: 'file',
        id,
        name: rawName || storedName,
        size: written,
        mime,
        receivedAt: Date.now(),
        peerId: peer.id,
        peerName: peerDisplayName(peer),
      }
      peer.uploads += 1
      pushInbox(entry)
      if (autoCopy && mime.startsWith('image/')) void copyImageFile(target).catch(() => {})
      onInbox?.({ entry })
      sendJson(res, 200, { ok: true, id })
    })
  })
}

async function receiveText(req: http.IncomingMessage, res: http.ServerResponse, peer: StoredPeer) {
  try {
    const body = await readBody(req, MAX_TEXT_CHARS * 4)
    const text = String((JSON.parse(body) as { text?: unknown }).text ?? '')
    if (!text.trim()) return sendJson(res, 400, { ok: false, error: '内容为空' })
    if (text.length > MAX_TEXT_CHARS) return sendJson(res, 413, { ok: false, error: '文字太长' })
    const entry: InboxEntry = {
      kind: 'text',
      id: newId(),
      text,
      receivedAt: Date.now(),
      peerId: peer.id,
      peerName: peerDisplayName(peer),
    }
    peer.uploads += 1
    pushInbox(entry)
    if (autoCopy) void clipboard.writeText(text)
    onInbox?.({ entry })
    sendJson(res, 200, { ok: true, id: entry.id })
  } catch {
    sendJson(res, 400, { ok: false, error: '发送失败' })
  }
}

function sendDownload(id: string, res: http.ServerResponse, method: string, peer: StoredPeer) {
  const item = outbox.find((entry) => entry.id === id && entry.kind === 'file')
  if (!item || item.kind !== 'file') return notFound(res)
  fs.stat(item.path, (err, stat) => {
    if (err || !stat.isFile()) return notFound(res)
    // HEAD 只是探测，真正取走文件才算一次下载
    if (method === 'GET') peer.downloads += 1
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    if (method === 'HEAD') return res.end()
    const stream = fs.createReadStream(item.path)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  })
}

function notFound(res: http.ServerResponse) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found')
}

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  // 允许手机端 App（Capacitor WebView）跨域直连电脑局域网互传服务
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS')
  // X-Lan-Device：手机端 App 用 fetch 直传时要带本机名称，跨域预检得放行
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Filename, X-Device-Name, X-Lan-Device')
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return
  }

  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '')
  const base = `/u/${token}`
  if (!token || !pathname.startsWith(base)) return notFound(res)
  const rest = pathname.slice(base.length)
  if (rest !== '' && !rest.startsWith('/')) return notFound(res)

  // 过了令牌校验才登记对端设备：随便扫端口的请求不该出现在设备列表里
  const peer = touchPeer(req)

  if (req.method === 'GET' && rest === '') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(LAN_TRANSFER_PAGE)
    return
  }
  if (req.method === 'GET' && rest === '/state') {
    sendJson(res, 200, {
      outbox: outbox.map((item) =>
        item.kind === 'file'
          ? { kind: 'file', id: item.id, name: item.name, size: item.size, addedAt: item.addedAt }
          : { kind: 'text', id: item.id, text: item.text, addedAt: item.addedAt, edited: Boolean(item.edited) },
      ),
      inbox: inbox.slice(0, 50).map((item) =>
        item.kind === 'file'
          ? { kind: 'file', id: item.id, name: item.name, size: item.size, mime: item.mime, receivedAt: item.receivedAt }
          : { kind: 'text', id: item.id, text: item.text, receivedAt: item.receivedAt },
      ),
    })
    return
  }
  if (req.method === 'POST' && rest === '/upload') return receiveFile(req, res, peer)
  if (req.method === 'POST' && rest === '/text') return void receiveText(req, res, peer)
  const download = /^\/download\/([a-f0-9]{16})$/.exec(rest)
  if (download && (req.method === 'GET' || req.method === 'HEAD')) return sendDownload(download[1], res, req.method, peer)
  notFound(res)
}

/* ---------------- 剪贴板 ---------------- */

async function copyImageFile(filePath: string): Promise<boolean> {
  const image = nativeImage.createFromPath(filePath)
  if (image.isEmpty()) return false
  const blob = new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
  await clipboard.write([new ClipboardItem({ 'image/png': blob })])
  return true
}

/* ---------------- 服务生命周期 ---------------- */

/** 排除虚拟/隧道/桥接网卡，避免开关代理 TUN、VPN 或虚拟机时把局域网 IP 顶掉 */
const VIRTUAL_IFACE_RE =
  /^(utun|tun|tap|bridge|awdl|llw|docker|br-|veth|vmnet|vboxnet|tailscale|wg|zt|lo|ap|p2p)|vethernet|virtual|loopback|hyper-v|wsl|vmware|virtualbox|zerotier|tailscale|clash|sing-box|mihomo/i

function getLanAddress(): string | null {
  const physical: Array<{ name: string; ip: string; score: number }> = []
  const fallback: string[] = []

  const isPrivate = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)

  for (const [name, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      const ip = info.address
      if (ip.startsWith('169.254.')) continue
      fallback.push(ip)
      if (VIRTUAL_IFACE_RE.test(name)) continue
      if (!isPrivate(ip)) continue

      // 优先物理主网卡（en0 / Wi-Fi / WLAN / 以太网）与 192.168.x.x 段，保证重启前后 IP 稳定
      let score = 0
      if (/^(en0|eth0|wlan0|wi-fi|wlan|ethernet|以太网)$/i.test(name)) score += 100
      else if (/^(en\d+|eth\d+|wlan\d+)$/i.test(name)) score += 60
      if (ip.startsWith('192.168.')) score += 30
      else if (ip.startsWith('10.')) score += 20
      else score += 10
      physical.push({ name, ip, score })
    }
  }

  if (physical.length > 0) {
    physical.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    return physical[0].ip
  }
  return fallback.find(isPrivate) ?? fallback[0] ?? null
}

function listen(preferred: number): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const next = http.createServer(handleRequest)
    const onError = (err: Error) => reject(err)
    next.once('error', onError)
    next.listen(preferred, '0.0.0.0', () => {
      next.removeListener('error', onError)
      resolve(next)
    })
  })
}

/** 开启服务。优先复用 pairing.json 记住的端口与令牌；仅在端口被占时顺延，最后再退回随机端口 */
export async function startLanTransfer(): Promise<LanStatus> {
  loadInbox()
  if (server) return status()
  const pair = loadPairing()
  token = pair.token

  const candidates = [pair.port]
  for (let i = 0; i <= PORT_FALLBACK_ATTEMPTS; i++) {
    const p = DEFAULT_LAN_PORT + i
    if (!candidates.includes(p)) candidates.push(p)
  }

  let next: http.Server | null = null
  for (const candidate of candidates) {
    try {
      next = await listen(candidate)
      break
    } catch {
      // 该端口被占用，顺延尝试下一个固定端口
    }
  }
  if (!next) {
    next = await listen(0)
  }

  // 运行期的 socket 错误不该把主进程带崩（没有监听者时 Node 会直接抛）
  next.on('error', () => {})
  server = next
  port = (next.address() as AddressInfo).port
  // 临时撞端口顺延（例如同时开正式版与开发版）不覆写 pairing.json，避免把首选固定端口冲掉
  return status()
}

/**
 * 只换令牌、不重启服务：旧二维码 / 旧收藏地址立刻失效，
 * 端口和已经连着的设备都不受影响（令牌只是 URL 前缀）。
 */
export function rotateLanToken(): LanStatus {
  const pair = loadPairing()
  pair.token = crypto.randomBytes(16).toString('hex')
  savePairing()
  token = pair.token
  return status()
}

/** 停止服务，并清空电脑发出去的列表（它只属于这一次会话） */
export function stopLanTransfer() {
  outbox = []
  // 收件箱在服务停掉后不会再有新条目进来：放掉内存里的列表与 id→文件名索引，
  // 下次打开工具再按需 loadInbox 从 inbox.json 读回（数据仍在盘上，零损失）。
  // 不释放的话，大文件条目的元数据 + 索引会跟着主进程常驻到退出。
  inbox = []
  inboxLoaded = false
  storedFileIndex.clear()
  if (!server) return
  server.close()
  server.closeAllConnections()
  server = null
  port = 0
  token = ''
}

export function status(): LanStatus {
  const lan = getLanAddress()
  return { running: !!server, url: server && lan ? `http://${lan}:${port}/u/${token}` : null }
}

export function setAutoCopy(on: boolean) {
  autoCopy = on
}

export function setInboxListener(listener: (event: InboxEvent) => void) {
  onInbox = listener
}

/* ---------------- 收件箱（手机 → 电脑） ---------------- */

export function listInbox(): InboxEntry[] {
  loadInbox()
  return inbox
}

export function readInboxThumb(id: string): string | null {
  const entry = inbox.find((item) => item.id === id && item.kind === 'file')
  if (!entry || entry.kind !== 'file' || !entry.mime.startsWith('image/')) return null
  const file = findStoredFile(id)
  if (!file) return null
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return null
  return image.resize({ width: 160, quality: 'good' }).toDataURL()
}

/**
 * 预览用的原图。
 *
 * 以前预览直接拿 160px 的缩略图去放大，糊是必然的。这里分两条路：
 * - Chromium 自己解得动的小图：原字节 base64 直出，主进程不解码
 *   （省掉主进程那份位图，渲染进程只解一次）。
 * - 超过预算或 Chromium 解不动的格式（HEIC 等）：主进程解码一次，
 *   长边超过 4096 / 像素超过 24MP 就缩一遍再编码，避免一张 100MP 的照片
 *   把渲染进程撑到几百 MB。
 */
const RAW_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'image/svg+xml',
])
const RAW_IMAGE_BUDGET = 6 * 1024 * 1024
const MAX_PREVIEW_EDGE = 4096
const MAX_PREVIEW_PIXELS = 24 * 1024 * 1024

export async function readInboxImage(id: string): Promise<LanImagePayload | null> {
  loadInbox()
  const entry = inbox.find((item) => item.id === id && item.kind === 'file')
  if (!entry || entry.kind !== 'file' || !entry.mime.startsWith('image/')) return null
  const file = findStoredFile(id)
  if (!file) return null
  const stat = await fs.promises.stat(file).catch(() => null)
  if (!stat?.isFile()) return null

  if (RAW_IMAGE_MIMES.has(entry.mime) && stat.size <= RAW_IMAGE_BUDGET) {
    const buffer = await fs.promises.readFile(file)
    return {
      dataUrl: `data:${entry.mime};base64,${buffer.toString('base64')}`,
      downscaled: false,
      width: 0,
      height: 0,
      bytes: buffer.length,
    }
  }

  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const ratio = Math.min(
    1,
    MAX_PREVIEW_EDGE / Math.max(1, width, height),
    Math.sqrt(MAX_PREVIEW_PIXELS / Math.max(1, width * height)),
  )
  const out =
    ratio < 1
      ? image.resize({ width: Math.round(width * ratio), height: Math.round(height * ratio), quality: 'good' })
      : image
  // 照片走 JPEG（PNG 会把一张 4K 图吹到几十 MB），带透明通道的格式保留 PNG
  const keepAlpha = entry.mime === 'image/png' || entry.mime === 'image/webp' || entry.mime === 'image/gif'
  const buffer = keepAlpha ? out.toPNG() : out.toJPEG(90)
  const mime = keepAlpha ? 'image/png' : 'image/jpeg'
  const size = out.getSize()
  return {
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
    downscaled: ratio < 1,
    width: size.width,
    height: size.height,
    bytes: buffer.length,
  }
}

function findStoredFile(id: string): string | null {
  const known = storedFileIndex.get(id)
  if (known) return path.join(filesDir(), known)
  // 索引缺这条（比如索引建立后外部又写了文件），补扫一次
  const names = loadStoredFileIndex()
  const match = names.find((name) => name.startsWith(`${id}.`) && !name.endsWith('.part'))
  return match ? path.join(filesDir(), match) : null
}

export async function copyInboxItem(id: string): Promise<boolean> {
  const entry = inbox.find((item) => item.id === id)
  if (!entry) return false
  if (entry.kind === 'text') {
    await clipboard.writeText(entry.text)
    return true
  }
  const file = findStoredFile(id)
  if (!file || !entry.mime.startsWith('image/')) return false
  return copyImageFile(file).catch(() => false)
}

export function revealInboxItem(id: string) {
  const file = findStoredFile(id)
  if (file) shell.showItemInFolder(file)
}

export function updateInboxText(id: string, text: string): InboxEntry | null {
  loadInbox()
  const value = String(text ?? '').trim()
  if (!value) return null
  const idx = inbox.findIndex((item) => item.id === id && item.kind === 'text')
  if (idx < 0) return null
  const prev = inbox[idx]
  if (prev.kind !== 'text') return null
  const updated: InboxEntry = { ...prev, text: value.slice(0, MAX_TEXT_CHARS), edited: true }
  inbox = [...inbox.slice(0, idx), updated, ...inbox.slice(idx + 1)]
  saveInbox()
  return updated
}

export function deleteInboxItem(id: string): boolean {
  const entry = inbox.find((item) => item.id === id)
  if (!entry) return false
  inbox = inbox.filter((item) => item.id !== id)
  removeInboxFiles([entry])
  saveInbox()
  return true
}

export function clearInbox() {
  const removed = inbox
  inbox = []
  removeInboxFiles(removed)
  saveInbox()
}

/* ---------------- 发件箱（电脑 → 手机） ---------------- */

export function listOutbox(): OutboxEntry[] {
  return outbox
}

/** 发件箱上限：没有它连续拖入文件/粘贴文本会让列表无限增长 */
const OUTBOX_MAX = 200

export function addOutboxFiles(paths: string[]): OutboxEntry[] {
  const now = Date.now()
  for (const filePath of paths) {
    if (typeof filePath !== 'string' || !filePath) continue
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      outbox = [{ kind: 'file', id: newId(), name: path.basename(filePath), size: stat.size, path: filePath, addedAt: now }, ...outbox]
    } catch {
      // 文件已经不在了，跳过
    }
  }
  if (outbox.length > OUTBOX_MAX) outbox = outbox.slice(0, OUTBOX_MAX)
  return outbox
}

export function addOutboxText(text: string): OutboxEntry[] {
  const value = String(text ?? '')
  if (!value.trim()) return outbox
  outbox = [{ kind: 'text', id: newId(), text: value.slice(0, MAX_TEXT_CHARS), addedAt: Date.now() }, ...outbox]
  if (outbox.length > OUTBOX_MAX) outbox = outbox.slice(0, OUTBOX_MAX)
  return outbox
}

export function updateOutboxText(id: string, text: string): OutboxEntry[] {
  const value = String(text ?? '').trim()
  if (!value) return outbox
  outbox = outbox.map((item) =>
    item.id === id && item.kind === 'text'
      ? { ...item, text: value.slice(0, MAX_TEXT_CHARS), edited: true }
      : item,
  )
  return outbox
}

export function removeOutbox(id: string): OutboxEntry[] {
  outbox = outbox.filter((item) => item.id !== id)
  return outbox
}

export function clearOutbox(): OutboxEntry[] {
  outbox = []
  return outbox
}
