/*
 * 键鼠共享会话协调器（对等模型核心状态机）。
 *
 * 状态机：idle -> hosting -> controlled -> idle。
 * - 用户不再关心谁是 server 谁是 client，只需打开「在这台电脑上使用键鼠」或按全局快捷键；
 * - 发起 claim-host 后，协调器通知所有已配对设备切为 client 指向本机，并在本机拉起 server；
 * - 若收到其他已配对设备的 claim-host，按「后发起者为准」自动交出控制权、转为被控端并通知用户；
 * - 屏幕名按 `<deviceId前6位>-<本机短名>` 对称生成，两端永远一致。
 */
import crypto from 'node:crypto'
import os from 'node:os'
import type Store from 'electron-store'
import { buildDeskflowSettingsIni, buildServerTopologyConf, sanitizeScreenName } from './configBuilder'
import * as core from './core'
import * as discovery from './discovery'
import * as peerLink from './peerLink'
import * as systemService from './systemService'
import type {
  DeskflowConfig,
  DeskflowCoreConfig,
  DeskflowDirection,
  DeskflowLegacyPendingDevice,
  DeskflowLegacyServiceInfo,
  DeskflowLogEntry,
  DeskflowModifierMap,
  DeskflowModifierPreset,
  DeskflowPairedDevice,
  DeskflowPeerLiveStatus,
  DeskflowPeerSlot,
  DeskflowPushEvent,
  DeskflowRuntimeState,
  DeskflowSessionMode,
} from './types'

export const DATA_PORT = 24800
export const DEFAULT_TOGGLE_SHORTCUT = 'Ctrl+Alt+Shift+K'
const STORE_KEY = 'deskflow:config'
const WIN_FW_PROMPTED_KEY = 'deskflow:win-fw-prompted.v2'
const DIRECTIONS: DeskflowDirection[] = ['right', 'left', 'up', 'down']

let storeRef: Store | null = null
let mode: DeskflowSessionMode = 'idle'
let switching = false
let activeHostId: string | null = null
let activeHostName = ''
let activeHostIp = ''
let activeHostDataPort = DATA_PORT
let autoRestarting = false
const recentCrashTimes: number[] = []
const MAX_CRASHES_PER_MIN = 5
let legacyServiceInfo: DeskflowLegacyServiceInfo = { installed: false, running: false, busy: false, error: '' }

const eventListeners = new Set<(event: DeskflowPushEvent) => void>()

export function subscribeEvents(cb: (event: DeskflowPushEvent) => void): () => void {
  eventListeners.add(cb)
  return () => eventListeners.delete(cb)
}

function emitEvent(event: DeskflowPushEvent): void {
  for (const cb of eventListeners) cb(event)
}

function emitState(): void {
  emitEvent({ type: 'state', state: getRuntimeState() })
}

function emitNotice(level: 'info' | 'warn' | 'error', message: string): void {
  emitEvent({ type: 'notice', level, message })
}

/* ---------------- 设备身份与配置迁移 ---------------- */

export function makeScreenName(deviceId: string, computerName: string): string {
  const prefix = sanitizeScreenName(deviceId, 'dn').slice(0, 6).toLowerCase()
  const short = sanitizeScreenName(computerName, 'pc').slice(0, 24)
  return sanitizeScreenName(`${prefix}-${short}`, `dn-${prefix}`)
}

function defaultModifierPresetFor(localPlatform: string, remotePlatform: string): DeskflowModifierPreset {
  if (localPlatform === 'darwin' && remotePlatform === 'win32') return 'mac-to-win'
  if (localPlatform === 'win32' && remotePlatform === 'darwin') return 'win-to-mac'
  return 'default'
}

function pickAvailableDirection(paired: DeskflowPairedDevice[], preferred?: DeskflowDirection): DeskflowDirection {
  const used = new Set(paired.map((p) => p.direction))
  if (preferred && !used.has(preferred)) return preferred
  for (const d of DIRECTIONS) {
    if (!used.has(d)) return d
  }
  return preferred || 'right'
}

function buildDefaultConfig(): DeskflowConfig {
  return {
    deviceId: crypto.randomBytes(6).toString('hex'),
    computerName: sanitizeScreenName(os.hostname()),
    pairedDevices: [],
    legacyPendingDevices: [],
    enableClipboard: true,
    clipboardSizeKb: 3072,
    preventSleep: true,
    relativeMouseMoves: false,
    enableSwitchDelay: false,
    switchDelayMs: 250,
    invertYScroll: false,
    invertXScroll: false,
    autoStartOnBoot: false,
    toggleHostShortcut: DEFAULT_TOGGLE_SHORTCUT,
    customBinaryPath: '',
  }
}

/**
 * 读取配置，并在首次进入新版本时自动完成旧版配置迁移：
 * 旧版 `peers[]` 转为 `legacyPendingDevices[]` 提示用户重新配对，保留本机名与剪贴板/交互选项。
 */
export function loadConfig(): DeskflowConfig {
  if (!storeRef) return buildDefaultConfig()
  const raw = storeRef.get(STORE_KEY) as Record<string, unknown> | undefined
  if (!raw || typeof raw !== 'object') {
    const fresh = buildDefaultConfig()
    storeRef.set(STORE_KEY, fresh)
    return fresh
  }

  // 检测旧版配置（无 deviceId 但有旧 role / peers）
  const isLegacy = typeof raw.deviceId !== 'string' || !raw.deviceId.trim()
  const base = buildDefaultConfig()
  const deviceId = isLegacy ? base.deviceId : String(raw.deviceId).trim()
  const computerName = sanitizeScreenName(String(raw.computerName || base.computerName))

  let legacyPending: DeskflowLegacyPendingDevice[] = Array.isArray(raw.legacyPendingDevices)
    ? (raw.legacyPendingDevices as DeskflowLegacyPendingDevice[])
    : []

  if (isLegacy && Array.isArray(raw.peers) && raw.peers.length > 0) {
    const migrated: DeskflowLegacyPendingDevice[] = []
    for (const p of raw.peers as Array<Record<string, unknown>>) {
      const name = sanitizeScreenName(String(p?.name || ''), '')
      if (!name) continue
      const dir = DIRECTIONS.includes(p.direction as DeskflowDirection)
        ? (p.direction as DeskflowDirection)
        : 'right'
      const preset = (['default', 'mac-to-win', 'win-to-mac', 'custom'].includes(String(p.modifierPreset))
        ? p.modifierPreset
        : 'default') as DeskflowModifierPreset
      migrated.push({
        name,
        direction: dir,
        modifierPreset: preset,
        modifierMap: p.modifierMap as DeskflowModifierMap | undefined,
      })
    }
    if (migrated.length > 0) {
      legacyPending = migrated
      core.pushLog('info', `已从旧版配置迁移 ${migrated.length} 台待配对设备`)
    }
  }

  const next: DeskflowConfig = {
    deviceId,
    computerName,
    pairedDevices: Array.isArray(raw.pairedDevices) ? (raw.pairedDevices as DeskflowPairedDevice[]) : [],
    legacyPendingDevices: legacyPending,
    enableClipboard: typeof raw.enableClipboard === 'boolean' ? raw.enableClipboard : base.enableClipboard,
    clipboardSizeKb: Number(raw.clipboardSizeKb) || base.clipboardSizeKb,
    preventSleep: typeof raw.preventSleep === 'boolean' ? raw.preventSleep : base.preventSleep,
    relativeMouseMoves: Boolean(raw.relativeMouseMoves),
    enableSwitchDelay: Boolean(raw.enableSwitchDelay),
    switchDelayMs: Number(raw.switchDelayMs) || base.switchDelayMs,
    invertYScroll: Boolean(raw.invertYScroll),
    invertXScroll: Boolean(raw.invertXScroll),
    autoStartOnBoot: Boolean(raw.autoStartOnBoot),
    toggleHostShortcut:
      typeof raw.toggleHostShortcut === 'string' ? raw.toggleHostShortcut : DEFAULT_TOGGLE_SHORTCUT,
    customBinaryPath: typeof raw.customBinaryPath === 'string' ? raw.customBinaryPath : '',
  }

  if (isLegacy) {
    storeRef.set(STORE_KEY, next)
  }
  return next
}

export function saveConfig(patch: Partial<DeskflowConfig>): DeskflowConfig {
  const prev = loadConfig()
  const next: DeskflowConfig = {
    ...prev,
    ...patch,
    deviceId: prev.deviceId,
    computerName: sanitizeScreenName(patch.computerName ?? prev.computerName),
    pairedDevices: Array.isArray(patch.pairedDevices) ? patch.pairedDevices : prev.pairedDevices,
    legacyPendingDevices: Array.isArray(patch.legacyPendingDevices)
      ? patch.legacyPendingDevices
      : prev.legacyPendingDevices,
  }
  storeRef?.set(STORE_KEY, next)
  core.updateRunningClipboardConfig(next.enableClipboard, next.clipboardSizeKb)
  discovery.triggerDiscoveryScan()
  emitState()
  return next
}

/* ---------------- 底层 Deskflow 启动配置推导 ---------------- */

function buildCoreConfigForServer(cfg: DeskflowConfig): DeskflowCoreConfig {
  const localScreen = makeScreenName(cfg.deviceId, cfg.computerName)
  const peers: DeskflowPeerSlot[] = cfg.pairedDevices.map((d) => {
    const live = peerLink.getPeerConnectionSnapshot(d.id)
    const disc = discovery.getDiscoveredPeerById(d.id)
    const aliases = Array.from(new Set([live.ip, disc?.ip || '', d.lastIp].filter(Boolean)))
    return {
      direction: d.direction,
      name: d.screenName,
      aliases,
      modifierPreset: d.modifierPreset,
      modifierMap: d.modifierMap,
    }
  })
  return {
    role: 'server',
    computerName: localScreen,
    port: DATA_PORT,
    bindInterface: '',
    remoteHost: '',
    peers,
    enableClipboard: cfg.enableClipboard,
    clipboardSizeKb: cfg.clipboardSizeKb,
    tlsEnabled: false,
    preventSleep: cfg.preventSleep,
    relativeMouseMoves: cfg.relativeMouseMoves,
    enableSwitchDelay: cfg.enableSwitchDelay,
    switchDelayMs: cfg.switchDelayMs,
    invertYScroll: cfg.invertYScroll,
    invertXScroll: cfg.invertXScroll,
    customBinaryPath: cfg.customBinaryPath,
  }
}

function buildCoreConfigForClient(cfg: DeskflowConfig, hostIp: string, dataPort: number): DeskflowCoreConfig {
  const localScreen = makeScreenName(cfg.deviceId, cfg.computerName)
  return {
    role: 'client',
    computerName: localScreen,
    port: dataPort || DATA_PORT,
    bindInterface: '',
    remoteHost: hostIp,
    peers: [],
    enableClipboard: cfg.enableClipboard,
    clipboardSizeKb: cfg.clipboardSizeKb,
    tlsEnabled: false,
    preventSleep: cfg.preventSleep,
    relativeMouseMoves: cfg.relativeMouseMoves,
    enableSwitchDelay: cfg.enableSwitchDelay,
    switchDelayMs: cfg.switchDelayMs,
    invertYScroll: cfg.invertYScroll,
    invertXScroll: cfg.invertXScroll,
    customBinaryPath: cfg.customBinaryPath,
  }
}

/* ---------------- 核心操作：切换操作端 / 释放 ---------------- */

/** 等待本机 deskflow-core 真正开始监听数据端口，避免对端过早 TCP 探测吃到 ECONNREFUSED */
async function waitForLocalPortListening(port: number, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await discovery.testTcpConnect('127.0.0.1', port, 250)
    if (ok) return
    await new Promise((r) => setTimeout(r, 100))
  }
}

async function notifyPeerClaimHost(cfg: DeskflowConfig, peer: DeskflowPairedDevice) {
  // 优先只携带与对端同子网的本机 IP，防止旧版或带代理的对端并发探测误选不可达网段 IP
  const localIps = discovery.getLocalIpsForPeer(peer.lastIp)
  const localScreen = makeScreenName(cfg.deviceId, cfg.computerName)
  return peerLink.sendSignedMessage(
    peer,
    'claim-host',
    {
      hostId: cfg.deviceId,
      hostName: cfg.computerName,
      hostScreenName: localScreen,
      hostIps: localIps,
      dataPort: DATA_PORT,
      directionFromHost: peer.direction,
      enableClipboard: cfg.enableClipboard,
    },
    { waitAck: true, timeoutMs: 4500 },
  )
}

export async function claimHost(): Promise<{ ok: boolean; error?: string }> {
  if (switching) return { ok: false, error: '正在切换操作端，请稍候' }
  const cfg = loadConfig()
  const resolved = core.resolveCoreBinary(cfg.customBinaryPath)
  if (!resolved.path) {
    const msg = '尚未安装 Deskflow 核心，请先点击「安装核心」'
    core.setLastCoreError(msg)
    return { ok: false, error: msg }
  }

  switching = true
  emitState()

  try {
    const serverCfg = buildCoreConfigForServer(cfg)
    const startRes = await core.startCore(serverCfg)
    if (!startRes.ok) {
      mode = 'idle'
      activeHostId = null
      activeHostName = ''
      return startRes
    }

    mode = 'hosting'
    activeHostId = cfg.deviceId
    activeHostName = cfg.computerName
    emitState()

    if (cfg.pairedDevices.length === 0) {
      core.pushLog('info', '已开启本机键鼠控制，配对其他设备后即可直接跨屏')
      return { ok: true }
    }

    // 等本机 deskflow-core 真正开始监听 24800 后再发 claim-host，避免对端探测过早失败
    await waitForLocalPortListening(DATA_PORT, 2000)

    // 并发通知所有已配对设备切为被控端并指向本机
    const results = await Promise.all(
      cfg.pairedDevices.map(async (peer) => {
        const res = await notifyPeerClaimHost(cfg, peer)
        return { peer, res }
      }),
    )

    const okPeers = results.filter((r) => r.res.ok && r.res.ack?.ok !== false)
    const failedCorePeers = results.filter((r) => r.res.ok && r.res.ack?.ok === false)
    for (const item of failedCorePeers) {
      emitNotice('warn', `${item.peer.name} 未能切入被控端：${String(item.res.ack?.error || '未知原因')}`)
    }

    if (okPeers.length > 0) {
      core.pushLog('info', `已由本机接管键鼠，${okPeers.map((x) => x.peer.name).join('、')} 已自动切为被控端`)
    } else {
      core.pushLog('warn', '本机已就绪，但暂无在线已配对设备响应（对端上线后将自动重连或可再次切换）')
    }
    return { ok: true }
  } finally {
    switching = false
    emitState()
  }
}

export async function releaseHost(): Promise<{ ok: boolean }> {
  if (switching) return { ok: false }
  const cfg = loadConfig()
  const wasHosting = mode === 'hosting'
  switching = true
  emitState()

  try {
    if (wasHosting) {
      await Promise.all(
        cfg.pairedDevices.map((peer) =>
          peerLink.sendSignedMessage(peer, 'release-host', { hostId: cfg.deviceId }, { waitAck: false }),
        ),
      )
    }
    await core.stopCore()
    mode = 'idle'
    activeHostId = null
    activeHostName = ''
    core.pushLog('info', '已停止键鼠共享')
    return { ok: true }
  } finally {
    switching = false
    emitState()
  }
}

export async function toggleHost(): Promise<{ ok: boolean; mode: DeskflowSessionMode; error?: string }> {
  if (mode === 'hosting') {
    await releaseHost()
    return { ok: true, mode }
  }
  const res = await claimHost()
  return { ok: res.ok, mode, error: res.error }
}

/* ---------------- 处理来自对端的控制消息 ---------------- */

async function handleRemoteClaimHost(
  fromId: string,
  payload: Record<string, unknown>,
  remoteIp: string,
  reply: (res: Record<string, unknown>) => void,
): Promise<void> {
  const cfg = loadConfig()
  const paired = cfg.pairedDevices.find((d) => d.id === fromId)
  const hostName = String(payload.hostName || paired?.name || remoteIp)
  const hostIps = Array.isArray(payload.hostIps)
    ? payload.hostIps.map((x) => String(x || '').trim()).filter(Boolean)
    : []
  const dataPort = Number(payload.dataPort) || DATA_PORT

  const resolved = core.resolveCoreBinary(cfg.customBinaryPath)
  if (!resolved.path) {
    const errMsg = '对端尚未安装 Deskflow 核心'
    core.pushLog('warn', `收到 ${hostName} 的控制请求，但本机尚未安装 Deskflow 核心`)
    emitNotice('warn', `${hostName} 请求共享键鼠，请先在本机安装 Deskflow 核心`)
    reply({ ok: false, error: errMsg })
    return
  }

  const wasHosting = mode === 'hosting'
  switching = true
  emitState()

  try {
    // 优先验证控制通道来路 IP（remoteIp）的数据端口：既然控制通道能从该 IP 连过来，
    // 它就是当前最可靠的网络路径，避免并发探测误选中不可达的旧网卡 IP（如公司隔离网段 IP）。
    let hostIp = ''
    if (remoteIp && (await discovery.testTcpConnect(remoteIp, dataPort, 1200))) {
      hostIp = remoteIp
    } else {
      const candidateIps = Array.from(new Set([remoteIp, ...hostIps, paired?.lastIp || ''].filter(Boolean)))
      hostIp = await discovery.probeReachableIp(candidateIps, dataPort, 2000)
    }
    if (!hostIp) {
      reply({ ok: false, error: '无法访问操作端 IP 地址' })
      return
    }

    const clientCfg = buildCoreConfigForClient(cfg, hostIp, dataPort)
    const res = await core.startCore(clientCfg)
    if (!res.ok) {
      reply({ ok: false, error: res.error || '启动被控端失败' })
      return
    }

    mode = 'controlled'
    activeHostId = fromId
    activeHostName = hostName
    activeHostIp = hostIp
    activeHostDataPort = dataPort
    if (paired && paired.lastIp !== hostIp) {
      saveConfig({
        pairedDevices: cfg.pairedDevices.map((d) =>
          d.id === fromId ? { ...d, lastIp: hostIp, lastSeen: Date.now() } : d,
        ),
      })
    }

    if (wasHosting) {
      const notice = `已切换由 ${hostName}（${hostIp}:${dataPort}）使用键鼠，本机已自动退为被控端`
      core.pushLog('info', notice)
      emitNotice('info', notice)
    } else {
      core.pushLog('info', `已切为被控端，当前由 ${hostName}（${hostIp}:${dataPort}）控制键鼠`)
    }
    reply({ ok: true, mode: 'controlled' })
  } finally {
    switching = false
    emitState()
  }
}

async function handleRemoteReleaseHost(
  fromId: string,
  reply: (res: Record<string, unknown>) => void,
): Promise<void> {
  if (mode === 'controlled' && activeHostId === fromId) {
    await core.stopCore()
    mode = 'idle'
    activeHostId = null
    activeHostName = ''
    core.pushLog('info', '操作端已结束共享，本机回到空闲状态')
    emitState()
  }
  reply({ ok: true, mode })
}

/* ---------------- 配对设备管理 ---------------- */

export async function pairDiscoveredPeer(peerId: string): Promise<{ ok: boolean; error?: string }> {
  const peer = discovery.getDiscoveredPeerById(peerId)
  if (!peer) return { ok: false, error: '未在附近设备列表中找到该设备，请先重新扫描' }
  return peerLink.initiatePair(peer)
}

/** 手动输入对端 IP 直接探测并配对（跨网段或路由器拦截广播时的兜底路径） */
export async function pairByIp(rawIp: string): Promise<{ ok: boolean; error?: string }> {
  const cleaned = rawIp.trim()
  if (!cleaned) return { ok: false, error: '请输入对端局域网 IP 地址' }
  const hostPort = cleaned.split(':')
  const ip = hostPort[0].trim()
  const port = Number(hostPort[1]) || peerLink.CTRL_PORT
  const peer = await discovery.probePeerByIp(ip, port, 2500)
  if (!peer) {
    return {
      ok: false,
      error: `无法连接 ${ip}:${port}。请确认对端已打开新版 devNotes、在同一网络且 Windows 防火墙已放行 TCP 24801`,
    }
  }
  return peerLink.initiatePair(peer)
}

export function respondPairRequest(requestId: string, accept: boolean): { ok: boolean; error?: string } {
  return peerLink.respondPairRequest(requestId, accept)
}

export async function updatePairedDevice(
  deviceId: string,
  patch: Partial<Pick<DeskflowPairedDevice, 'direction' | 'modifierPreset' | 'modifierMap'>>,
): Promise<DeskflowConfig> {
  const cfg = loadConfig()
  const nextPaired = cfg.pairedDevices.map((d) => (d.id === deviceId ? { ...d, ...patch } : d))
  const saved = saveConfig({ pairedDevices: nextPaired })
  // 如果当前正在作为操作端共享，立刻热重载服务端拓扑使方位或修饰键生效
  if (mode === 'hosting' && !switching) {
    await core.startCore(buildCoreConfigForServer(saved))
  }
  return saved
}

export async function unpairDevice(deviceId: string): Promise<DeskflowConfig> {
  const cfg = loadConfig()
  peerLink.deletePeerSecret(deviceId)
  const nextPaired = cfg.pairedDevices.filter((d) => d.id !== deviceId)
  const saved = saveConfig({ pairedDevices: nextPaired })
  if (mode === 'controlled' && activeHostId === deviceId) {
    await core.stopCore()
    mode = 'idle'
    activeHostId = null
    activeHostName = ''
  } else if (mode === 'hosting') {
    await core.startCore(buildCoreConfigForServer(saved))
  }
  emitState()
  return saved
}

export function dismissLegacyPending(name: string): DeskflowConfig {
  const cfg = loadConfig()
  return saveConfig({
    legacyPendingDevices: cfg.legacyPendingDevices.filter((item) => item.name !== name),
  })
}

export async function uninstallLegacyService(): Promise<{ ok: boolean; error?: string }> {
  const res = await systemService.uninstallLegacySystemService(
    () => {
      legacyServiceInfo = systemService.inspectLegacySystemService()
      emitState()
    },
    core.pushLog,
  )
  legacyServiceInfo = systemService.inspectLegacySystemService()
  emitState()
  return res
}

export async function setupWindowsFirewall(): Promise<{ ok: boolean; error?: string }> {
  return discovery.setupWindowsFirewallRules()
}

export function previewConf(): string {
  const cfg = loadConfig()
  const coreCfg =
    mode === 'controlled'
      ? buildCoreConfigForClient(cfg, '127.0.0.1', DATA_PORT)
      : buildCoreConfigForServer(cfg)
  const ini = buildDeskflowSettingsIni(coreCfg, {
    serverTopologyConfPath: core.serverTopologyConfPath(),
    tlsCertPath: core.tlsCertPath(),
    disableNativeClipboard: true,
  })
  const topo = buildServerTopologyConf(coreCfg)
  return `# === Deskflow.conf ===\n${ini.trimEnd()}\n\n# === deskflow-server.conf ===\n${topo.trimEnd()}\n`
}

/* ---------------- 生命周期初始化与关闭 ---------------- */

export function initCoordinator(store: Store): void {
  storeRef = store
  const cfg = loadConfig()
  legacyServiceInfo = systemService.inspectLegacySystemService()

  core.subscribeCoreChange(() => {
    const snap = core.getCoreSnapshot(loadConfig().customBinaryPath)
    // 如果 core 意外退出且不在自动拉起恢复中，自动回落到 idle
    if (!snap.coreRunning && !switching && !autoRestarting && mode !== 'idle') {
      mode = 'idle'
      activeHostId = null
      activeHostName = ''
    }
    emitState()
  })

  core.subscribeUnexpectedExit(({ signal }) => {
    if (switching || autoRestarting || mode === 'idle') return
    const now = Date.now()
    while (recentCrashTimes.length > 0 && now - recentCrashTimes[0] > 60_000) {
      recentCrashTimes.shift()
    }
    if (recentCrashTimes.length >= MAX_CRASHES_PER_MIN) {
      core.pushLog('error', 'Deskflow 核心 1 分钟内多次异常退出，已暂停自动重启，请检查日志或关闭输入法同步')
      return
    }
    recentCrashTimes.push(now)
    const resumeMode = mode
    autoRestarting = true
    const reason =
      signal === 'SIGABRT' && process.platform === 'darwin'
        ? 'Deskflow 核心触发 macOS 输入法线程冲突（SIGABRT），正在自动重启恢复...'
        : `Deskflow 核心意外退出（${signal || 'crash'}），正在自动重启恢复...`
    core.pushLog('warn', reason)
    emitState()

    setTimeout(() => {
      void (async () => {
        try {
          const current = loadConfig()
          if (resumeMode === 'hosting') {
            const res = await core.startCore(buildCoreConfigForServer(current))
            if (res.ok) {
              mode = 'hosting'
              core.pushLog('info', 'Deskflow 核心已自动重启并恢复共享')
            } else {
              mode = 'idle'
            }
          } else if (resumeMode === 'controlled' && activeHostIp) {
            const res = await core.startCore(
              buildCoreConfigForClient(current, activeHostIp, activeHostDataPort),
            )
            if (res.ok) {
              mode = 'controlled'
              core.pushLog('info', 'Deskflow 被控端已自动重启并恢复连接')
            } else {
              mode = 'idle'
            }
          } else {
            mode = 'idle'
          }
        } finally {
          autoRestarting = false
          emitState()
        }
      })()
    }, 400)
  })

  core.subscribeLog((entry: DeskflowLogEntry) => {
    emitEvent({ type: 'log', entry })
  })

  discovery.subscribeDiscovery(() => {
    emitState()
  })

  // 1. 应用启动即开启双路发现（不依赖是否打开键鼠共享页面）
  discovery.startDiscovery(() => {
    const current = loadConfig()
    return {
      deviceId: current.deviceId,
      computerName: current.computerName,
      screenName: makeScreenName(current.deviceId, current.computerName),
      ctrlPort: peerLink.CTRL_PORT,
      dataPort: DATA_PORT,
    }
  })

  // 2. 启动 TCP 控制通道与心跳保活
  peerLink.startPeerLink(store, {
    getContext: () => {
      const current = loadConfig()
      return {
        deviceId: current.deviceId,
        computerName: current.computerName,
        screenName: makeScreenName(current.deviceId, current.computerName),
        ctrlPort: peerLink.CTRL_PORT,
        dataPort: DATA_PORT,
        mode,
        pairedDevices: current.pairedDevices,
      }
    },
    onPaired: (device) => {
      const current = loadConfig()
      const existing = current.pairedDevices.find((d) => d.id === device.id)
      // 尝试继承旧版待配对设备的方位与修饰键设置
      const legacyMatch = current.legacyPendingDevices.find(
        (item) => item.name.toLowerCase() === device.name.toLowerCase(),
      )
      const nextDevice: DeskflowPairedDevice = {
        id: device.id,
        name: device.name,
        screenName: device.screenName,
        platform: device.platform,
        direction:
          existing?.direction ||
          pickAvailableDirection(current.pairedDevices, legacyMatch?.direction),
        modifierPreset:
          existing?.modifierPreset ||
          legacyMatch?.modifierPreset ||
          defaultModifierPresetFor(process.platform, device.platform),
        modifierMap: existing?.modifierMap || legacyMatch?.modifierMap,
        fingerprint: device.fingerprint,
        lastIp: device.ip,
        ctrlPort: device.ctrlPort,
        dataPort: device.dataPort,
        pairedAt: existing?.pairedAt || Date.now(),
        lastSeen: Date.now(),
      }
      const nextPaired = existing
        ? current.pairedDevices.map((d) => (d.id === device.id ? nextDevice : d))
        : [...current.pairedDevices, nextDevice]
      const nextLegacy = current.legacyPendingDevices.filter(
        (item) => item.name.toLowerCase() !== device.name.toLowerCase(),
      )
      const saved = saveConfig({ pairedDevices: nextPaired, legacyPendingDevices: nextLegacy })
      emitNotice('info', `已与 ${device.name} 完成配对`)
      // 若本机已处于接管状态，配对完成后立刻重载服务端拓扑并下发 claim-host，避免必须手动开关一次
      if (mode === 'hosting' && !switching) {
        void (async () => {
          const startRes = await core.startCore(buildCoreConfigForServer(saved))
          if (startRes.ok) {
            await notifyPeerClaimHost(saved, nextDevice)
          }
        })()
      }
    },
    onPeerOnline: (peerId) => {
      // 已配对设备后来上线/插回网线时，若本机正在接管则自动通知它接入当前会话
      if (mode !== 'hosting' || switching) return
      const current = loadConfig()
      const peer = current.pairedDevices.find((d) => d.id === peerId)
      if (!peer) return
      void notifyPeerClaimHost(current, peer)
    },
    onControlMessage: (msg, remoteIp, reply) => {
      if (msg.type === 'claim-host') {
        void handleRemoteClaimHost(msg.fromId, msg.payload, remoteIp, reply)
        return
      }
      if (msg.type === 'release-host') {
        void handleRemoteReleaseHost(msg.fromId, reply)
        return
      }
      if (msg.type === 'status') {
        reply({ ok: true, mode, activeHostId, activeHostName })
      }
    },
    onStateChanged: () => emitState(),
    onNotice: (level, message) => emitNotice(level, message),
  })

  // 3. Windows 首次启动时若缺少防火墙规则，自动触发一次放行（只弹一次 UAC，避免反复打扰）
  if (process.platform === 'win32' && !store.get(WIN_FW_PROMPTED_KEY)) {
    const fw = discovery.inspectWindowsFirewall()
    if (fw.status === 'missing') {
      store.set(WIN_FW_PROMPTED_KEY, true)
      void discovery.setupWindowsFirewallRules()
    }
  }

  // 4. 若用户勾选了开机自动就绪且已配对设备，启动后自动保持发现与控制通道就绪；
  // 不会强行抢占对端键鼠，等用户需要时一键切换即可。
  if (cfg.autoStartOnBoot) {
    core.pushLog('info', '键鼠共享后台发现与控制通道已随应用启动就绪')
  }
}

export async function shutdownCoordinator(): Promise<void> {
  if (mode === 'hosting') {
    const cfg = loadConfig()
    await Promise.all(
      cfg.pairedDevices.map((peer) =>
        peerLink.sendSignedMessage(peer, 'release-host', { hostId: cfg.deviceId }, { waitAck: false }),
      ),
    )
  }
  discovery.stopDiscovery()
  await peerLink.stopPeerLink()
  await core.stopCore()
  mode = 'idle'
  activeHostId = null
  activeHostName = ''
}

/* ---------------- 运行态快照 ---------------- */

export function getRuntimeState(): DeskflowRuntimeState {
  const cfg = loadConfig()
  const coreSnap = core.getCoreSnapshot(cfg.customBinaryPath)
  const localScreen = makeScreenName(cfg.deviceId, cfg.computerName)

  const peerStatuses: Record<string, DeskflowPeerLiveStatus> = {}
  for (const peer of cfg.pairedDevices) {
    const conn = peerLink.getPeerConnectionSnapshot(peer.id)
    const disc = discovery.getDiscoveredPeerById(peer.id)
    const dataConnected =
      mode === 'hosting'
        ? coreSnap.connectedDataScreens.has(peer.screenName.toLowerCase())
        : mode === 'controlled' && activeHostId === peer.id
          ? coreSnap.connectedDataScreens.has('__server__')
          : false

    peerStatuses[peer.id] = {
      id: peer.id,
      online: conn.online,
      ip: conn.ip || disc?.ip || peer.lastIp,
      mode: conn.mode,
      lastHeartbeatAt: conn.lastHeartbeatAt,
      dataConnected,
    }
  }

  return {
    deviceId: cfg.deviceId,
    screenName: localScreen,
    coreInstalled: coreSnap.coreInstalled,
    coreSource: coreSnap.coreSource,
    coreVersion: coreSnap.coreVersion,
    coreBinaryPath: coreSnap.coreBinaryPath,
    coreDownloadUrl: coreSnap.coreDownloadUrl,
    downloading: coreSnap.downloading,
    downloadPct: coreSnap.downloadPct,
    downloadStage: coreSnap.downloadStage,
    mode,
    switching,
    activeHostId,
    activeHostName,
    coreRunning: coreSnap.coreRunning,
    pid: coreSnap.pid,
    startedAt: coreSnap.startedAt,
    activeScreen: coreSnap.activeScreen,
    lastError: coreSnap.lastError,
    platform: process.platform,
    accessibilityTrusted: core.checkAccessibilityTrusted(),
    discoveredPeers: discovery.getDiscoveredPeers(),
    peerStatuses,
    incomingPairRequests: peerLink.getIncomingPairRequests(),
    outgoingPair: peerLink.getOutgoingPairState(),
    diagnostics: discovery.getDiagnostics(
      peerLink.isCtrlPortListening(),
      peerLink.CTRL_PORT,
      DATA_PORT,
    ),
    legacyService: legacyServiceInfo,
  }
}
