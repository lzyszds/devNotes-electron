/*
 * Deskflow 核心二进制管理与应用内子进程生命周期。
 *
 * 重构为对等模型后的职责收敛：
 * 1. 只负责 deskflow-core 二进制探测/按需下载、孤儿进程清理、端口预检与子进程启停；
 * 2. 去掉了系统服务托管分支与陌生子机日志解析，统一走应用内子进程；
 * 3. 日志仍会实时收集供排查，同时解析焦点屏幕与数据通道连通状态（设备在线状态由 peerLink 心跳主控）。
 */
import { app, shell, systemPreferences } from 'electron'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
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
import { WIN_RUNTIME_DIR } from './systemService'
import type {
  DeskflowCoreConfig,
  DeskflowCoreSource,
  DeskflowLogEntry,
  DeskflowRole,
} from './types'

export const DESKFLOW_VERSION = '1.27.0'
const RELEASE_HOST = `https://github.com/deskflow/deskflow/releases/download/v${DESKFLOW_VERSION}`
const RELEASE_MIRRORS = ['', 'https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/']
const CORE_STAMP = '.core-version'
const LOG_RING_LIMIT = 400
const DUPLICATE_LOG_SUPPRESS_MS = 5000
/** macOS 上 Deskflow v1.27 每次键鼠事件都会刷屏的无害告警，直接过滤避免 IPC 洪峰拖卡渲染层 */
const NOISY_CORE_LOG_PATTERNS = [
  /can't get the active group, use the first group instead/i,
]
const recentLogAt = new Map<string, number>()

let coreProcess: ChildProcess | null = null
let activeRole: DeskflowRole | null = null
let activeLaunchConfig: DeskflowCoreConfig | null = null
let startedAt: number | null = null
let stopping = false
let downloading = false
let downloadPct = 0
let downloadStage = ''
let lastError = ''
let activeScreen = ''
const connectedDataScreens = new Set<string>()
let logSeq = 1
const logRing: DeskflowLogEntry[] = []

const changeListeners = new Set<() => void>()
const logListeners = new Set<(entry: DeskflowLogEntry) => void>()
const unexpectedExitListeners = new Set<
  (info: { code: number | null; signal: NodeJS.Signals | null }) => void
>()

/* ---------------- 路径 ---------------- */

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

/* ---------------- 日志与变化通知 ---------------- */

export function getLogs(): DeskflowLogEntry[] {
  return [...logRing]
}

export function clearLogs(): void {
  logRing.length = 0
}

export function subscribeCoreChange(cb: () => void): () => void {
  changeListeners.add(cb)
  return () => changeListeners.delete(cb)
}

export function subscribeLog(cb: (entry: DeskflowLogEntry) => void): () => void {
  logListeners.add(cb)
  return () => logListeners.delete(cb)
}

export function subscribeUnexpectedExit(
  cb: (info: { code: number | null; signal: NodeJS.Signals | null }) => void,
): () => void {
  unexpectedExitListeners.add(cb)
  return () => unexpectedExitListeners.delete(cb)
}

export function pushLog(level: DeskflowLogEntry['level'], text: string): void {
  const cleaned = text.trim()
  if (!cleaned) return
  if (NOISY_CORE_LOG_PATTERNS.some((re) => re.test(cleaned))) return
  const now = Date.now()
  // 去掉开头的 ISO 时间戳做去重键，避免同类高频告警每秒几十次灌满 IPC
  const dedupKey = `${level}:${cleaned.replace(/^\[[^\]]+\]\s*/, '')}`
  const lastTs = recentLogAt.get(dedupKey)
  if (lastTs && now - lastTs < DUPLICATE_LOG_SUPPRESS_MS) return
  recentLogAt.set(dedupKey, now)
  if (recentLogAt.size > 120) {
    for (const [k, ts] of recentLogAt.entries()) {
      if (now - ts > DUPLICATE_LOG_SUPPRESS_MS) recentLogAt.delete(k)
    }
  }
  const entry: DeskflowLogEntry = { id: logSeq++, ts: now, level, text: cleaned }
  logRing.push(entry)
  if (logRing.length > LOG_RING_LIMIT) {
    logRing.splice(0, logRing.length - LOG_RING_LIMIT)
  }
  for (const cb of logListeners) cb(entry)
}

function notifyChanged(): void {
  for (const cb of changeListeners) cb()
}

/* ---------------- 权限 ---------------- */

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
      WIN_RUNTIME_DIR ? path.join(WIN_RUNTIME_DIR, 'deskflow-core.exe') : '',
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
    const copyRes = spawnSync('ditto', [sourceApp, targetAppDir], { encoding: 'utf8', timeout: 120000 })
    if (copyRes.status !== 0) {
      throw new Error(`复制 Deskflow.app 失败：${copyRes.stderr || '未知错误'}`)
    }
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
    notifyChanged()
    return { ok: true }
  }

  downloading = true
  downloadPct = 5
  downloadStage = `正在下载 Deskflow v${DESKFLOW_VERSION}...`
  lastError = ''
  notifyChanged()

  const tempDir = path.join(os.tmpdir(), `devnotes-deskflow-dl-${process.pid}-${Date.now()}`)
  mkdirSync(tempDir, { recursive: true })

  try {
    const { asset, kind } = platformAssetName()
    const archivePath = path.join(tempDir, asset)
    pushLog('info', `开始下载 ${asset}（支持多镜像自动回退）`)

    await downloadReleaseAsset(asset, archivePath, false, (pct) => {
      downloadPct = Math.max(5, Math.min(80, Math.round(pct * 0.8)))
      notifyChanged()
    })

    downloadPct = 82
    downloadStage = '正在校验安装包完整性...'
    notifyChanged()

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
    downloadStage = kind === 'dmg' ? '正在解压 Deskflow.app...' : '正在解压便携包...'
    notifyChanged()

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
    notifyChanged()
  }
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

/* ---------------- 日志收集与焦点辅助解析 ---------------- */

function parseCoreOutputLine(
  line: string,
  fallbackLevel: DeskflowLogEntry['level'],
  child: ChildProcess,
  port: number,
): void {
  const trimmed = line.trim()
  if (!trimmed) return

  let level = fallbackLevel
  if (/\b(ERROR|CRIT|FATAL)\b/i.test(trimmed)) level = 'error'
  else if (/\bWARN(ING)?\b/i.test(trimmed)) level = 'warn'
  else if (/\bDEBUG\b/i.test(trimmed)) level = 'debug'

  pushLog(level, trimmed)

  if (/address already in use|cannot listen for clients/i.test(trimmed)) {
    lastError = `数据端口 ${port} 已被其他程序占用，请关闭占用该端口的程序后重试`
    notifyChanged()
    if (!child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        /* ignore */
      }
    }
    return
  }

  // 数据通道连上 / 断开（仅作辅助标识，设备在线态仍以控制通道心跳为准）
  const connMatch = trimmed.match(/client\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+has connected/i)
  if (connMatch) {
    const screen = (connMatch[1] || connMatch[2] || connMatch[3] || '').trim().toLowerCase()
    if (screen) {
      connectedDataScreens.add(screen)
      notifyChanged()
    }
    return
  }
  const discMatch = trimmed.match(/client\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+has disconnected/i)
  if (discMatch) {
    const screen = (discMatch[1] || discMatch[2] || discMatch[3] || '').trim().toLowerCase()
    if (screen && connectedDataScreens.delete(screen)) {
      notifyChanged()
    }
    return
  }
  if (/connected to server/i.test(trimmed)) {
    connectedDataScreens.add('__server__')
    notifyChanged()
    return
  }
  if (/disconnected from server/i.test(trimmed)) {
    connectedDataScreens.delete('__server__')
    notifyChanged()
    return
  }

  const switchMatch = trimmed.match(
    /(?:switch|jump)\s+from\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+to\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i,
  )
  if (switchMatch) {
    const toScreen = (switchMatch[4] || switchMatch[5] || switchMatch[6] || '').trim()
    if (toScreen) {
      activeScreen = toScreen
      notifyChanged()
    }
  }
}

/* ---------------- 进程启停（统一应用内子进程路径） ---------------- */

export async function startCore(config: DeskflowCoreConfig): Promise<{ ok: boolean; error?: string }> {
  if (coreProcess) {
    await stopCore()
  }

  const resolved = resolveCoreBinary(config.customBinaryPath)
  if (!resolved.path) {
    const msg = '尚未安装 Deskflow 核心，请先点击「安装核心」'
    lastError = msg
    notifyChanged()
    return { ok: false, error: msg }
  }

  if (config.role === 'client' && !config.remoteHost.trim()) {
    const msg = '缺少操作端 IP 地址，无法连接'
    lastError = msg
    notifyChanged()
    return { ok: false, error: msg }
  }

  mkdirSync(deskflowDir(), { recursive: true })
  const topoPath = serverTopologyConfPath()
  const iniPath = settingsIniPath()

  const killedOrphans = await cleanupOrphanCoreProcesses(iniPath)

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
      const msg = `数据端口 ${port} 已被其他程序占用${ownerHint}，请关闭占用程序后重试`
      lastError = msg
      pushLog('error', msg)
      notifyChanged()
      return { ok: false, error: msg }
    }
  }

  writeFileSync(topoPath, buildServerTopologyConf(config), 'utf8')
  writeFileSync(
    iniPath,
    buildDeskflowSettingsIni(config, {
      serverTopologyConfPath: topoPath,
      tlsCertPath: tlsCertPath(),
      // 两端均运行 devNotes，剪贴板统一走 devNotes HTTP 通道（支持文本/图片/文件）
      disableNativeClipboard: true,
    }),
    'utf8',
  )

  lastError = ''
  connectedDataScreens.clear()
  activeScreen = sanitizeScreenName(config.computerName)
  stopping = false

  const args = [config.role, '--new-instance', '--settings', iniPath]
  pushLog('info', `启动 deskflow-core（${config.role === 'server' ? '操作端' : '被控端'} · 端口 ${config.port}）`)

  try {
    const child = spawn(resolved.path, args, {
      cwd: path.dirname(resolved.path),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    coreProcess = child
    activeRole = config.role
    activeLaunchConfig = config
    startedAt = Date.now()
    if (child.pid) {
      try {
        writeFileSync(corePidPath(), String(child.pid), 'utf8')
      } catch {
        /* ignore */
      }
    }
    notifyChanged()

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
      pushLog('error', `核心进程启动异常：${err.message}`)
      coreProcess = null
      activeRole = null
      activeLaunchConfig = null
      startedAt = null
      connectedDataScreens.clear()
      notifyChanged()
    })

    child.once('exit', (code, signal) => {
      if (stdoutBuf) parseCoreOutputLine(stdoutBuf, 'info', child, config.port)
      if (stderrBuf) parseCoreOutputLine(stderrBuf, 'warn', child, config.port)
      clearPidFileIfMatch(child.pid)
      if (coreProcess !== child) return
      const wasStopping = stopping
      coreProcess = null
      activeRole = null
      activeLaunchConfig = null
      startedAt = null
      connectedDataScreens.clear()
      if (!wasStopping && code !== 0) {
        if (!lastError) {
          lastError = `核心异常退出（code=${code ?? 'null'}, signal=${signal ?? 'none'}）`
          pushLog('error', lastError)
        }
        for (const cb of unexpectedExitListeners) cb({ code, signal })
      } else {
        pushLog('info', 'Deskflow 核心已停止')
      }
      void clipboardSync.stopClipboardSync()
      stopping = false
      notifyChanged()
    })

    void clipboardSync.startClipboardSync(config, pushLog)
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    lastError = msg
    pushLog('error', `无法拉起核心：${msg}`)
    notifyChanged()
    return { ok: false, error: msg }
  }
}

export async function stopCore(): Promise<void> {
  await clipboardSync.stopClipboardSync()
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
    activeLaunchConfig = null
    startedAt = null
    connectedDataScreens.clear()
  }
  notifyChanged()
}

export function updateRunningClipboardConfig(enableClipboard: boolean, clipboardSizeKb: number): void {
  if (!activeLaunchConfig) return
  activeLaunchConfig = {
    ...activeLaunchConfig,
    enableClipboard,
    clipboardSizeKb,
  }
  clipboardSync.updateClipboardSyncConfig(activeLaunchConfig)
}

/* ---------------- 运行态读取 ---------------- */

export function getCoreSnapshot(customBinaryPath?: string) {
  const resolved = resolveCoreBinary(customBinaryPath)
  return {
    coreInstalled: Boolean(resolved.path),
    coreSource: resolved.source,
    coreVersion: resolved.version,
    coreBinaryPath: resolved.path,
    downloading,
    downloadPct,
    downloadStage,
    coreRunning: Boolean(coreProcess),
    activeRole,
    pid: coreProcess?.pid ?? null,
    startedAt,
    activeScreen,
    lastError,
    connectedDataScreens: new Set(connectedDataScreens),
  }
}

export function setLastCoreError(msg: string): void {
  lastError = msg
  notifyChanged()
}
