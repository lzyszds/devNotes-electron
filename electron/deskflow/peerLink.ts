/*
 * 键鼠共享 TCP 控制通道（端口 24801）与设备配对、HMAC 鉴权、心跳保活。
 *
 * 架构职责：
 * 1. 配对阶段（未信任）：使用 X25519 ECDH 密钥协商 + 8 位短指纹人工确认，共享密钥不经网络明文传输，
 *    落盘时优先走 Electron safeStorage（macOS Keychain / Windows DPAPI），不可用时退回本地 0600 密钥加密；
 * 2. 已配对通信：所有控制消息（hello / claim-host / release-host / status / heartbeat / ack）均带
 *    时间戳 + 随机 nonce + HMAC-SHA256 签名，未配对设备或签名校验失败直接拒绝并断开；
 * 3. 保活与在线态：每 3 秒发一次 heartbeat，超过 10 秒无响应标记离线，替代旧版每 3 秒轮询 ps / sc query。
 */
import { safeStorage } from 'electron'
import crypto from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net, { type Server as TcpServer, type Socket as TcpSocket } from 'node:net'
import path from 'node:path'
import type Store from 'electron-store'
import { deskflowDir, pushLog } from './core'
import { getDiscoveredPeerById, getLocalIpv4List, probeReachableIp } from './discovery'
import type {
  DeskflowDiscoveredPeer,
  DeskflowIncomingPairRequest,
  DeskflowOutgoingPairState,
  DeskflowPairedDevice,
  DeskflowSessionMode,
} from './types'

export const CTRL_PORT = 24801
const MAX_LINE_BYTES = 256 * 1024
const HEARTBEAT_INTERVAL_MS = 3000
const OFFLINE_TIMEOUT_MS = 10000
const PAIR_TIMEOUT_MS = 60000
const RECONNECT_COOLDOWN_MS = 6000
const CLOCK_SKEW_LIMIT_MS = 60000
const SECRETS_STORE_KEY = 'deskflow:pair-secrets.v1'

export type ControlMessageType =
  | 'hello'
  | 'claim-host'
  | 'release-host'
  | 'status'
  | 'heartbeat'
  | 'ack'

export interface SignedControlEnvelope {
  type: ControlMessageType
  msgId: string
  fromId: string
  ts: number
  nonce: string
  payload: Record<string, unknown>
  sig: string
}

export interface LocalLinkContext {
  deviceId: string
  computerName: string
  screenName: string
  ctrlPort: number
  dataPort: number
  mode: DeskflowSessionMode
  pairedDevices: DeskflowPairedDevice[]
}

export interface PeerLinkCallbacks {
  getContext: () => LocalLinkContext
  onPaired: (device: {
    id: string
    name: string
    screenName: string
    platform: string
    ip: string
    ctrlPort: number
    dataPort: number
    fingerprint: string
  }) => void
  onControlMessage: (
    msg: SignedControlEnvelope,
    remoteIp: string,
    reply: (payload: Record<string, unknown>) => void,
  ) => void
  onPeerOnline?: (peerId: string) => void
  onStateChanged: () => void
  onNotice: (level: 'info' | 'warn' | 'error', message: string) => void
}

interface PendingIncomingPair {
  info: DeskflowIncomingPairRequest
  pubKeyBase64: string
  ctrlPort: number
  dataPort: number
  socket: TcpSocket
  timer: NodeJS.Timeout
}

interface PeerConnection {
  peerId: string
  socket: TcpSocket | null
  ip: string
  online: boolean
  mode: DeskflowSessionMode
  lastHeartbeatAt: number | null
  lastReconnectAttemptAt: number
}

interface PendingAck {
  resolve: (payload: Record<string, unknown>) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

let storeRef: Store | null = null
let callbacksRef: PeerLinkCallbacks | null = null
let tcpServer: TcpServer | null = null
let ctrlListening = false
let heartbeatTimer: NodeJS.Timeout | null = null

const secretsCache = new Map<string, Buffer>()
const peerConns = new Map<string, PeerConnection>()
const incomingPairs = new Map<string, PendingIncomingPair>()
const pendingAcks = new Map<string, PendingAck>()
let outgoingPair: DeskflowOutgoingPairState | null = null

/* ---------------- 共享密钥加密存储 ---------------- */

function machineKeyPath(): string {
  return path.join(deskflowDir(), '.pair-machine.key')
}

function ensureMachineKey(): Buffer {
  const keyPath = machineKeyPath()
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath)
    if (raw.length === 32) return raw
  }
  const key = crypto.randomBytes(32)
  mkdirSync(path.dirname(keyPath), { recursive: true })
  writeFileSync(keyPath, key, { mode: 0o600 })
  return key
}

function encryptSecret(secretHex: string): string {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return `safe:${safeStorage.encryptString(secretHex).toString('base64')}`
    }
  } catch {
    /* safeStorage 不可用时退回本机随机密钥 AES-256-GCM */
  }
  const key = ensureMachineKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(secretHex, 'utf8'), cipher.final()])
  return `aes:${Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64')}`
}

function decryptSecret(encoded: string): Buffer | null {
  try {
    if (encoded.startsWith('safe:')) {
      if (!safeStorage.isEncryptionAvailable()) return null
      const hex = safeStorage.decryptString(Buffer.from(encoded.slice(5), 'base64'))
      return Buffer.from(hex, 'hex')
    }
    if (encoded.startsWith('aes:')) {
      const raw = Buffer.from(encoded.slice(4), 'base64')
      if (raw.length < 28) return null
      const key = ensureMachineKey()
      const iv = raw.subarray(0, 12)
      const tag = raw.subarray(12, 28)
      const body = raw.subarray(28)
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      const hex = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      return Buffer.from(hex, 'hex')
    }
  } catch {
    return null
  }
  return null
}

function loadAllSecrets(): void {
  secretsCache.clear()
  if (!storeRef) return
  const saved = storeRef.get(SECRETS_STORE_KEY) as Record<string, string> | undefined
  if (!saved || typeof saved !== 'object') return
  for (const [peerId, encoded] of Object.entries(saved)) {
    if (typeof encoded !== 'string') continue
    const buf = decryptSecret(encoded)
    if (buf && buf.length === 32) {
      secretsCache.set(peerId, buf)
    }
  }
}

function savePeerSecret(peerId: string, secret: Buffer): void {
  secretsCache.set(peerId, secret)
  if (!storeRef) return
  const prev = (storeRef.get(SECRETS_STORE_KEY) as Record<string, string> | undefined) || {}
  storeRef.set(SECRETS_STORE_KEY, {
    ...prev,
    [peerId]: encryptSecret(secret.toString('hex')),
  })
}

export function deletePeerSecret(peerId: string): void {
  secretsCache.delete(peerId)
  if (storeRef) {
    const prev = (storeRef.get(SECRETS_STORE_KEY) as Record<string, string> | undefined) || {}
    if (peerId in prev) {
      const next = { ...prev }
      delete next[peerId]
      storeRef.set(SECRETS_STORE_KEY, next)
    }
  }
  const conn = peerConns.get(peerId)
  if (conn) {
    conn.socket?.destroy()
    peerConns.delete(peerId)
  }
  callbacksRef?.onStateChanged()
}

export function hasPeerSecret(peerId: string): boolean {
  return secretsCache.has(peerId)
}

/* ---------------- X25519 密钥派生与 HMAC 签名 ---------------- */

function computeFingerprint(pubKeyBase64: string): string {
  const hex = crypto.createHash('sha256').update(pubKeyBase64, 'utf8').digest('hex').toUpperCase()
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`
}

function deriveSharedSecret(privateKey: crypto.KeyObject, peerPubKeyBase64: string): Buffer {
  const peerPublicKey = crypto.createPublicKey({
    key: Buffer.from(peerPubKeyBase64, 'base64'),
    format: 'der',
    type: 'spki',
  })
  const rawDh = crypto.diffieHellman({ privateKey, publicKey: peerPublicKey })
  const derived = crypto.hkdfSync(
    'sha256',
    rawDh,
    Buffer.from('devnotes-deskflow-pair-v1', 'utf8'),
    Buffer.from('ctrl-hmac-key', 'utf8'),
    32,
  )
  return Buffer.from(derived)
}

function canonicalPayload(
  type: string,
  msgId: string,
  fromId: string,
  ts: number,
  nonce: string,
  payload: Record<string, unknown>,
): string {
  return `${type}|${msgId}|${fromId}|${ts}|${nonce}|${JSON.stringify(payload ?? {})}`
}

function signEnvelope(
  secret: Buffer,
  fromId: string,
  type: ControlMessageType,
  payload: Record<string, unknown>,
  msgId = crypto.randomUUID(),
): SignedControlEnvelope {
  const ts = Date.now()
  const nonce = crypto.randomBytes(8).toString('hex')
  const canonical = canonicalPayload(type, msgId, fromId, ts, nonce, payload)
  const sig = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
  return { type, msgId, fromId, ts, nonce, payload, sig }
}

function verifyEnvelope(msg: SignedControlEnvelope): boolean {
  if (!msg || typeof msg !== 'object') return false
  if (!msg.fromId || !msg.type || !msg.sig || typeof msg.ts !== 'number') return false
  if (Math.abs(Date.now() - msg.ts) > CLOCK_SKEW_LIMIT_MS) return false
  const secret = secretsCache.get(msg.fromId)
  if (!secret) return false
  const canonical = canonicalPayload(
    msg.type,
    String(msg.msgId || ''),
    msg.fromId,
    msg.ts,
    String(msg.nonce || ''),
    (msg.payload && typeof msg.payload === 'object' ? msg.payload : {}) as Record<string, unknown>,
  )
  const expected = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
  const actualBuf = Buffer.from(msg.sig, 'utf8')
  const expectedBuf = Buffer.from(expected, 'utf8')
  if (actualBuf.length !== expectedBuf.length) return false
  return crypto.timingSafeEqual(actualBuf, expectedBuf)
}

/* ---------------- 帧收发辅助 ---------------- */

function normalizeIp(raw: string | undefined): string {
  if (!raw) return ''
  return raw.replace(/^::ffff:/i, '').trim()
}

function writeJsonLine(socket: TcpSocket, obj: unknown): boolean {
  if (socket.destroyed || !socket.writable) return false
  try {
    socket.write(`${JSON.stringify(obj)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

function attachLineReader(socket: TcpSocket, onLine: (raw: string) => void): void {
  let buf = ''
  socket.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8')
    if (buf.length > MAX_LINE_BYTES) {
      socket.destroy()
      return
    }
    let idx = buf.indexOf('\n')
    while (idx >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (line) onLine(line)
      idx = buf.indexOf('\n')
    }
  })
}

/* ---------------- 连接绑定与消息分发 ---------------- */

function getOrCreateConn(peerId: string, ip: string): PeerConnection {
  let conn = peerConns.get(peerId)
  if (!conn) {
    conn = {
      peerId,
      socket: null,
      ip,
      online: false,
      mode: 'idle',
      lastHeartbeatAt: null,
      lastReconnectAttemptAt: 0,
    }
    peerConns.set(peerId, conn)
  } else if (ip) {
    conn.ip = ip
  }
  return conn
}

function bindPeerSocket(peerId: string, ip: string, socket: TcpSocket): PeerConnection {
  const conn = getOrCreateConn(peerId, ip)
  if (conn.socket && conn.socket !== socket && !conn.socket.destroyed) {
    conn.socket.destroy()
  }
  conn.socket = socket
  conn.ip = ip || conn.ip
  const wasOnline = conn.online
  conn.online = true
  conn.lastHeartbeatAt = Date.now()

  socket.once('close', () => {
    if (conn.socket === socket) {
      conn.socket = null
    }
  })

  if (!wasOnline) {
    callbacksRef?.onStateChanged()
    callbacksRef?.onPeerOnline?.(peerId)
  }
  return conn
}

function handleSignedMessage(msg: SignedControlEnvelope, socket: TcpSocket, remoteIp: string): void {
  if (!verifyEnvelope(msg)) {
    pushLog('warn', `拒绝未授权或签名无效的控制消息（来自 ${remoteIp || msg.fromId || '未知'}）`)
    socket.destroy()
    return
  }

  const conn = bindPeerSocket(msg.fromId, remoteIp, socket)
  conn.lastHeartbeatAt = Date.now()
  if (typeof msg.payload?.mode === 'string') {
    const m = msg.payload.mode
    if (m === 'idle' || m === 'hosting' || m === 'controlled') {
      if (conn.mode !== m) {
        conn.mode = m
        callbacksRef?.onStateChanged()
      }
    }
  }

  // 处理 ack 回调
  if (msg.type === 'ack') {
    const replyTo = String(msg.payload?.replyTo || '')
    const pending = pendingAcks.get(replyTo)
    if (pending) {
      clearTimeout(pending.timer)
      pendingAcks.delete(replyTo)
      pending.resolve(msg.payload)
    }
    return
  }

  if (msg.type === 'heartbeat' || msg.type === 'hello') {
    const ctx = callbacksRef?.getContext()
    const secret = secretsCache.get(msg.fromId)
    if (ctx && secret && msg.type === 'hello') {
      const ack = signEnvelope(secret, ctx.deviceId, 'ack', {
        replyTo: msg.msgId,
        ok: true,
        mode: ctx.mode,
      })
      writeJsonLine(socket, ack)
    }
    return
  }

  // 交给 coordinator 处理 claim-host / release-host / status
  callbacksRef?.onControlMessage(msg, remoteIp, (replyPayload) => {
    const ctx = callbacksRef?.getContext()
    const secret = secretsCache.get(msg.fromId)
    if (!ctx || !secret) return
    const ack = signEnvelope(secret, ctx.deviceId, 'ack', {
      replyTo: msg.msgId,
      ...replyPayload,
    })
    writeJsonLine(socket, ack)
  })
}

function handleIncomingPairRequest(data: Record<string, unknown>, socket: TcpSocket, remoteIp: string): void {
  const ctx = callbacksRef?.getContext()
  if (!ctx) {
    socket.destroy()
    return
  }
  const requestId = String(data.requestId || crypto.randomUUID())
  const fromId = String(data.fromId || '')
  const fromName = String(data.fromName || remoteIp || '未知设备')
  const fromScreenName = String(data.fromScreenName || fromName)
  const platform = String(data.platform || 'unknown')
  const pubKeyBase64 = String(data.pubKey || '')
  const ctrlPort = Number(data.ctrlPort) || CTRL_PORT
  const dataPort = Number(data.dataPort) || 24800

  if (!fromId || !pubKeyBase64 || fromId === ctx.deviceId) {
    socket.destroy()
    return
  }

  const fingerprint = computeFingerprint(pubKeyBase64)

  // 同一设备重复发起时覆盖旧请求
  for (const [oldId, item] of incomingPairs.entries()) {
    if (item.info.fromId === fromId) {
      clearTimeout(item.timer)
      item.socket.destroy()
      incomingPairs.delete(oldId)
    }
  }

  const timer = setTimeout(() => {
    const item = incomingPairs.get(requestId)
    if (!item) return
    incomingPairs.delete(requestId)
    writeJsonLine(item.socket, { type: 'pair-reject', requestId, reason: '等待确认超时' })
    item.socket.end()
    callbacksRef?.onStateChanged()
  }, PAIR_TIMEOUT_MS)

  const info: DeskflowIncomingPairRequest = {
    requestId,
    fromId,
    fromName,
    fromScreenName,
    fromIp: remoteIp,
    platform,
    fingerprint,
    receivedAt: Date.now(),
  }

  incomingPairs.set(requestId, {
    info,
    pubKeyBase64,
    ctrlPort,
    dataPort,
    socket,
    timer,
  })

  socket.once('close', () => {
    const item = incomingPairs.get(requestId)
    if (item && item.socket === socket) {
      clearTimeout(item.timer)
      incomingPairs.delete(requestId)
      callbacksRef?.onStateChanged()
    }
  })

  pushLog('info', `收到来自 ${fromName}（指纹 ${fingerprint}）的配对请求`)
  callbacksRef?.onNotice('info', `${fromName}（指纹 ${fingerprint}）请求与本机配对，请在键鼠共享页面确认`)
  callbacksRef?.onStateChanged()
}

/* ---------------- 配对 API ---------------- */

export async function initiatePair(
  peer: DeskflowDiscoveredPeer,
): Promise<{ ok: boolean; error?: string }> {
  const ctx = callbacksRef?.getContext()
  if (!ctx) return { ok: false, error: '控制通道尚未初始化' }
  if (outgoingPair) return { ok: false, error: `正在等待 ${outgoingPair.targetName} 确认配对，请稍候` }

  const candidateIps = Array.from(new Set([peer.ip, ...peer.ips].filter(Boolean)))
  if (candidateIps.length === 0) return { ok: false, error: '未找到该设备的可用 IP 地址' }

  const targetIp = await probeReachableIp(candidateIps, peer.ctrlPort || CTRL_PORT, 2000)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519')
  const pubKeyBase64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const fingerprint = computeFingerprint(pubKeyBase64)
  const requestId = crypto.randomUUID()

  outgoingPair = {
    targetId: peer.id,
    targetName: peer.name,
    fingerprint,
    startedAt: Date.now(),
  }
  callbacksRef?.onStateChanged()

  return new Promise((resolve) => {
    const socket = net.createConnection({ host: targetIp, port: peer.ctrlPort || CTRL_PORT })
    let settled = false
    const finish = (res: { ok: boolean; error?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (outgoingPair?.targetId === peer.id) {
        outgoingPair = null
      }
      callbacksRef?.onStateChanged()
      resolve(res)
    }

    const timer = setTimeout(() => {
      socket.destroy()
      finish({ ok: false, error: `等待 ${peer.name} 确认配对超时，请在对端点击「接受」` })
    }, PAIR_TIMEOUT_MS)

    socket.once('connect', () => {
      pushLog('info', `已向 ${peer.name}（${targetIp}）发起配对请求，指纹 ${fingerprint}`)
      writeJsonLine(socket, {
        type: 'pair-request',
        requestId,
        fromId: ctx.deviceId,
        fromName: ctx.computerName,
        fromScreenName: ctx.screenName,
        platform: process.platform,
        ctrlPort: ctx.ctrlPort,
        dataPort: ctx.dataPort,
        pubKey: pubKeyBase64,
        fingerprint,
      })
    })

    attachLineReader(socket, (line) => {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        if (msg.type === 'pair-accept') {
          const peerPub = String(msg.pubKey || '')
          const peerId = String(msg.fromId || peer.id)
          if (!peerPub || !peerId) {
            socket.destroy()
            finish({ ok: false, error: '对端返回了无效的配对响应' })
            return
          }
          const secret = deriveSharedSecret(privateKey, peerPub)
          savePeerSecret(peerId, secret)
          callbacksRef?.onPaired({
            id: peerId,
            name: String(msg.fromName || peer.name),
            screenName: String(msg.fromScreenName || peer.screenName),
            platform: String(msg.platform || peer.platform),
            ip: targetIp,
            ctrlPort: Number(msg.ctrlPort) || peer.ctrlPort || CTRL_PORT,
            dataPort: Number(msg.dataPort) || peer.dataPort || 24800,
            fingerprint,
          })
          socket.end()
          pushLog('info', `已与 ${peer.name} 完成配对（指纹 ${fingerprint}）`)
          void ensurePeerConnected(peerId, [targetIp], Number(msg.ctrlPort) || peer.ctrlPort || CTRL_PORT)
          finish({ ok: true })
          return
        }
        if (msg.type === 'pair-reject') {
          socket.destroy()
          finish({ ok: false, error: String(msg.reason || '对端拒绝了配对请求') })
        }
      } catch {
        /* ignore */
      }
    })

    socket.once('error', (err) => {
      finish({ ok: false, error: `无法连接到 ${peer.name}（${targetIp}）：${err.message}` })
    })

    socket.once('close', () => {
      if (!settled) {
        finish({ ok: false, error: '配对连接已关闭' })
      }
    })
  })
}

export function respondPairRequest(requestId: string, accept: boolean): { ok: boolean; error?: string } {
  const ctx = callbacksRef?.getContext()
  const item = incomingPairs.get(requestId)
  if (!ctx || !item) return { ok: false, error: '该配对请求已过期或不存在' }

  clearTimeout(item.timer)
  incomingPairs.delete(requestId)

  if (!accept) {
    writeJsonLine(item.socket, { type: 'pair-reject', requestId, reason: '对方拒绝了配对请求' })
    item.socket.end()
    pushLog('info', `已拒绝 ${item.info.fromName} 的配对请求`)
    callbacksRef?.onStateChanged()
    return { ok: true }
  }

  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519')
    const pubKeyBase64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const secret = deriveSharedSecret(privateKey, item.pubKeyBase64)
    savePeerSecret(item.info.fromId, secret)

    writeJsonLine(item.socket, {
      type: 'pair-accept',
      requestId,
      fromId: ctx.deviceId,
      fromName: ctx.computerName,
      fromScreenName: ctx.screenName,
      platform: process.platform,
      ctrlPort: ctx.ctrlPort,
      dataPort: ctx.dataPort,
      pubKey: pubKeyBase64,
    })
    item.socket.end()

    callbacksRef?.onPaired({
      id: item.info.fromId,
      name: item.info.fromName,
      screenName: item.info.fromScreenName,
      platform: item.info.platform,
      ip: item.info.fromIp,
      ctrlPort: item.ctrlPort,
      dataPort: item.dataPort,
      fingerprint: item.info.fingerprint,
    })
    pushLog('info', `已接受 ${item.info.fromName} 的配对（指纹 ${item.info.fingerprint}）`)
    void ensurePeerConnected(item.info.fromId, [item.info.fromIp], item.ctrlPort)
    callbacksRef?.onStateChanged()
    return { ok: true }
  } catch (err) {
    item.socket.destroy()
    callbacksRef?.onStateChanged()
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/* ---------------- 持久连接与签名发送 ---------------- */

async function ensurePeerConnected(peerId: string, candidateIps: string[], port: number): Promise<TcpSocket | null> {
  const ctx = callbacksRef?.getContext()
  const secret = secretsCache.get(peerId)
  if (!ctx || !secret) return null

  const existing = peerConns.get(peerId)
  if (existing?.socket && !existing.socket.destroyed && existing.socket.writable) {
    return existing.socket
  }

  const ips = Array.from(new Set(candidateIps.filter(Boolean)))
  if (ips.length === 0) return null
  const targetIp = await probeReachableIp(ips, port, 1500)
  if (!targetIp) return null

  return new Promise((resolve) => {
    const socket = net.createConnection({ host: targetIp, port })
    let settled = false
    const done = (sock: TcpSocket | null) => {
      if (settled) return
      settled = true
      resolve(sock)
    }

    socket.setTimeout(3000)
    socket.once('timeout', () => {
      socket.destroy()
      done(null)
    })
    socket.once('error', () => {
      socket.destroy()
      done(null)
    })
    socket.once('connect', () => {
      socket.setTimeout(0)
      bindPeerSocket(peerId, targetIp, socket)
      attachLineReader(socket, (line) => {
        try {
          const parsed = JSON.parse(line) as SignedControlEnvelope
          handleSignedMessage(parsed, socket, targetIp)
        } catch {
          /* ignore */
        }
      })
      const hello = signEnvelope(secret, ctx.deviceId, 'hello', {
        name: ctx.computerName,
        screenName: ctx.screenName,
        mode: ctx.mode,
      })
      writeJsonLine(socket, hello)
      done(socket)
    })
  })
}

export async function sendSignedMessage(
  peer: DeskflowPairedDevice,
  type: ControlMessageType,
  payload: Record<string, unknown>,
  options?: { waitAck?: boolean; timeoutMs?: number },
): Promise<{ ok: boolean; ack?: Record<string, unknown>; error?: string }> {
  const ctx = callbacksRef?.getContext()
  const secret = secretsCache.get(peer.id)
  if (!ctx || !secret) return { ok: false, error: '未找到该设备的配对密钥，请重新配对' }

  const discovered = getDiscoveredPeerById(peer.id)
  const candidateIps = Array.from(
    new Set([
      peerConns.get(peer.id)?.ip || '',
      discovered?.ip || '',
      ...(discovered?.ips || []),
      peer.lastIp,
    ].filter(Boolean)),
  )
  const port = discovered?.ctrlPort || peer.ctrlPort || CTRL_PORT

  const socket = await ensurePeerConnected(peer.id, candidateIps, port)
  if (!socket) return { ok: false, error: `无法连接到 ${peer.name}` }

  const envelope = signEnvelope(secret, ctx.deviceId, type, payload)
  if (!options?.waitAck) {
    const sent = writeJsonLine(socket, envelope)
    return sent ? { ok: true } : { ok: false, error: '发送控制消息失败' }
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAcks.delete(envelope.msgId)
      resolve({ ok: false, error: `等待 ${peer.name} 响应超时` })
    }, options.timeoutMs ?? 5000)

    pendingAcks.set(envelope.msgId, {
      resolve: (ack) => resolve({ ok: true, ack }),
      reject: (err) => resolve({ ok: false, error: err.message }),
      timer,
    })

    if (!writeJsonLine(socket, envelope)) {
      clearTimeout(timer)
      pendingAcks.delete(envelope.msgId)
      resolve({ ok: false, error: '写入控制通道失败' })
    }
  })
}

/* ---------------- 心跳与离线检测 ---------------- */

function tickHeartbeats(): void {
  const ctx = callbacksRef?.getContext()
  if (!ctx) return
  const now = Date.now()
  let changed = false

  for (const peer of ctx.pairedDevices) {
    const secret = secretsCache.get(peer.id)
    if (!secret) continue

    const conn = peerConns.get(peer.id)
    if (conn?.socket && !conn.socket.destroyed && conn.socket.writable) {
      // 检查是否超 10 秒未收到对端回包
      if (conn.lastHeartbeatAt && now - conn.lastHeartbeatAt > OFFLINE_TIMEOUT_MS) {
        conn.online = false
        conn.mode = 'idle'
        conn.socket.destroy()
        conn.socket = null
        changed = true
        continue
      }
      const hb = signEnvelope(secret, ctx.deviceId, 'heartbeat', {
        mode: ctx.mode,
        screenName: ctx.screenName,
      })
      writeJsonLine(conn.socket, hb)
      continue
    }

    // 无活连接时若已过 10 秒则标离线
    if (conn?.online && (!conn.lastHeartbeatAt || now - conn.lastHeartbeatAt > OFFLINE_TIMEOUT_MS)) {
      conn.online = false
      conn.mode = 'idle'
      changed = true
    }

    // 若设备已在发现列表或存在上次 IP，按冷却间隔尝试拉起控制连接
    const discovered = getDiscoveredPeerById(peer.id)
    const ips = Array.from(new Set([discovered?.ip || '', ...(discovered?.ips || []), peer.lastIp].filter(Boolean)))
    const lastTry = conn?.lastReconnectAttemptAt || 0
    if (ips.length > 0 && now - lastTry >= RECONNECT_COOLDOWN_MS) {
      const target = getOrCreateConn(peer.id, ips[0])
      target.lastReconnectAttemptAt = now
      void ensurePeerConnected(peer.id, ips, discovered?.ctrlPort || peer.ctrlPort || CTRL_PORT)
    }
  }

  if (changed) callbacksRef?.onStateChanged()
}

/* ---------------- 启停与状态读取 ---------------- */

export function startPeerLink(store: Store, callbacks: PeerLinkCallbacks): void {
  storeRef = store
  callbacksRef = callbacks
  loadAllSecrets()

  if (!tcpServer) {
    const server = net.createServer((socket) => {
      const remoteIp = normalizeIp(socket.remoteAddress)
      attachLineReader(socket, (line) => {
        try {
          const data = JSON.parse(line) as Record<string, unknown>
          if (data.type === 'probe') {
            const ctx = callbacksRef?.getContext()
            if (ctx) {
              writeJsonLine(socket, {
                type: 'probe-reply',
                id: ctx.deviceId,
                name: ctx.computerName,
                screenName: ctx.screenName,
                ips: getLocalIpv4List(),
                ctrlPort: ctx.ctrlPort,
                dataPort: ctx.dataPort,
                platform: process.platform,
              })
            }
            socket.end()
            return
          }
          if (data.type === 'pair-request') {
            handleIncomingPairRequest(data, socket, remoteIp)
            return
          }
          handleSignedMessage(data as unknown as SignedControlEnvelope, socket, remoteIp)
        } catch {
          socket.destroy()
        }
      })
      socket.on('error', () => {
        /* 单个对端异常断开不影响服务 */
      })
    })

    server.on('error', (err) => {
      ctrlListening = false
      pushLog('error', `控制通道监听端口 ${CTRL_PORT} 失败：${err.message}`)
      callbacksRef?.onStateChanged()
    })

    server.listen(CTRL_PORT, '0.0.0.0', () => {
      ctrlListening = true
      pushLog('info', `对等控制通道已监听 TCP ${CTRL_PORT}`)
      callbacksRef?.onStateChanged()
    })
    tcpServer = server
  }

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(tickHeartbeats, HEARTBEAT_INTERVAL_MS)
  }
}

export async function stopPeerLink(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  for (const item of incomingPairs.values()) {
    clearTimeout(item.timer)
    item.socket.destroy()
  }
  incomingPairs.clear()
  outgoingPair = null

  for (const pending of pendingAcks.values()) {
    clearTimeout(pending.timer)
    pending.reject(new Error('控制通道已关闭'))
  }
  pendingAcks.clear()

  for (const conn of peerConns.values()) {
    conn.socket?.destroy()
  }
  peerConns.clear()

  if (tcpServer) {
    const srv = tcpServer
    tcpServer = null
    ctrlListening = false
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
}

export function isCtrlPortListening(): boolean {
  return ctrlListening
}

export function getIncomingPairRequests(): DeskflowIncomingPairRequest[] {
  return Array.from(incomingPairs.values())
    .map((x) => x.info)
    .sort((a, b) => b.receivedAt - a.receivedAt)
}

export function getOutgoingPairState(): DeskflowOutgoingPairState | null {
  return outgoingPair
}

export function getPeerConnectionSnapshot(peerId: string): {
  online: boolean
  ip: string
  mode: DeskflowSessionMode
  lastHeartbeatAt: number | null
} {
  const conn = peerConns.get(peerId)
  if (!conn) {
    return { online: false, ip: '', mode: 'idle', lastHeartbeatAt: null }
  }
  const now = Date.now()
  const online = Boolean(conn.online && conn.lastHeartbeatAt && now - conn.lastHeartbeatAt <= OFFLINE_TIMEOUT_MS)
  return {
    online,
    ip: conn.ip,
    mode: online ? conn.mode : 'idle',
    lastHeartbeatAt: conn.lastHeartbeatAt,
  }
}
