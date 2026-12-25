/*
 * Deskflow 核心二进制管理、子进程生命周期与局域网设备发现。
 *
 * 设计思路与 electron/proxy/core.ts 保持一致：
 * 1. 不把 20MB+ 的 Deskflow 二进制打进主安装包，支持「自动探测系统已安装 Deskflow」
 *    与「一键从 GitHub Releases（带国内镜像回退）按需下载到 userData/deskflow-core/」；
 * 2. 配置文件独立存放在 userData/deskflow-core/，通过 `--settings` 传入，不污染用户原生 Deskflow 配置；
 * 3. 解析 deskflow-core 的 stdout/stderr，实时提取连接设备、当前焦点屏幕与错误信息推给 UI；
 * 4. 附带一个轻量 UDP 局域网广播发现（端口 24801），让同局域网里的两台 devNotes 自动看到彼此。
 */
import { app, shell, systemPreferences } from 'electron'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import dgram, { type Socket as UdpSocket } from 'node:dgram'
import {
  chmodSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { buildDeskflowSettingsIni, buildServerTopologyConf, sanitizeScreenName } from './configBuilder'
import * as clipboardSync from './clipboardSync'
import * as lanDeploy from './lanDeploy'
import * as systemService from './systemService'
import type {
  DeskflowConfig,
  DeskflowCoreSource,
  DeskflowDeployTarget,
  DeskflowDiscoveredPeer,
  DeskflowLogEntry,
  DeskflowPendingClient,
  DeskflowRole,
  DeskflowRuntimeState,
} from './types'

export const DESKFLOW_VERSION = '1.27.0'
const RELEASE_HOST = `https://github.com/deskflow/deskflow/releases/download/v${DESKFLOW_VERSION}`
const RELEASE_MIRRORS = ['', 'https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/']
const CORE_STAMP = '.core-version'
const LOG_RING_LIMIT = 400
const DISCOVERY_PORT = 24801
const DISCOVERY_MAGIC = 'devnotes-deskflow-v1'
const PEER_TTL_MS = 12000

let coreProcess: ChildProcess | null = null
let activeRole: DeskflowRole | null = null
let startedAt: number | null = null
let stopping = false
let downloading = false
let downloadPct = 0
let downloadStage = ''
let lastError = ''
let activeScreen = ''
let connectedPeers = new Set<string>()
const pendingClientsMap = new Map<string, DeskflowPendingClient>()
const dismissedPendingMap = new Map<string, number>()
const DISMISSED_PENDING_TTL_MS = 10 * 60 * 1000
let logSeq = 1
const logRing: DeskflowLogEntry[] = []

let udpSocket: UdpSocket | null = null
let discoveryTimer: NodeJS.Timeout | null = null
const discoveredMap = new Map<string, DeskflowDiscoveredPeer>()
const instanceId = `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
let currentConfigRef: DeskflowConfig | null = null

/* 系统常驻服务状态缓存与日志增量监听 */
let serviceWatchTimer: NodeJS.Timeout | null = null
let serviceLogOffset = -1
let serviceClipboardStarted = false
let lastServiceInspect = systemService.inspectSystemService()

const stateListeners = new Set<(state: DeskflowRuntimeState) => void>()
const logListeners = new Set<(entry: DeskflowLogEntry) => void>()

/* ---------------- 路径与默认配置 ---------------- */

export function deskflowDir(): string {
  return path.join(app.getPath('userData'), 'deskflow-core')
}

export function settingsIniPath(): string {
  return path.join(deskflowDir(), 'Deskflow.conf')
}

export function serverTopologyConfPath(): string {
  return path.join(deskflowDir(), 'deskflow-server.conf')
}

export function tlsCertPath(): string {
  return path.join(deskflowDir(), 'tls', 'deskflow.pem')
}

function corePidPath(): string {
  return path.join(deskflowDir(), 'deskflow-core.pid')
}

export function defaultDeskflowConfig(): DeskflowConfig {
  return {
    role: 'server',
    computerName: sanitizeScreenName(os.hostname()),
    port: 24800,
    bindInterface: '',
    remoteHost: '',
    peers: [],
    enableClipboard: true,
    clipboardSizeKb: 3072,
    tlsEnabled: false,
    preventSleep: true,
    relativeMouseMoves: false,
    enableSwitchDelay: false,
    switchDelayMs: 250,
    invertYScroll: false,
    invertXScroll: false,
    languageSync: true,
    customBinaryPath: '',
    autoStartOnBoot: false,
  }
}

export function setCurrentConfig(config: DeskflowConfig): void {
  currentConfigRef = config
  pruneConfiguredPendingClients()
}

/* ---------------- 日志与状态广播 ---------------- */

export function getLogs(): DeskflowLogEntry[] {
  return [...logRing]
}

export function clearLogs(): void {
  logRing.length = 0
}

export function subscribeState(cb: (state: DeskflowRuntimeState) => void): () => void {
  stateListeners.add(cb)
  return () => stateListeners.delete(cb)
}

export function subscribeLog(cb: (entry: DeskflowLogEntry) => void): () => void {
  logListeners.add(cb)
  return () => logListeners.delete(cb)
}

function pushLog(level: DeskflowLogEntry['level'], text: string): void {
  const cleaned = text.trim()
  if (!cleaned) return
  const entry: DeskflowLogEntry = { id: logSeq++, ts: Date.now(), level, text: cleaned }
  logRing.push(entry)
  if (logRing.length > LOG_RING_LIMIT) {
    logRing.splice(0, logRing.length - LOG_RING_LIMIT)
  }
  for (const cb of logListeners) cb(entry)
}

function emitState(): void {
  const snap = getRuntimeState(currentConfigRef || defaultDeskflowConfig())
  for (const cb of stateListeners) cb(snap)
}

/* ---------------- 本机网络与权限 ---------------- */

export function getLocalIpv4List(): string[] {
  const nets = os.networkInterfaces()
  const ips: string[] = []
  for (const list of Object.values(nets)) {
    if (!list) continue
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (info.address.startsWith('169.254.')) continue
      ips.push(info.address)
    }
  }
  return Array.from(new Set(ips))
}

export function checkAccessibilityTrusted(): boolean {
  if (process.platform !== 'darwin') return true
  try {
    return systemPreferences.isTrustedAccessibilityClient(false)
  } catch {
    return true
  }
}

export async function openPermissionSettings(kind: 'accessibility' | 'input-monitoring'): Promise<void> {
  if (process.platform !== 'darwin') return
  if (kind === 'accessibility') {
    try {
      // 顺带触发系统把 devNotes 写入辅助功能列表，用户只需勾选即可
      systemPreferences.isTrustedAccessibilityClient(true)
    } catch {
      /* ignore */
    }
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
    return
  }
  await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent')
}

/* ---------------- 核心二进制探测 ---------------- */

function cachedBinaryPath(): string {
  if (process.platform === 'darwin') {
    return path.join(deskflowDir(), 'Deskflow.app', 'Contents', 'MacOS', 'deskflow-core')
  }
  if (process.platform === 'win32') {
    return path.join(deskflowDir(), 'runtime', 'deskflow-core.exe')
  }
  return path.join(deskflowDir(), 'runtime', 'deskflow-core')
}

function systemBinaryCandidates(): string[] {
  if (process.platform === 'darwin') {
    return [
      '/Applications/Deskflow.app/Contents/MacOS/deskflow-core',
      path.join(os.homedir(), 'Applications', 'Deskflow.app', 'Contents', 'MacOS', 'deskflow-core'),
      '/opt/homebrew/bin/deskflow-core',
      '/usr/local/bin/deskflow-core',
    ]
  }
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const localAppData = process.env.LOCALAPPDATA || ''
    return [
      systemService.WIN_RUNTIME_DIR ? path.join(systemService.WIN_RUNTIME_DIR, 'deskflow-core.exe') : '',
      path.join(programFiles, 'Deskflow', 'deskflow-core.exe'),
      ...(localAppData ? [path.join(localAppData, 'Programs', 'Deskflow', 'deskflow-core.exe')] : []),
    ].filter(Boolean)
  }
  return ['/usr/bin/deskflow-core', '/usr/local/bin/deskflow-core']
}

function probeBinaryVersion(binaryPath: string): string {
  try {
    const out = execFileSync(binaryPath, ['--version'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    })
    const m = out.match(/v?(\d+\.\d+\.\d+)/)
    return m ? m[1] : out.split('\n')[0]?.trim() || ''
  } catch {
    return ''
  }
}

let cachedResolved: { path: string; source: DeskflowCoreSource; version: string } | null = null

export function resolveCoreBinary(customPath?: string): {
  path: string
  source: DeskflowCoreSource
  version: string
} {
  const custom = (customPath || '').trim()
  if (custom && existsSync(custom)) {
    if (cachedResolved?.path === custom && cachedResolved.source === 'custom') return cachedResolved
    cachedResolved = { path: custom, source: 'custom', version: probeBinaryVersion(custom) }
    return cachedResolved
  }

  const cached = cachedBinaryPath()
  if (existsSync(cached)) {
    if (cachedResolved?.path === cached && cachedResolved.source === 'cached') return cachedResolved
    const stampPath = path.join(deskflowDir(), CORE_STAMP)
    const stamp = existsSync(stampPath) ? readFileSync(stampPath, 'utf8').trim() : ''
    cachedResolved = {
      path: cached,
      source: 'cached',
      version: stamp || probeBinaryVersion(cached) || DESKFLOW_VERSION,
    }
    return cachedResolved
  }

  for (const candidate of systemBinaryCandidates()) {
    if (existsSync(candidate)) {
      if (cachedResolved?.path === candidate && cachedResolved.source === 'system') return cachedResolved
      cachedResolved = { path: candidate, source: 'system', version: probeBinaryVersion(candidate) }
      return cachedResolved
    }
  }

  cachedResolved = null
  return { path: '', source: 'missing', version: '' }
}

/* ---------------- 在线下载与安装 deskflow-core ---------------- */

function platformAssetName(): { asset: string; kind: 'dmg' | 'zip' } {
  if (process.platform === 'darwin') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
    return { asset: `deskflow-${DESKFLOW_VERSION}-macos-${arch}.dmg`, kind: 'dmg' }
  }
  if (process.platform === 'win32') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    return { asset: `deskflow-${DESKFLOW_VERSION}-win-${arch}-portable.zip`, kind: 'zip' }
  }
  throw new Error(`当前平台（${process.platform}/${process.arch}）暂不支持自动下载，请安装系统包或手动指定 deskflow-core 路径`)
}

function downloadWithCurl(url: string, destination: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'curl',
      ['-fL', '--retry', '2', '--connect-timeout', '20', '--silent', '--show-error', '-o', destination, url],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `curl 退出码 ${code}`))
    })
  })
}

function downloadWithNode(url: string, destination: string, onProgress?: (pct: number) => void, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('下载重定向过多'))
      return
    }
    const req = https.get(url, { headers: { 'User-Agent': 'devnotes-deskflow-fetcher' } }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        downloadWithNode(next, destination, onProgress, redirects + 1).then(resolve, reject)
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`HTTP ${status}`))
        return
      }
      const total = Number(res.headers['content-length'] || 0)
      let received = 0
      let lastPct = -1
      const output = createWriteStream(destination)
      res.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (total > 0 && onProgress) {
          const pct = Math.min(99, Math.floor((received / total) * 100))
          if (pct !== lastPct) {
            lastPct = pct
            onProgress(pct)
          }
        }
      })
      res.pipe(output)
      output.on('finish', () => output.close(() => resolve()))
      output.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(180000, () => req.destroy(new Error('下载超时')))
  })
}

async function downloadReleaseAsset(
  asset: string,
  destination: string,
  optional = false,
  onProgress?: (pct: number) => void,
): Promise<boolean> {
  const downloaders: Array<(url: string, dest: string) => Promise<void>> = [
    (url, dest) => downloadWithCurl(url, dest),
    (url, dest) => downloadWithNode(url, dest, onProgress),
  ]
  let lastErr: unknown
  for (const fn of downloaders) {
    for (const mirror of RELEASE_MIRRORS) {
      const url = `${mirror}${RELEASE_HOST}/${asset}`
      try {
        await fn(url, destination)
        return true
      } catch (err) {
        lastErr = err
        rmSync(destination, { force: true })
      }
    }
  }
  if (optional) return false
  throw lastErr instanceof Error ? lastErr : new Error('下载 Deskflow 核心失败')
}

function extractMacDmg(dmgPath: string, targetAppDir: string): void {
  const mountPoint = path.join(os.tmpdir(), `devnotes-deskflow-mnt-${process.pid}-${Date.now()}`)
  mkdirSync(mountPoint, { recursive: true })
  let mounted = false
  try {
    const attach = spawnSync(
      'hdiutil',
      ['attach', '-nobrowse', '-readonly', '-mountpoint', mountPoint, dmgPath],
      { encoding: 'utf8', timeout: 60000 },
    )
    if (attach.status !== 0) {
      throw new Error(`挂载镜像失败：${attach.stderr || attach.stdout || '未知错误'}`)
    }
    mounted = true

    const entries = readdirSync(mountPoint)
    const appName = entries.find((name) => name.toLowerCase().endsWith('.app'))
    if (!appName) throw new Error('DMG 镜像中未找到 Deskflow.app')

    const sourceApp = path.join(mountPoint, appName)
    rmSync(targetAppDir, { recursive: true, force: true })
    // 用 ditto 保留 macOS .app 内的符号链接与 framework 结构，避免 cpSync 破坏动态库相对路径
    const copyRes = spawnSync('ditto', [sourceApp, targetAppDir], { encoding: 'utf8', timeout: 120000 })
    if (copyRes.status !== 0) {
      throw new Error(`复制 Deskflow.app 失败：${copyRes.stderr || '未知错误'}`)
    }
    // 清理隔离标记，避免 macOS Gatekeeper 阻止子进程运行
    spawnSync('xattr', ['-dr', 'com.apple.quarantine', targetAppDir], { encoding: 'utf8' })
    const coreBin = path.join(targetAppDir, 'Contents', 'MacOS', 'deskflow-core')
    if (!existsSync(coreBin)) throw new Error('Deskflow.app 中缺少 deskflow-core 可执行文件')
    chmodSync(coreBin, 0o755)
  } finally {
    if (mounted) {
      spawnSync('hdiutil', ['detach', mountPoint, '-force'], { encoding: 'utf8' })
    }
    rmSync(mountPoint, { recursive: true, force: true })
  }
}

function extractWinZip(zipPath: string, runtimeDir: string): void {
  const tempExtract = path.join(os.tmpdir(), `devnotes-deskflow-zip-${process.pid}-${Date.now()}`)
  mkdirSync(tempExtract, { recursive: true })
  try {
    let res = spawnSync('tar', ['-xf', zipPath, '-C', tempExtract], { encoding: 'utf8', windowsHide: true })
    if (res.status !== 0) {
      res = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${tempExtract.replace(/'/g, "''")}' -Force`],
        { encoding: 'utf8', windowsHide: true },
      )
    }
    if (res.status !== 0) {
      throw new Error(`解压压缩包失败：${res.stderr || '未知错误'}`)
    }

    // 定位包含 deskflow-core.exe 的目录，把整层 DLL 一起拷贝到 runtimeDir
    const findDirWithExe = (dir: string): string | null => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isFile() && entry.name.toLowerCase() === 'deskflow-core.exe') return dir
        if (entry.isDirectory()) {
          const hit = findDirWithExe(full)
          if (hit) return hit
        }
      }
      return null
    }

    const exeDir = findDirWithExe(tempExtract)
    if (!exeDir) throw new Error('压缩包中未找到 deskflow-core.exe')

    rmSync(runtimeDir, { recursive: true, force: true })
    mkdirSync(runtimeDir, { recursive: true })
    cpSync(exeDir, runtimeDir, { recursive: true })
  } finally {
    rmSync(tempExtract, { recursive: true, force: true })
  }
}

export async function installCore(force = false): Promise<{ ok: boolean; error?: string }> {
  if (downloading) return { ok: false, error: '核心正在下载中，请稍候' }
  const cached = cachedBinaryPath()
  const stampPath = path.join(deskflowDir(), CORE_STAMP)
  if (!force && existsSync(cached) && existsSync(stampPath) && readFileSync(stampPath, 'utf8').trim() === DESKFLOW_VERSION) {
    cachedResolved = null
    emitState()
    return { ok: true }
  }

  downloading = true
  downloadPct = 5
  downloadStage = `正在下载 Deskflow v${DESKFLOW_VERSION}…`
  lastError = ''
  emitState()

  const tempDir = path.join(os.tmpdir(), `devnotes-deskflow-dl-${process.pid}-${Date.now()}`)
  mkdirSync(tempDir, { recursive: true })

  try {
    const { asset, kind } = platformAssetName()
    const archivePath = path.join(tempDir, asset)
    pushLog('info', `开始下载 ${asset}（支持多镜像自动回退）`)

    await downloadReleaseAsset(asset, archivePath, false, (pct) => {
      downloadPct = Math.max(5, Math.min(80, Math.round(pct * 0.8)))
      emitState()
    })

    downloadPct = 82
    downloadStage = '正在校验安装包完整性…'
    emitState()

    const sumsPath = path.join(tempDir, 'sums.txt')
    const hasSums = await downloadReleaseAsset('sums.txt', sumsPath, true)
    if (hasSums) {
      const expected = readFileSync(sumsPath, 'utf8')
        .split(/\r?\n/)
        .find((line) => line.trim().endsWith(asset))
        ?.trim()
        .split(/\s+/)[0]
      if (expected) {
        const actual = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
        if (actual.toLowerCase() !== expected.toLowerCase()) {
          throw new Error('SHA-256 校验未通过，已拒绝安装')
        }
        pushLog('info', 'SHA-256 校验通过')
      }
    }

    downloadPct = 88
    downloadStage = kind === 'dmg' ? '正在解压 Deskflow.app…' : '正在解压便携包…'
    emitState()

    mkdirSync(deskflowDir(), { recursive: true })
    if (kind === 'dmg') {
      extractMacDmg(archivePath, path.join(deskflowDir(), 'Deskflow.app'))
    } else {
      extractWinZip(archivePath, path.join(deskflowDir(), 'runtime'))
    }

    writeFileSync(stampPath, DESKFLOW_VERSION, 'utf8')
    cachedResolved = null
    downloadPct = 100
    downloadStage = '安装完成'
    pushLog('info', `Deskflow v${DESKFLOW_VERSION} 核心就绪`)
    return { ok: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    lastError = message
    pushLog('error', `安装核心失败：${message}`)
    return { ok: false, error: message }
  } finally {
    downloading = false
    downloadPct = 0
    downloadStage = ''
    rmSync(tempDir, { recursive: true, force: true })
    emitState()
  }
}

/* ---------------- TLS 自签名证书（按需） ---------------- */

function readTlsFingerprint(): string {
  const cert = tlsCertPath()
  if (!existsSync(cert)) return ''
  try {
    const out = execFileSync('openssl', ['x509', '-in', cert, '-noout', '-fingerprint', '-sha256'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    })
    const m = out.match(/=\s*([0-9A-Fa-f:]+)/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

function ensureTlsCertificate(): void {
  const cert = tlsCertPath()
  if (existsSync(cert)) return
  mkdirSync(path.dirname(cert), { recursive: true })
  const res = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-nodes',
      '-days',
      '3650',
      '-subj',
      '/CN=devNotes-Deskflow',
      '-newkey',
      'rsa:2048',
      '-keyout',
      cert,
      '-out',
      cert,
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 },
  )
  if (res.status !== 0) {
    throw new Error('生成 TLS 证书失败（系统未找到 openssl），可先关闭 TLS 加密或在局域网明文连接')
  }
  pushLog('info', '已自动生成本地 TLS 自签名证书')
}

/* ---------------- 孤儿进程清理与端口预检 ---------------- */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function terminatePid(pid: number): Promise<void> {
  if (!isPidAlive(pid)) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    return
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  const deadline = Date.now() + 1500
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return
    await sleep(100)
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    /* ignore */
  }
}

/**
 * 清理上次热重载、崩溃或异常退出遗留的 devNotes 专属 deskflow-core 进程。
 * 只匹配 PID 文件或命令行包含本应用 Deskflow.conf 路径的进程，绝不误杀用户系统里独立运行的 Deskflow。
 */
async function cleanupOrphanCoreProcesses(iniPath: string): Promise<number[]> {
  const stalePids = new Set<number>()
  const pidFile = corePidPath()

  if (existsSync(pidFile)) {
    const raw = readFileSync(pidFile, 'utf8').trim()
    const pid = Number(raw)
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isPidAlive(pid)) {
      if (process.platform === 'win32') {
        stalePids.add(pid)
      } else {
        const ps = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 })
        if (ps.status === 0 && /deskflow-core/i.test(ps.stdout || '')) {
          stalePids.add(pid)
        }
      }
    }
    rmSync(pidFile, { force: true })
  }

  if (process.platform !== 'win32') {
    const ps = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 3000 })
    if (ps.status === 0 && ps.stdout) {
      for (const line of ps.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.*)$/)
        if (!m) continue
        const pid = Number(m[1])
        const cmd = m[2]
        if (pid === process.pid || pid === coreProcess?.pid) continue
        if (/deskflow-core/i.test(cmd) && cmd.includes(iniPath)) {
          stalePids.add(pid)
        }
      }
    }
  }

  const killed: number[] = []
  for (const pid of stalePids) {
    await terminatePid(pid)
    killed.push(pid)
  }
  if (killed.length > 0) {
    pushLog('warn', `已自动清理上次残留的 deskflow-core 进程（PID ${killed.join(', ')}）`)
  }
  return killed
}

function isPortAvailable(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    const trimmedHost = (host || '').trim()
    try {
      if (trimmedHost) server.listen(port, trimmedHost)
      else server.listen(port)
    } catch {
      resolve(false)
    }
  })
}

function inspectPortOwner(port: number): { pid: number; name: string } | null {
  if (process.platform === 'win32') {
    const res = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
    if (res.status !== 0 || !res.stdout) return null
    const suffix = `:${port}`
    for (const line of res.stdout.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/)
      if (cols.length >= 5 && cols[1]?.endsWith(suffix) && cols[3] === 'LISTENING') {
        const pid = Number(cols[4])
        if (Number.isInteger(pid) && pid > 0) return { pid, name: '' }
      }
    }
    return null
  }

  const res = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pc'], {
    encoding: 'utf8',
    timeout: 3000,
  })
  if (res.status !== 0 || !res.stdout) return null
  let pid = 0
  let name = ''
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!pid && line.startsWith('p')) pid = Number(line.slice(1))
    else if (!name && line.startsWith('c')) name = line.slice(1)
    if (pid && name) break
  }
  return pid ? { pid, name } : null
}

function clearPidFileIfMatch(pid?: number): void {
  const pidFile = corePidPath()
  if (!existsSync(pidFile)) return
  try {
    if (pid === undefined || readFileSync(pidFile, 'utf8').trim() === String(pid)) {
      rmSync(pidFile, { force: true })
    }
  } catch {
    /* ignore */
  }
}

/* ---------------- 进程启停与日志解析 ---------------- */

function normalizeHostName(): string {
  return sanitizeScreenName(currentConfigRef?.computerName || '').toLowerCase()
}

/**
 * 把日志里解析出的对端屏幕名（可能是别名、不同大小写或清理后的名称）对齐到配置中的规范名，
 * 并以大小写不敏感的方式写入/移除 connectedPeers，避免前端匹配失败或重复计数。
 */
function resolveCanonicalPeerName(rawName: string): string {
  const cleaned = rawName.trim()
  if (!cleaned) return ''
  const lower = cleaned.toLowerCase()
  const sanitizedLower = sanitizeScreenName(cleaned, '').toLowerCase()
  const peers = currentConfigRef?.peers || []
  for (const peer of peers) {
    const candidates = [
      peer.name,
      sanitizeScreenName(peer.name, ''),
      ...(peer.aliases || []),
      ...(peer.aliases || []).map((a) => sanitizeScreenName(a, '')),
    ]
    if (candidates.some((c) => c && (c.toLowerCase() === lower || (sanitizedLower && c.toLowerCase() === sanitizedLower)))) {
      return peer.name
    }
  }
  return cleaned
}

function isConfiguredPeerName(rawName: string): boolean {
  const cleaned = rawName.trim()
  if (!cleaned) return false
  const lower = cleaned.toLowerCase()
  const sanitizedLower = sanitizeScreenName(cleaned, '').toLowerCase()
  if (lower === normalizeHostName() || (sanitizedLower && sanitizedLower === normalizeHostName())) {
    return true
  }
  const peers = currentConfigRef?.peers || []
  return peers.some((peer) => {
    const candidates = [
      peer.name,
      sanitizeScreenName(peer.name, ''),
      ...(peer.aliases || []),
      ...(peer.aliases || []).map((a) => sanitizeScreenName(a, '')),
    ]
    return candidates.some(
      (c) => c && (c.toLowerCase() === lower || (sanitizedLower && c.toLowerCase() === sanitizedLower)),
    )
  })
}

function pruneConfiguredPendingClients(): boolean {
  let changed = false
  for (const [key, item] of pendingClientsMap.entries()) {
    if (isConfiguredPeerName(item.name)) {
      pendingClientsMap.delete(key)
      changed = true
    }
  }
  return changed
}

function recordPendingClient(rawName: string): boolean {
  const cleaned = rawName.trim()
  if (!cleaned || isConfiguredPeerName(cleaned)) return false
  const key = cleaned.toLowerCase()
  const now = Date.now()
  const dismissedAt = dismissedPendingMap.get(key)
  if (dismissedAt && now - dismissedAt < DISMISSED_PENDING_TTL_MS) return false
  const existing = pendingClientsMap.get(key)
  if (existing) {
    existing.lastSeen = now
    existing.count += 1
    return false
  }
  pendingClientsMap.set(key, { name: cleaned, firstSeen: now, lastSeen: now, count: 1 })
  return true
}

export function dismissPendingClient(rawName: string): void {
  const key = rawName.trim().toLowerCase()
  if (!key) return
  const removed = pendingClientsMap.delete(key)
  dismissedPendingMap.set(key, Date.now())
  if (removed) emitState()
}

function addConnectedPeer(rawName: string): boolean {
  const canonical = resolveCanonicalPeerName(rawName)
  if (!canonical) return false
  const lower = canonical.toLowerCase()
  if (lower === normalizeHostName()) return false
  pendingClientsMap.delete(rawName.trim().toLowerCase())
  pendingClientsMap.delete(lower)
  for (const existing of connectedPeers) {
    if (existing.toLowerCase() === lower) return false
  }
  connectedPeers.add(canonical)
  return true
}

function removeConnectedPeer(rawName: string): boolean {
  const canonical = resolveCanonicalPeerName(rawName)
  const targets = new Set([rawName.trim().toLowerCase(), canonical.toLowerCase()].filter(Boolean))
  let removed = false
  for (const existing of Array.from(connectedPeers)) {
    if (targets.has(existing.toLowerCase())) {
      connectedPeers.delete(existing)
      removed = true
    }
  }
  return removed
}

function parseCoreOutputLine(
  line: string,
  fallbackLevel: DeskflowLogEntry['level'],
  child?: ChildProcess,
  port?: number,
): void {
  const trimmed = line.trim()
  if (!trimmed) return

  let level = fallbackLevel
  if (/\b(ERROR|CRIT|FATAL)\b/i.test(trimmed)) level = 'error'
  else if (/\bWARN(ING)?\b/i.test(trimmed)) level = 'warn'
  else if (/\bDEBUG\b/i.test(trimmed)) level = 'debug'

  pushLog(level, trimmed)

  // 端口被占时 deskflow-core 会卡住 10 秒再抛 SIGABRT，这里立刻兜底终止并给出可读提示
  if (/address already in use|cannot listen for clients/i.test(trimmed)) {
    const p = port || currentConfigRef?.port || 24800
    lastError = `端口 ${p} 已被占用，请关闭其他占用程序或在右侧「设备」面板更换端口后重试`
    emitState()
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore */
      }
    }
    return
  }

  // 提取客户端连接 / 断开（兼容带双引号、单引号或无引号的屏幕名）
  const connMatch = trimmed.match(/client\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+has connected/i)
  if (connMatch) {
    const peerName = connMatch[1] || connMatch[2] || connMatch[3] || ''
    if (addConnectedPeer(peerName)) emitState()
    return
  }
  const discMatch = trimmed.match(/client\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+has disconnected/i)
  if (discMatch) {
    const peerName = discMatch[1] || discMatch[2] || discMatch[3] || ''
    if (removeConnectedPeer(peerName)) emitState()
    return
  }

  // 客户端连上服务端
  if (/connected to server/i.test(trimmed)) {
    const host = currentConfigRef?.remoteHost || 'server'
    connectedPeers = new Set([host])
    emitState()
    return
  }
  if (/disconnected from server/i.test(trimmed)) {
    connectedPeers.clear()
    emitState()
    return
  }

  // 鼠标跨屏切换（switch / jump）：若目标或来源为远端屏幕，顺带补录为已连接以防漏掉连接事件
  const switchMatch = trimmed.match(
    /(?:switch|jump)\s+from\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+to\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i,
  )
  if (switchMatch) {
    const fromScreen = switchMatch[1] || switchMatch[2] || switchMatch[3] || ''
    const toScreen = switchMatch[4] || switchMatch[5] || switchMatch[6] || ''
    activeScreen = resolveCanonicalPeerName(toScreen) || toScreen
    if (activeRole === 'server') {
      addConnectedPeer(fromScreen)
      addConnectedPeer(toScreen)
    }
    emitState()
    return
  }

  // 服务端检测到未配置的陌生子机尝试握手，记录为待纳管设备供前端一键挂入拓扑
  if (activeRole === 'server') {
    const unrecMatch = trimmed.match(
      /(?:unrecogni[sz]ed client name|refusing client|unknown client)\s+(?:"([^"]+)"|'([^']+)'|([^\s,]+))/i,
    )
    if (unrecMatch) {
      const pendingName = unrecMatch[1] || unrecMatch[2] || unrecMatch[3] || ''
      if (recordPendingClient(pendingName)) emitState()
      return
    }
  }

  // 兜底：服务端收到某屏幕剪贴板同步事件时，同样证明该对端处于已连接状态
  if (activeRole === 'server') {
    const clipMatch = trimmed.match(/screen\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+grabbed clipboard/i)
    if (clipMatch) {
      const screenName = clipMatch[1] || clipMatch[2] || clipMatch[3] || ''
      if (addConnectedPeer(screenName)) emitState()
    }
  }
}

function isManagedByService(config: DeskflowConfig | null): boolean {
  const role = config?.role || 'server'
  return role === 'client' && !coreProcess && lastServiceInspect.state.installed && lastServiceInspect.state.running
}

function pollSystemServiceOnce(forceEmit = false): void {
  const prev = lastServiceInspect.state
  const next = systemService.inspectSystemService()
  lastServiceInspect = next

  const changed =
    prev.installed !== next.state.installed ||
    prev.running !== next.state.running ||
    prev.remoteHost !== next.state.remoteHost ||
    prev.computerName !== next.state.computerName ||
    prev.port !== next.state.port ||
    prev.busy !== next.state.busy ||
    prev.error !== next.state.error

  const cfg = currentConfigRef
  const managedNow = isManagedByService(cfg)

  if (managedNow) {
    const delta = systemService.readServiceLogDelta(serviceLogOffset)
    serviceLogOffset = delta.nextOffset
    for (const line of delta.lines) {
      parseCoreOutputLine(line, 'info')
    }
    if (cfg && cfg.enableClipboard && !serviceClipboardStarted) {
      serviceClipboardStarted = true
      void clipboardSync.startClipboardSync(cfg, pushLog)
    }
  } else {
    if (serviceClipboardStarted && !coreProcess) {
      serviceClipboardStarted = false
      void clipboardSync.stopClipboardSync()
    }
    if (prev.running && !next.state.running && !coreProcess) {
      connectedPeers.clear()
    }
  }

  if (changed || forceEmit) {
    emitState()
  }
}

export function ensureSystemServiceMonitor(): void {
  lastServiceInspect = systemService.inspectSystemService()
  if (!lastServiceInspect.state.installed) {
    stopSystemServiceMonitor()
    return
  }
  if (!serviceWatchTimer) {
    serviceLogOffset = -1
    pollSystemServiceOnce(false)
    serviceWatchTimer = setInterval(() => pollSystemServiceOnce(false), 3000)
  } else {
    pollSystemServiceOnce(false)
  }
}

export function stopSystemServiceMonitor(): void {
  if (serviceWatchTimer) {
    clearInterval(serviceWatchTimer)
    serviceWatchTimer = null
  }
  serviceLogOffset = -1
}

export function refreshSystemServiceState(): DeskflowRuntimeState {
  lastServiceInspect = systemService.inspectSystemService()
  if (lastServiceInspect.state.installed) {
    ensureSystemServiceMonitor()
  } else {
    stopSystemServiceMonitor()
  }
  const snap = getRuntimeState(currentConfigRef || defaultDeskflowConfig())
  emitState()
  return snap
}

export async function installOrSyncSystemService(
  config: DeskflowConfig,
): Promise<{ ok: boolean; error?: string }> {
  currentConfigRef = config
  // 切换为系统常驻服务前先停掉应用内子进程，避免双实例争抢设备
  if (coreProcess) {
    await stopCore()
  }
  const res = await systemService.installOrUpdateSystemService(config, {
    ensureMacCoreApp: async () => {
      const cachedApp = path.join(deskflowDir(), 'Deskflow.app')
      if (existsSync(path.join(cachedApp, 'Contents', 'MacOS', 'deskflow-core'))) {
        return { ok: true, appPath: cachedApp }
      }
      const installed = await installCore(false)
      if (!installed.ok) return { ok: false, error: installed.error }
      if (existsSync(path.join(cachedApp, 'Contents', 'MacOS', 'deskflow-core'))) {
        return { ok: true, appPath: cachedApp }
      }
      return { ok: false, error: '核心下载完成后未找到 Deskflow.app' }
    },
    ensureWinMsiPackage: async (target: DeskflowDeployTarget) => {
      const existing = lanDeploy.getCachedDeployPackagePath(target)
      if (existing) return { ok: true, msiPath: existing }
      const cached = await lanDeploy.cacheDeployPackage(target, false)
      if (!cached.ok) return { ok: false, error: cached.error }
      const msiPath = lanDeploy.getCachedDeployPackagePath(target)
      if (!msiPath) return { ok: false, error: 'MSI 安装包缓存后未找到文件' }
      return { ok: true, msiPath }
    },
    onStateChanged: () => {
      lastServiceInspect = systemService.inspectSystemService()
      emitState()
    },
    onLog: pushLog,
  })

  serviceLogOffset = -1
  connectedPeers.clear()
  lastServiceInspect = systemService.inspectSystemService()
  if (res.ok) {
    lastError = ''
    ensureSystemServiceMonitor()
  } else if (res.error) {
    lastError = res.error
  }
  emitState()
  return res
}

export async function uninstallLocalSystemService(): Promise<{ ok: boolean; error?: string }> {
  const res = await systemService.uninstallSystemService(
    () => {
      lastServiceInspect = systemService.inspectSystemService()
      emitState()
    },
    pushLog,
  )
  lastServiceInspect = systemService.inspectSystemService()
  if (!lastServiceInspect.state.installed) {
    stopSystemServiceMonitor()
    connectedPeers.clear()
    if (serviceClipboardStarted && !coreProcess) {
      serviceClipboardStarted = false
      await clipboardSync.stopClipboardSync()
    }
  }
  emitState()
  return res
}

export async function startCore(config: DeskflowConfig): Promise<{ ok: boolean; error?: string }> {
  currentConfigRef = config
  lastServiceInspect = systemService.inspectSystemService()

  // 被控端若已安装系统常驻服务，直接托管系统服务，不再额外拉起应用内子进程
  if (config.role === 'client' && lastServiceInspect.state.installed) {
    if (coreProcess) {
      await stopCore()
    }
    if (!lastServiceInspect.state.running) {
      const res = await systemService.startSystemService(
        () => {
          lastServiceInspect = systemService.inspectSystemService()
          emitState()
        },
        pushLog,
      )
      lastServiceInspect = systemService.inspectSystemService()
      if (!res.ok) {
        lastError = res.error || '启动系统常驻服务失败'
        emitState()
        return res
      }
    }
    lastError = ''
    ensureSystemServiceMonitor()
    emitState()
    return { ok: true }
  }

  if (coreProcess) {
    await stopCore()
  }

  const resolved = resolveCoreBinary(config.customBinaryPath)
  if (!resolved.path) {
    const msg = '尚未安装 Deskflow 核心，请先点击「安装核心」或选择已安装的 deskflow-core'
    lastError = msg
    emitState()
    return { ok: false, error: msg }
  }

  if (config.role === 'client' && !config.remoteHost.trim()) {
    const msg = '被控端模式需要填写主机 IP 地址'
    lastError = msg
    emitState()
    return { ok: false, error: msg }
  }

  if (config.role === 'server' && config.peers.length === 0) {
    pushLog('warn', '尚未添加任何被控端屏幕，服务仍会监听，但需添加屏幕后鼠标才能滑过去')
  }

  if (config.tlsEnabled) {
    try {
      ensureTlsCertificate()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError = msg
      pushLog('error', msg)
      emitState()
      return { ok: false, error: msg }
    }
  }

  mkdirSync(deskflowDir(), { recursive: true })
  const topoPath = serverTopologyConfPath()
  const iniPath = settingsIniPath()

  // 先清理上次热重载或异常退出残留的 devNotes 专属 deskflow-core，避免端口自占
  const killedOrphans = await cleanupOrphanCoreProcesses(iniPath)

  // 主机模式启动前预检端口，避免拉起必败进程后卡住 10 秒才 SIGABRT
  if (config.role === 'server') {
    const port = config.port || 24800
    let free = await isPortAvailable(port, config.bindInterface)
    if (!free && killedOrphans.length > 0) {
      for (let i = 0; i < 8 && !free; i++) {
        await sleep(150)
        free = await isPortAvailable(port, config.bindInterface)
      }
    }
    if (!free) {
      const owner = inspectPortOwner(port)
      const ownerHint = owner
        ? owner.name
          ? `（${owner.name}，PID ${owner.pid}）`
          : `（PID ${owner.pid}）`
        : ''
      const msg = `端口 ${port} 已被其他程序占用${ownerHint}。请先关闭占用程序，或在右侧「设备」面板更换端口后重试`
      lastError = msg
      pushLog('error', msg)
      emitState()
      return { ok: false, error: msg }
    }
  }

  writeFileSync(topoPath, buildServerTopologyConf(config), 'utf8')
  writeFileSync(
    iniPath,
    buildDeskflowSettingsIni(config, {
      serverTopologyConfPath: topoPath,
      tlsCertPath: tlsCertPath(),
      // 两端都运行 devNotes，剪贴板统一走 devNotes 通道，避免 Deskflow 原生格式覆盖图片与文件。
      disableNativeClipboard: true,
    }),
    'utf8',
  )

  lastError = ''
  connectedPeers.clear()
  pendingClientsMap.clear()
  dismissedPendingMap.clear()
  activeScreen = sanitizeScreenName(config.computerName)
  stopping = false

  const args = [config.role, '--new-instance', '--settings', iniPath]
  pushLog('info', `启动 deskflow-core（${config.role === 'server' ? '主机' : '被控端'} · 端口 ${config.port}）`)

  try {
    const child = spawn(resolved.path, args, {
      cwd: path.dirname(resolved.path),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    coreProcess = child
    activeRole = config.role
    startedAt = Date.now()
    if (child.pid) {
      try {
        writeFileSync(corePidPath(), String(child.pid), 'utf8')
      } catch {
        /* ignore */
      }
    }
    emitState()

    let stdoutBuf = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      const parts = stdoutBuf.split(/\r?\n/)
      stdoutBuf = parts.pop() ?? ''
      for (const line of parts) parseCoreOutputLine(line, 'info', child, config.port)
    })

    let stderrBuf = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8')
      const parts = stderrBuf.split(/\r?\n/)
      stderrBuf = parts.pop() ?? ''
      for (const line of parts) parseCoreOutputLine(line, 'warn', child, config.port)
    })

    child.once('error', (err) => {
      clearPidFileIfMatch(child.pid)
      if (coreProcess !== child) return
      lastError = err.message
      pushLog('error', `进程启动异常：${err.message}`)
      coreProcess = null
      activeRole = null
      startedAt = null
      connectedPeers.clear()
      pendingClientsMap.clear()
      emitState()
    })

    child.once('exit', (code, signal) => {
      if (stdoutBuf) parseCoreOutputLine(stdoutBuf, 'info', child, config.port)
      if (stderrBuf) parseCoreOutputLine(stderrBuf, 'warn', child, config.port)
      clearPidFileIfMatch(child.pid)
      if (coreProcess !== child) return
      const wasStopping = stopping
      coreProcess = null
      activeRole = null
      startedAt = null
      connectedPeers.clear()
      pendingClientsMap.clear()
      if (!wasStopping && code !== 0) {
        if (!lastError) {
          lastError = `核心异常退出（code=${code ?? 'null'}, signal=${signal ?? 'none'}）`
          pushLog('error', lastError)
        }
      } else {
        pushLog('info', 'Deskflow 核心已停止')
      }
      void clipboardSync.stopClipboardSync()
      stopping = false
      emitState()
    })

    // 与键鼠共享同启同停：由 devNotes 双向同步 UTF-8 文本与标准 PNG 图片
    void clipboardSync.startClipboardSync(config, pushLog)
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    lastError = msg
    pushLog('error', `无法拉起核心：${msg}`)
    emitState()
    return { ok: false, error: msg }
  }
}

export async function stopCore(options?: { includeSystemService?: boolean }): Promise<void> {
  await clipboardSync.stopClipboardSync()
  serviceClipboardStarted = false

  if (options?.includeSystemService && isManagedByService(currentConfigRef)) {
    await systemService.stopSystemService(
      () => {
        lastServiceInspect = systemService.inspectSystemService()
        emitState()
      },
      pushLog,
    )
    lastServiceInspect = systemService.inspectSystemService()
    connectedPeers.clear()
    emitState()
    return
  }

  if (!coreProcess) return
  const proc = coreProcess
  stopping = true
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      resolve()
    }, 2500)
    proc.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      proc.kill('SIGTERM')
    } catch {
      clearTimeout(timer)
      resolve()
    }
  })
  clearPidFileIfMatch(proc.pid)
  if (coreProcess === proc) {
    coreProcess = null
    activeRole = null
    startedAt = null
    connectedPeers.clear()
    pendingClientsMap.clear()
  }
  emitState()
}

/* ---------------- 局域网 UDP 设备发现 ---------------- */

function broadcastPresence(): void {
  if (!udpSocket) return
  const cfg = currentConfigRef || defaultDeskflowConfig()
  const ips = getLocalIpv4List()
  if (ips.length === 0) return
  const payload = Buffer.from(
    JSON.stringify({
      magic: DISCOVERY_MAGIC,
      id: instanceId,
      name: sanitizeScreenName(cfg.computerName),
      ip: ips[0],
      port: cfg.port || 24800,
      role: activeRole || cfg.role,
      platform: process.platform,
    }),
  )
  try {
    udpSocket.send(payload, 0, payload.length, DISCOVERY_PORT, '255.255.255.255')
  } catch {
    /* 部分网络环境禁止广播，静默忽略 */
  }
}

function pruneStalePeers(): void {
  const now = Date.now()
  let changed = false
  for (const [id, peer] of discoveredMap.entries()) {
    if (now - peer.lastSeen > PEER_TTL_MS) {
      discoveredMap.delete(id)
      changed = true
    }
  }
  if (changed) emitState()
}

export function startDiscovery(): void {
  if (udpSocket) {
    broadcastPresence()
    return
  }
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', () => {
      /* 端口被占时静默降级，用户仍可手动输 IP */
      try {
        sock.close()
      } catch {
        /* ignore */
      }
      if (udpSocket === sock) udpSocket = null
    })
    sock.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8'))
        if (data?.magic !== DISCOVERY_MAGIC || !data.id || data.id === instanceId) return
        const peer: DeskflowDiscoveredPeer = {
          id: String(data.id),
          name: sanitizeScreenName(String(data.name || rinfo.address)),
          ip: rinfo.address || String(data.ip || ''),
          port: Number(data.port) || 24800,
          role: data.role === 'client' ? 'client' : 'server',
          platform: String(data.platform || 'unknown'),
          lastSeen: Date.now(),
        }
        const prev = discoveredMap.get(peer.id)
        discoveredMap.set(peer.id, peer)
        if (!prev || prev.ip !== peer.ip || prev.name !== peer.name || prev.role !== peer.role) {
          emitState()
        }
      } catch {
        /* 忽略非本协议数据包 */
      }
    })
    sock.bind(DISCOVERY_PORT, () => {
      try {
        sock.setBroadcast(true)
      } catch {
        /* ignore */
      }
      broadcastPresence()
    })
    udpSocket = sock
    discoveryTimer = setInterval(() => {
      broadcastPresence()
      pruneStalePeers()
    }, 3500)
  } catch {
    /* ignore */
  }
}

export function stopDiscovery(): void {
  if (discoveryTimer) {
    clearInterval(discoveryTimer)
    discoveryTimer = null
  }
  if (udpSocket) {
    try {
      udpSocket.close()
    } catch {
      /* ignore */
    }
    udpSocket = null
  }
}

export function triggerDiscoveryScan(): void {
  startDiscovery()
  broadcastPresence()
  pruneStalePeers()
}

/* ---------------- 状态快照与退出清理 ---------------- */

export function getRuntimeState(config: DeskflowConfig): DeskflowRuntimeState {
  const resolved = resolveCoreBinary(config.customBinaryPath)
  const managed = isManagedByService(config)
  const effectiveRunning = Boolean(coreProcess) || managed
  const effectiveRole: DeskflowRole | null = coreProcess
    ? activeRole
    : managed
      ? 'client'
      : null
  return {
    coreInstalled: Boolean(resolved.path),
    coreSource: resolved.source,
    coreVersion: resolved.version,
    coreBinaryPath: resolved.path,
    downloading,
    downloadPct,
    downloadStage,
    running: effectiveRunning,
    managedByService: managed,
    role: effectiveRole,
    pid: coreProcess?.pid ?? (managed ? lastServiceInspect.pid : null),
    startedAt,
    connectedPeers: Array.from(connectedPeers),
    activeScreen,
    lastError,
    localIps: getLocalIpv4List(),
    platform: process.platform,
    accessibilityTrusted: checkAccessibilityTrusted(),
    tlsFingerprint: config.tlsEnabled ? readTlsFingerprint() : '',
    discoveredPeers: Array.from(discoveredMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    pendingClients: Array.from(pendingClientsMap.values())
      .filter((item) => !isConfiguredPeerName(item.name))
      .sort((a, b) => b.lastSeen - a.lastSeen),
    service: lastServiceInspect.state,
  }
}

export async function shutdownDeskflow(): Promise<void> {
  stopDiscovery()
  stopSystemServiceMonitor()
  // 应用退出或更新重启时只停应用内子进程，绝不停止系统常驻服务，保证更新空窗期键鼠不断联
  await stopCore({ includeSystemService: false })
}
