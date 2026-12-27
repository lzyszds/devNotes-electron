/*
 * devNotes 侧的局域网剪贴板补充通道。
 *
 * Deskflow 原生剪贴板始终保留开启，因为局域网部署的子机只运行 deskflow-core，
 * 不会启动 devNotes 的 HTTP 服务。这里额外传递标准 UTF-8 文本、PNG 图片和文件，
 * 供两端都运行 devNotes 时使用，也兼容 Deskflow 原生图片格式不理想的场景。
 */
import crypto from 'crypto'
import fs from 'fs'
import http, { type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'http'
import path from 'path'
import { fileURLToPath } from 'url'
import { app, ClipboardItem, clipboard, nativeImage } from 'electron'
import { writeFileToClipboard } from '../pasteToApp'
import type { DeskflowCoreConfig, DeskflowLogEntry, DeskflowPeerSlot } from './types'

const DEFAULT_SYNC_PORT = 24803
const SYNC_PORT_SCAN_LIMIT = 12
const POLL_INTERVAL_MS = 450
const HEARTBEAT_INTERVAL_MS = 8000
const PEER_TTL_MS = 60_000
const REQUEST_TIMEOUT_MS = 5000
const FILE_REQUEST_TIMEOUT_MS = 60_000
const MIN_MAX_BYTES = 20 * 1024 * 1024
const MAX_FILE_BYTES = 100 * 1024 * 1024
const FILE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const SUPPRESS_AFTER_APPLY_MS = 1500
const REASSERT_DELAYS_MS = [80, 350, 1000, 2500]
const SYNC_HEADER = 'x-devnotes-clip-sync'

type LogFn = (level: DeskflowLogEntry['level'], text: string) => void

interface SyncPeer {
  name: string
  ip: string
  port: number
  lastSeen: number
}

interface Snapshot {
  kind: 'text' | 'image' | 'file'
  hash: string
  payload?: Buffer
  filePath?: string
  fileName?: string
  fileSize?: number
}

let server: HttpServer | null = null
let actualPort = DEFAULT_SYNC_PORT
let pollTimer: ReturnType<typeof setInterval> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let currentConfig: DeskflowCoreConfig | null = null
let remoteSyncPort: number | null = null
let logFn: LogFn = () => undefined
let active = false

/** 记录已登记的对端（key = ip），避免重复推给同一台机器 */
const registeredPeers = new Map<string, SyncPeer>()

/** 最近一次已观察/已发送的本机剪贴板 hash，防止重复推送 */
let lastObservedHash = ''
/** 最近一次刚从对端写入本机的 hash，与 suppressUntil 配合防止回环 */
let lastAppliedHash = ''
let suppressUntil = 0
let clipboardWriteGeneration = 0
let polling = false

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return ''
  // Node 在双栈监听下会把 IPv4 地址报成 ::ffff:192.168.1.10
  return raw.replace(/^::ffff:/i, '').trim()
}

function isLocalLoopback(ip: string): boolean {
  return !ip || ip === '127.0.0.1' || ip === '::1' || ip === 'localhost'
}

function maxBytesOf(config: DeskflowCoreConfig | null): number {
  const configured = Math.max(0, Math.round(config?.clipboardSizeKb || 0)) * 1024
  return Math.max(MIN_MAX_BYTES, configured)
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isImageType(type: string): boolean {
  return type.startsWith('image/') ||
    (type.includes('osclipboard') && /tiff|png|jpe?g|image/i.test(type))
}

function decodeFileUrl(raw: string): string | null {
  try {
    if (!raw.startsWith('file://')) return null
    const filePath = fileURLToPath(raw)
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile() ? filePath : null
  } catch {
    return null
  }
}

async function readClipboardSnapshot(): Promise<Snapshot | null> {
  try {
    const items = await clipboard.read()

    for (const item of items) {
      if (item.types.includes('electron application/bookmark')) {
        const bookmark = await item.getType('electron application/bookmark') as { url?: string }
        const filePath = decodeFileUrl(String(bookmark?.url || ''))
        if (filePath) {
          const stat = fs.statSync(filePath)
          return {
            kind: 'file',
            hash: `file:${filePath}:${stat.size}:${Math.round(stat.mtimeMs)}`,
            filePath,
            fileName: path.basename(filePath),
            fileSize: stat.size,
          }
        }
      }

      const windowsFileType = item.types.find((type) => /FileNameW|FileName/i.test(type))
      if (windowsFileType) {
        const filePayload = await item.getType(windowsFileType)
        if (!(filePayload instanceof Blob)) continue
        const raw = Buffer.from(await filePayload.arrayBuffer())
        const filePath = raw.toString('utf16le').split('\0')[0]?.trim()
        if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const stat = fs.statSync(filePath)
          return {
            kind: 'file',
            hash: `file:${filePath}:${stat.size}:${Math.round(stat.mtimeMs)}`,
            filePath,
            fileName: path.basename(filePath),
            fileSize: stat.size,
          }
        }
      }
    }

    for (const item of items) {
      const imageType = item.types.find(isImageType)
      if (!imageType) continue
      const imagePayload = await item.getType(imageType)
      if (!(imagePayload instanceof Blob)) continue
      const raw = Buffer.from(await imagePayload.arrayBuffer())
      const image = nativeImage.createFromBuffer(raw)
      if (image.isEmpty()) continue
      const png = image.toPNG()
      if (png.length > 0) {
        return {
          kind: 'image',
          hash: `image:${sha256(png)}`,
          payload: png,
        }
      }
    }

    const text = await clipboard.readText()
    if (text) {
      const buf = Buffer.from(text, 'utf8')
      return {
        kind: 'text',
        hash: `text:${sha256(buf)}`,
        payload: buf,
      }
    }
  } catch {
    /* 剪贴板偶发被系统占用时下一轮重试即可 */
  }
  return null
}

function fileCacheDir(): string {
  const dir = path.join(app.getPath('userData'), 'deskflow-clipboard-files')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function cleanupOldCachedFiles(): void {
  try {
    const dir = fileCacheDir()
    const cutoff = Date.now() - FILE_CACHE_TTL_MS
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry)
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full)
      } catch {
        /* 单个文件删除失败跳过 */
      }
    }
  } catch {
    /* 清理失败不影响启动 */
  }
}

function safeFileName(raw: string): string {
  const base = path.basename(raw || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  return base || 'file'
}

function readRequestBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let total = 0
    let done = false
    const finish = (value: Buffer | null) => {
      if (done) return
      done = true
      resolve(value)
    }
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > limit) {
        req.destroy()
        finish(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => finish(Buffer.concat(chunks)))
    req.on('error', () => finish(null))
  })
}

function recordPeer(name: string, ip: string, port: number): void {
  const cleanIp = normalizeIp(ip)
  if (isLocalLoopback(cleanIp)) return
  const cleanPort = Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_SYNC_PORT
  registeredPeers.set(cleanIp, {
    name: name.trim() || cleanIp,
    ip: cleanIp,
    port: cleanPort,
    lastSeen: Date.now(),
  })
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const cfg = currentConfig
  const url = (req.url || '').split('?')[0]
  const remoteIp = normalizeIp(req.socket.remoteAddress)

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method not allowed' })
    return
  }

  if (req.headers[SYNC_HEADER] !== '1') {
    sendJson(res, 403, { ok: false, error: 'missing sync header' })
    return
  }

  if (url === '/hello') {
    void readRequestBody(req, 16 * 1024).then((raw) => {
      try {
        const data = raw ? (JSON.parse(raw.toString('utf8')) as { name?: string; port?: number }) : {}
        recordPeer(String(data.name || ''), remoteIp, Number(data.port || DEFAULT_SYNC_PORT))
      } catch {
        recordPeer('', remoteIp, DEFAULT_SYNC_PORT)
      }
      sendJson(res, 200, { ok: true, name: cfg?.computerName || '', port: actualPort })
    })
    return
  }

  if (url === '/push') {
    if (!cfg?.enableClipboard) {
      sendJson(res, 200, { ok: false, ignored: 'disabled' })
      return
    }
    const contentType = String(req.headers['content-type'] || '')
    const senderName = String(req.headers['x-sender-name'] || remoteIp || '对端')
    const senderPort = Number(req.headers['x-sender-port'] || DEFAULT_SYNC_PORT)
    recordPeer(senderName, remoteIp, senderPort)

    const isFile = contentType.startsWith('application/octet-stream')
    const limit = isFile ? MAX_FILE_BYTES : maxBytesOf(cfg)
    void readRequestBody(req, limit).then(async (body) => {
      if (!body || body.length === 0) {
        sendJson(res, 413, { ok: false, error: 'body empty or too large' })
        return
      }
      try {
        if (isFile) {
          const incomingName = safeFileName(decodeURIComponentSafe(String(req.headers['x-file-name'] || 'file')))
          const contentHash = sha256(body)
          const hash = `file-content:${contentHash}`
          if (hash === lastAppliedHash) {
            sendJson(res, 200, { ok: true, dedup: true })
            return
          }
          const targetPath = path.join(fileCacheDir(), `${contentHash.slice(0, 8)}-${incomingName}`)
          await fs.promises.writeFile(targetPath, body)
          const stat = await fs.promises.stat(targetPath)
          const localHash = `file:${targetPath}:${stat.size}:${Math.round(stat.mtimeMs)}`
          lastAppliedHash = hash
          lastObservedHash = localHash
          suppressUntil = Date.now() + SUPPRESS_AFTER_APPLY_MS
          const generation = ++clipboardWriteGeneration
          const writeFile = async () => {
            const ok = await writeFileToClipboard(targetPath)
            if (!ok) throw new Error('write file clipboard failed')
          }
          try {
            await writeFile()
          } catch {
            logFn('warn', `写入对端文件到剪贴板失败：${incomingName}`)
            sendJson(res, 500, { ok: false, error: 'write file clipboard failed' })
            return
          }
          scheduleClipboardReassertion(writeFile, generation)
          logFn('info', `已接收 ${decodeURIComponentSafe(senderName)} 的文件 ${incomingName}（${formatSize(body.length)}）`)
          sendJson(res, 200, { ok: true })
          return
        }

        if (contentType.startsWith('image/png')) {
          const hash = `image:${sha256(body)}`
          if (hash === lastObservedHash || hash === lastAppliedHash) {
            sendJson(res, 200, { ok: true, dedup: true })
            return
          }
          const img = nativeImage.createFromBuffer(body)
          if (img.isEmpty()) {
            sendJson(res, 400, { ok: false, error: 'invalid png' })
            return
          }
          // 先记 hash 再写入，避免紧接着的轮询把刚收到的图片重新推回发送端
          lastAppliedHash = hash
          lastObservedHash = hash
          suppressUntil = Date.now() + SUPPRESS_AFTER_APPLY_MS
          const generation = ++clipboardWriteGeneration
          const png = img.toPNG()
          const writeImage = async () => {
            await clipboard.write([
              new ClipboardItem({
                'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }),
              }),
            ])
          }
          await writeImage()
          scheduleClipboardReassertion(writeImage, generation)
          logFn('info', `已接收 ${decodeURIComponentSafe(senderName)} 的剪贴板图片（${formatSize(body.length)}）`)
          sendJson(res, 200, { ok: true })
          return
        }

        if (contentType.startsWith('text/plain')) {
          const hash = `text:${sha256(body)}`
          if (hash === lastObservedHash || hash === lastAppliedHash) {
            sendJson(res, 200, { ok: true, dedup: true })
            return
          }
          const text = body.toString('utf8')
          lastAppliedHash = hash
          lastObservedHash = hash
          suppressUntil = Date.now() + SUPPRESS_AFTER_APPLY_MS
          clipboard.writeText(text)
          logFn('info', `已接收 ${decodeURIComponentSafe(senderName)} 的剪贴板文本（${text.length} 字）`)
          sendJson(res, 200, { ok: true })
          return
        }

        sendJson(res, 415, { ok: false, error: 'unsupported content type' })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logFn('warn', `写入对端剪贴板失败：${msg}`)
        sendJson(res, 500, { ok: false, error: msg })
      }
    })
    return
  }

  sendJson(res, 404, { ok: false, error: 'not found' })
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function scheduleClipboardReassertion(
  write: () => Promise<void>,
  generation: number,
): void {
  for (const delay of REASSERT_DELAYS_MS) {
    setTimeout(() => {
      if (!active || generation !== clipboardWriteGeneration) return
      void write().catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        logFn('debug', `剪贴板内容重写失败：${message}`)
      })
    }, delay)
  }
}

function peerIp(peer: DeskflowPeerSlot): string {
  return normalizeIp((peer.aliases || []).find((alias) => !isLocalLoopback(normalizeIp(alias))))
}

function targetPeers(): SyncPeer[] {
  const cfg = currentConfig
  if (!cfg) return []
  const now = Date.now()
  const byIp = new Map<string, SyncPeer>()

  // 1. 被控端直接向主机 remoteHost 推送
  if (cfg.role === 'client') {
    const host = normalizeIp(cfg.remoteHost)
    if (!isLocalLoopback(host)) {
      byIp.set(host, { name: host, ip: host, port: remoteSyncPort || DEFAULT_SYNC_PORT, lastSeen: now })
    }
  }

  // 2. 已通过 /hello 或 /push 登记的活跃对端（带真实监听端口）
  for (const [ip, peer] of registeredPeers.entries()) {
    if (now - peer.lastSeen > PEER_TTL_MS && cfg.role === 'server') {
      registeredPeers.delete(ip)
      continue
    }
    byIp.set(ip, peer)
  }

  // 3. 主机配置里的 IP 保存在 aliases 中，客户端尚未发心跳时也能推送
  if (cfg.role === 'server') {
    for (const peer of cfg.peers) {
      const ip = peerIp(peer)
      if (!ip || byIp.has(ip)) continue
      byIp.set(ip, { name: peer.name || ip, ip, port: DEFAULT_SYNC_PORT, lastSeen: now })
    }
  }

  return [...byIp.values()]
}

async function postHelloToHost(): Promise<void> {
  const cfg = currentConfig
  if (!active || !cfg || cfg.role !== 'client' || !cfg.enableClipboard) return
  const host = normalizeIp(cfg.remoteHost)
  if (isLocalLoopback(host)) return
  const body = JSON.stringify({ name: cfg.computerName, port: actualPort })
  for (let port = DEFAULT_SYNC_PORT; port < DEFAULT_SYNC_PORT + SYNC_PORT_SCAN_LIMIT; port += 1) {
    try {
      const res = await fetch(`http://${host}:${port}/hello`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          [SYNC_HEADER]: '1',
        },
        body,
        signal: AbortSignal.timeout(1000),
      })
      if (res.ok) {
        remoteSyncPort = port
        return
      }
    } catch {
      /* 主机还没起或端口暂不可达，继续探测候选端口 */
    }
  }
}

async function pushSnapshotToPeer(peer: SyncPeer, snap: Snapshot, payload: Buffer): Promise<void> {
  const cfg = currentConfig
  if (!cfg) return
  const url = `http://${peer.ip}:${peer.port}/push`
  const contentType =
    snap.kind === 'file'
      ? 'application/octet-stream'
      : snap.kind === 'image'
        ? 'image/png'
        : 'text/plain; charset=utf-8'
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    [SYNC_HEADER]: '1',
    'x-clip-hash': snap.hash,
    'x-sender-name': encodeURIComponent(cfg.computerName),
    'x-sender-port': String(actualPort),
  }
  if (snap.kind === 'file') {
    headers['x-file-name'] = encodeURIComponent(snap.fileName || 'file')
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: new Uint8Array(payload),
      signal: AbortSignal.timeout(snap.kind === 'file' ? FILE_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS),
    })
    if (res.ok) {
      const label =
        snap.kind === 'file'
          ? `文件 ${snap.fileName || 'file'}（${formatSize(payload.length)}）`
          : snap.kind === 'image'
            ? `图片 ${formatSize(payload.length)}`
            : `文本 ${payload.toString('utf8').length} 字`
      logFn('info', `剪贴板已同步到 ${peer.name}（${label}）`)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logFn('debug', `剪贴板同步到 ${peer.name} 失败：${message}`)
  }
}

async function tickPoll(): Promise<void> {
  if (!active || polling || !currentConfig?.enableClipboard) return
  if (Date.now() < suppressUntil) return
  polling = true
  try {
    const snap = await readClipboardSnapshot()
    if (!snap) return
    if (snap.hash === lastObservedHash) return
    if (snap.hash === lastAppliedHash) {
      lastObservedHash = snap.hash
      return
    }
    lastObservedHash = snap.hash

    if (snap.kind === 'file' && snap.filePath) {
      const size = snap.fileSize ?? 0
      if (size > MAX_FILE_BYTES) {
        logFn('warn', `剪贴板文件 ${snap.fileName || ''} 超过同步上限（${formatSize(size)} > ${formatSize(MAX_FILE_BYTES)}），已跳过`)
        return
      }
      const peers = targetPeers()
      if (peers.length === 0) return
      void fs.promises
        .readFile(snap.filePath)
        .then((buf) => {
          for (const peer of peers) {
            void pushSnapshotToPeer(peer, snap, buf)
          }
        })
        .catch(() => {
          /* 文件在读取前被移动或权限不足 */
        })
      return
    }

    const payload = snap.payload
    if (!payload) return
    const limit = maxBytesOf(currentConfig)
    if (payload.length > limit) {
      logFn('warn', `剪贴板${snap.kind === 'image' ? '图片' : '文本'}超过同步上限（${formatSize(payload.length)} > ${formatSize(limit)}），已跳过`)
      return
    }
    const peers = targetPeers()
    if (peers.length === 0) return
    for (const peer of peers) {
      void pushSnapshotToPeer(peer, snap, payload)
    }
  } finally {
    polling = false
  }
}

function startServer(): Promise<number> {
  if (server) return Promise.resolve(actualPort)
  return new Promise((resolve) => {
    const srv = http.createServer(handleRequest)
    let nextPort = DEFAULT_SYNC_PORT
    const tryListen = (port: number) => {
      nextPort = port + 1
      srv.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && port < DEFAULT_SYNC_PORT + SYNC_PORT_SCAN_LIMIT - 1) {
          tryListen(nextPort)
          return
        }
        // 所有固定候选端口都被占用时仍退让到系统端口，避免阻断键鼠共享；
        // 正常情况下客户端会在候选端口范围内找到主机。
        if (err.code === 'EADDRINUSE') {
          tryListen(0)
          return
        }
        resolve(DEFAULT_SYNC_PORT)
      })
      srv.listen(port, '0.0.0.0', () => {
        const addr = srv.address()
        actualPort = typeof addr === 'object' && addr ? addr.port : DEFAULT_SYNC_PORT
        server = srv
        resolve(actualPort)
      })
    }
    tryListen(DEFAULT_SYNC_PORT)
  })
}

export async function startClipboardSync(config: DeskflowCoreConfig, onLog?: LogFn): Promise<void> {
  currentConfig = config
  if (onLog) logFn = onLog
  if (!config.enableClipboard) {
    await stopClipboardSync()
    return
  }

  cleanupOldCachedFiles()

  // 启动瞬间记录当前剪贴板为基线，避免刚开共享就把旧内容推到对端
  const initial = await readClipboardSnapshot()
  lastObservedHash = initial?.hash ?? ''
  lastAppliedHash = ''
  suppressUntil = 0
  remoteSyncPort = null
  active = true

  const port = await startServer()
  if (!pollTimer) {
    pollTimer = setInterval(tickPoll, POLL_INTERVAL_MS)
  }
  if (config.role === 'client') {
    void postHelloToHost()
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => void postHelloToHost(), HEARTBEAT_INTERVAL_MS)
    }
  } else if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  logFn('info', `已启用 devNotes 局域网剪贴板同步（端口 ${port}，支持文本 / 图片 / 文件）`)
}

export function updateClipboardSyncConfig(config: DeskflowCoreConfig): void {
  const wasEnabled = Boolean(currentConfig?.enableClipboard)
  currentConfig = config
  if (!config.enableClipboard && active) {
    void stopClipboardSync()
    return
  }
  if (config.enableClipboard && !wasEnabled && !active) {
    void startClipboardSync(config, logFn)
  }
}

export async function stopClipboardSync(): Promise<void> {
  active = false
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  registeredPeers.clear()
  remoteSyncPort = null
  clipboardWriteGeneration += 1
  if (server) {
    const srv = server
    server = null
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
}
