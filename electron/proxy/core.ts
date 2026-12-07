/*
 * sing-box 核心生命周期管理。
 *
 * 三条铁律（对应规划第 7 节「绝不让用户断网」）：
 * 1. 新配置先 `sing-box check -c` 预校验，校验不过就抛错，绝不动正在跑的进程；
 * 2. 任何时候核心退出（崩溃 / 被杀 / 正常 stop），只要不是我们主动平滑重载，都还原系统代理；
 * 3. 平滑重载时系统代理保持指向本机端口不动 —— 端口没变，摘一次再挂一次就是几秒的断流。
 *
 * 模块状态沿用旧版 proxyClient.ts 的写法（模块级可变状态 + 单例回调），
 * 因为主进程里核心本来就只有一个。
 */
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import https from 'https'
import net from 'net'
import path, { join } from 'path'
import type Store from 'electron-store'
import { getSystemProxy, setSystemProxy, type SystemProxyConfig } from '../systemProxy'
import * as clashApi from './clashApi'
import { buildConfigFor, resolveChain } from './configBuilder'
import {
  activeProfile,
  getActiveNodeTag,
  getLocalPort,
  getRouteMode,
  GROUP,
  listNodes,
  nodeTag,
  persistRouteMode,
  persistLocalPort,
} from './store'
import type { CoreLogEntry, ProxyNode, ProxyRouteMode, ProxyRuntimeState } from './types'

/** 与 scripts/fetch-singbox.mjs 保持一致：内置二进制按这个版本放置，版本不符会重新安装 */
export const CORE_VERSION = '1.14.2'
const RELEASE_HOST = 'https://github.com/SagerNet/sing-box/releases/download'
/** 空字符串是直连 GitHub，其余为国内可用反代，直连失败时依次回退 */
const RELEASE_MIRRORS = ['', 'https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/']
const CORE_STAMP = '.core-version'
/*
 * 缓存目录的修复标记。cache_file 没写 path 的版本会把 cache.db 丢进进程工作目录；
 * 有的环境（root / 受限容器挂载）里工作目录恰好可写，cache.db 就落在那里成了孤儿文件，
 * 换个启动方式又变成只读。配置改对之后打上前缀标记，下次 ensureCore 时把可写的旧文件收走。
 */
const CACHE_LAYOUT_STAMP = '.cache-layout'
const CACHE_LAYOUT_VERSION = 'path-in-userdata'
const LOG_RING = 500
const START_TIMEOUT = 15000

/* ---------------- 模块状态 ---------------- */

let coreProcess: ChildProcess | null = null
let activeStore: Store | null = null
let stopping = false
/** 平滑重载期间为 true：旧进程的 exit 事件不应该触发系统代理还原，也不该报错 */
let reloading = false
/** 核心已就绪缓存：ensureCore 每次都要检查文件，缓存一下减少磁盘 IO */
let readyBinary: string | null = null
let ensuredVersion = ''
let busy = false
let busyText: string | undefined
let lastError = ''
let tunActive = false
let mitmActive = false
/** 外部（MITM 引擎）挂口的系统代理接管：MITM 监听前置端口时系统代理要指向它而不是 mixed */
let systemProxyOverride: ((store: Store) => { port: number } | null) | null = null

const logRing: CoreLogEntry[] = []
const logSubscribers = new Set<(entry: CoreLogEntry) => void>()

/* ---------------- 二进制管理 ---------------- */

export function coreDir(): string {
  return path.join(app.getPath('userData'), 'proxy-core')
}

export function coreBinaryName(): string {
  return process.platform === 'win32' ? 'sing-box.exe' : 'sing-box'
}

export function coreBinary(): string {
  return path.join(coreDir(), coreBinaryName())
}

export function configPath(): string {
  return path.join(coreDir(), 'active-config.json')
}

/*
 * 随仓库携带的核心位置：只在开发态兜底（没联网、或开发者手动跑过 proxy:core）。
 * 发行版刻意不内置内核：内核约 80MB，打进安装包会让每个安装包都多背几十 MB，
 * 而且每次换内核都让 blockmap 差量失效。发行版统一「首次使用下载一次、常驻 userData 缓存」。
 */
function findBundledCore(): string | null {
  if (app.isPackaged) return null
  const exe = coreBinaryName()
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'proxy-core', `${process.platform}-${process.arch}`, exe),
    path.join(app.getAppPath(), 'resources', 'proxy-core', exe),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/** 把内置核心复制到用户目录后再执行，避免直接跑只读路径里的二进制 */
function installBundledCore(bundled: string): string {
  const binary = coreBinary()
  mkdirSync(coreDir(), { recursive: true })
  copyFileSync(bundled, binary)
  if (process.platform !== 'win32') chmodSync(binary, 0o755)
  writeFileSync(path.join(coreDir(), CORE_STAMP), CORE_VERSION)
  return binary
}

function platformArchive(): { name: string; executable: string; kind: 'tar.gz' | 'zip' } {
  const platformMap = { darwin: 'darwin', win32: 'windows', linux: 'linux' } as const
  const archMap = { arm64: 'arm64', x64: 'amd64', ia32: '386', arm: 'armv7' } as const
  const platform = platformMap[process.platform as keyof typeof platformMap]
  const arch = archMap[process.arch as keyof typeof archMap]
  if (!platform || !arch) throw new Error(`sing-box 不支持当前平台：${process.platform}/${process.arch}`)
  const suffix = platform === 'windows' ? 'zip' : 'tar.gz'
  return {
    name: `sing-box-${CORE_VERSION}-${platform}-${arch}.${suffix}`,
    executable: platform === 'windows' ? 'sing-box.exe' : 'sing-box',
    kind: suffix,
  }
}


/*
 * Node 原生 https 不读 HTTPS_PROXY：用户多半得先连上代理才能访问 GitHub，
 * 而这恰恰是「代理功能第一次启动」时的死结。实测过：没有内置内核、又没有可直达镜像的机器
 * 会卡死在下载上。所以这里与开发脚本一样优先用系统 curl（自动走环境代理、更快），
 * 再退回 Node 下载；两者都按镜像逐个尝试。
 */
function downloadWithCurl(url: string, destination: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // --silent --show-error：不输出进度表，失败时仍把原因留在 stderr 给日志
    const child = spawn('curl', ['-fL', '--retry', '2', '--connect-timeout', '20', '--silent', '--show-error', '-o', destination, url], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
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

function downloadWithNode(url: string, destination: string, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('代理核心下载重定向过多'))
      return
    }
    const request = https.get(url, { headers: { 'User-Agent': 'devnotes-singbox-fetcher' } }, (response) => {
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        const next = new URL(response.headers.location, url).toString()
        downloadWithNode(next, destination, redirects + 1).then(resolve, reject)
        return
      }
      if (status !== 200) {
        response.resume()
        reject(new Error(`代理核心下载失败：HTTP ${status}`))
        return
      }
      const total = Number(response.headers['content-length'] || 0)
      let received = 0
      let lastPct = -1
      const output = createWriteStream(destination)
      // 首次使用要冷启动下载约 30MB，进度写进日志环，工作台能直接看到卡在哪一档
      response.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (!total) return
        const pct = Math.floor((received / total) * 100)
        if (pct !== lastPct && pct % 20 === 0) {
          lastPct = pct
          pushLog('info', `sing-box 内核下载 ${pct}%`)
        }
      })
      response.pipe(output)
      output.on('finish', () => output.close(() => resolve()))
      output.on('error', reject)
    })
    request.on('error', reject)
    request.setTimeout(120000, () => request.destroy(new Error('代理核心下载超时')))
  })
}

/*
 * 按「网络形态 × 镜像」逐个尝试：先 curl（尊重系统代理），全部失败再让 Node 直连试一遍
 * —— 环境里配了失效的代理变量时，curl 会一起失败，而 Node 请求往往反而能通。
 */
async function downloadRelease(asset: string, destination: string, optional = false): Promise<boolean> {
  const downloaders: Array<(url: string, dest: string) => Promise<void>> = [downloadWithCurl, downloadWithNode]
  let lastDownloadError: unknown
  for (const download of downloaders) {
    for (const mirror of RELEASE_MIRRORS) {
      const url = `${mirror}${RELEASE_HOST}/v${CORE_VERSION}/${asset}`
      try {
        await download(url, destination)
        return true
      } catch (error) {
        lastDownloadError = error
        rmSync(destination, { force: true })
      }
    }
  }
  if (optional) return false
  throw lastDownloadError instanceof Error ? lastDownloadError : new Error('代理核心下载失败')
}

function findBinary(directory: string, executable: string): string | null {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = findBinary(fullPath, executable)
      if (nested) return nested
    } else if (entry.name === executable) {
      return fullPath
    }
  }
  return null
}

/**
 * 确保核心二进制就绪并返回路径。
 *
 * 优先级：
 * 1. userData 里已缓存、且版本号匹配的副本 —— 首次下载后一直用它，不再重复下载；
 * 2. 内核版本升级（CORE_VERSION 变了）或缓存被删时重新下载一次；
 * 3. 开发态的仓库副本只作离线兜底。
 * 下载带镜像回退 + checksums.txt 校验，失败不会留下半个二进制让下次误用。
 */
export async function ensureCore(): Promise<string> {
  migrateLegacyCacheFiles()
  if (readyBinary && ensuredVersion === CORE_VERSION && existsSync(readyBinary)) return readyBinary
  const binary = coreBinary()
  const bundled = findBundledCore()
  const stampPath = path.join(coreDir(), CORE_STAMP)
  const stamp = existsSync(stampPath) ? readFileSync(stampPath, 'utf8').trim() : ''
  if (existsSync(binary) && stamp === CORE_VERSION) {
    readyBinary = binary
    ensuredVersion = CORE_VERSION
    return binary
  }
  if (bundled) {
    readyBinary = installBundledCore(bundled)
    ensuredVersion = CORE_VERSION
    return readyBinary
  }

  pushLog('info', `首次使用代理，正在下载 sing-box ${CORE_VERSION} 内核…`)
  const archive = platformArchive()
  const directory = coreDir()
  const archivePath = path.join(directory, archive.name)
  const extractDir = path.join(directory, 'extract')
  mkdirSync(directory, { recursive: true })
  try {
    await downloadRelease(archive.name, archivePath)

    // GitHub release 附带的 checksums.txt 用来校验下载包，防止镜像或链路篡改
    const checksumPath = path.join(directory, 'checksums.txt')
    await downloadRelease('checksums.txt', checksumPath, true)
    if (existsSync(checksumPath)) {
      const expected = readFileSync(checksumPath, 'utf8')
        .split(/\r?\n/)
        .find((line) => line.trim().endsWith(archive.name))
        ?.split(/\s+/)[0]
      if (expected) {
        const actual = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
        if (actual !== expected) throw new Error('代理核心校验失败，已拒绝安装')
      }
      rmSync(checksumPath, { force: true })
    }

    mkdirSync(extractDir, { recursive: true })
    await new Promise<void>((resolve, reject) => {
      const args = archive.kind === 'zip' ? ['-xf', archivePath, '-C', extractDir] : ['-xzf', archivePath, '-C', extractDir]
      const child = spawn('tar', args, { windowsHide: true })
      child.once('error', reject)
      child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`解压代理核心失败（${code ?? '未知'}）`))))
    })

    const found = findBinary(extractDir, archive.executable)
    if (!found) throw new Error('下载包中没有找到 sing-box 可执行文件')
    writeFileSync(binary, readFileSync(found), { mode: 0o755 })
    writeFileSync(stampPath, CORE_VERSION)
    readyBinary = binary
    ensuredVersion = CORE_VERSION
    return binary
  } finally {
    rmSync(archivePath, { force: true })
    rmSync(extractDir, { recursive: true, force: true })
  }
}

/** 旧版把 cache.db 写进了进程工作目录；只做一次、只动可写的，root 属主的交给系统权限流程 */
function migrateLegacyCacheFiles(): void {
  const stampPath = path.join(coreDir(), CACHE_LAYOUT_STAMP)
  if (existsSync(stampPath) && readFileSync(stampPath, 'utf8').trim() === CACHE_LAYOUT_VERSION) return
  for (const candidate of [path.join(process.cwd(), 'cache.db'), path.resolve(app.getAppPath(), '..', 'cache.db')]) {
    try {
      if (!existsSync(candidate) || candidate === join(coreDir(), 'cache.db')) continue
      unlinkSync(candidate)
      pushLog('info', `已清理旧位置的内核缓存：${candidate}`)
    } catch {
      /* 不可写（如 root 属主）就跳过，不是致命问题 */
    }
  }
  try {
    mkdirSync(coreDir(), { recursive: true })
    writeFileSync(stampPath, CACHE_LAYOUT_VERSION)
  } catch {
    /* 写不进标记下次再试 */
  }
}

/** 核心是否可直接使用（不触发下载） */
export function isCoreReady(): boolean {
  return Boolean(readyBinary && existsSync(readyBinary)) || existsSync(coreBinary()) || Boolean(findBundledCore())
}

/* ---------------- 日志 ---------------- */

/** 内核 stdout/stderr 逐行进环形缓冲；订阅者按需拿实时推送 */
export function subscribeLog(cb: (entry: CoreLogEntry) => void): () => void {
  logSubscribers.add(cb)
  return () => logSubscribers.delete(cb)
}

export function getRecentLog(limit = 200): CoreLogEntry[] {
  return logRing.slice(-limit)
}

function pushLog(level: CoreLogEntry['level'], message: string): void {
  const entry: CoreLogEntry = { level, message, t: Date.now() }
  logRing.push(entry)
  if (logRing.length > LOG_RING) logRing.splice(0, logRing.length - LOG_RING)
  for (const subscriber of logSubscribers) {
    try {
      subscriber(entry)
    } catch {
      /* 订阅者异常不影响核心 */
    }
  }
}

/** 把子进程输出按行拆开；\r 进度条（如规则集下载）等同换行 */
function attachLogStream(child: ChildProcess): void {
  const make = (stream: NodeJS.ReadableStream | null | undefined, level: CoreLogEntry['level']) => {
    let buffer = ''
    stream?.on('data', (chunk: Buffer | string) => {
      buffer += chunk.toString()
      const lines = buffer.split(/\r?\n|\r/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const text = line.trim()
        if (text) pushLog(level, text)
      }
      if (buffer.length > 8192) {
        pushLog(level, buffer.slice(0, 8192))
        buffer = ''
      }
    })
  }
  make(child.stdout, 'info')
  make(child.stderr, 'warn')
}

/* ---------------- 状态回调（TUN / MITM 模块） ---------------- */

export function setTunActive(value: boolean): void {
  tunActive = value
}

export function setMitmActive(value: boolean): void {
  mitmActive = value
}

/**
 * 状态由外部模块提供时（并行开发的 tun.ts / mitm.ts 可能不走 setTunActive），
 * 用这个注册只读 provider，避免两个模块互相 import。
 */
export function registerStatusProviders(providers: { tun?: () => boolean; mitm?: () => boolean }): void {
  if (providers.tun) tunProvider = providers.tun
  if (providers.mitm) mitmProvider = providers.mitm
}

let tunProvider: (() => boolean) | null = null
let mitmProvider: (() => boolean) | null = null

/**
 * MITM 监听前置端口时，系统代理要指向 MITM 而不是 mixed。
 * 返回 null 表示交还给默认的 mixed 端口。
 */
export function registerSystemProxyOverride(fn: ((store: Store) => { port: number } | null) | null): void {
  systemProxyOverride = fn
}

/* ---------------- 配置与校验 ---------------- */

/** 最近一次 check 通过并真正跑起来的那份配置。重载校验失败时用它把磁盘上的坏配置盖回去 */
let lastGoodConfig: string | null = null

function writeConfig(store: Store): { config: unknown; configPath: string; serialized: string } {
  const config = buildConfigFor(store).config
  const target = configPath()
  const serialized = JSON.stringify(config, null, 2)
  mkdirSync(coreDir(), { recursive: true })
  // 配置里有 uuids / 私钥：0600 只让当前用户可读
  writeFileSync(target, serialized, { mode: 0o600 })
  return { config, configPath: target, serialized }
}

export interface CheckResult {
  ok: boolean
  error?: string
  /** check 的完整输出（成功时通常为空） */
  output: string
}

/**
 * `sing-box check -c <config>` 预校验。同步等进程退出，最长 20s。
 * 规则集是远程的，check 不会下载，所以这个耗时基本只取决于配置解析。
 */
export function checkConfig(binary: string, config: string): Promise<CheckResult> {
  return new Promise((resolve) => {
    const child = spawn(binary, ['check', '-c', config], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, 20000)
    child.once('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, error: error.message, output })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      const text = output.trim()
      if (code === 0) resolve({ ok: true, output: text })
      else resolve({ ok: false, error: text || `sing-box 配置校验失败（${code ?? '未知'}）`, output: text })
    })
  })
}

export async function validateConfig(binary: string, config: string): Promise<CheckResult> {
  return checkConfig(binary, config)
}

/* ---------------- 系统代理 ---------------- */

async function getSystemProxySafe(store: Store): Promise<SystemProxyConfig | null> {
  try {
    return await getSystemProxy(store)
  } catch {
    return null
  }
}

function desiredSystemProxyPort(store: Store): number {
  const override = systemProxyOverride?.(store)
  return override?.port ?? getLocalPort(store)
}

async function ensureSystemProxy(store: Store): Promise<void> {
  const port = desiredSystemProxyPort(store)
  const current = await getSystemProxySafe(store)
  if (!current) return
  // 已经指到同一个端口就别再走一遍 networksetup：切节点不该碰系统代理
  if (current.enabled && current.host === '127.0.0.1' && current.port === port && current.protocol === 'http') return
  await setSystemProxy(store, {
    enabled: true,
    host: '127.0.0.1',
    port,
    protocol: 'http',
    bypass: current.bypass || '<local>',
  })
}

/**
 * 还原系统代理。比对的是「当前用户设置里是不是指向我们自己」——端口可能被改过、
 * 也可能被 MITM override 改过，两种都要认，否则核心崩了用户就断网。
 */
async function restoreSystemProxy(): Promise<void> {
  const store = activeStore
  if (!store) return
  const current = await getSystemProxySafe(store)
  if (!current) return
  const ours = [getLocalPort(store), systemProxyOverride?.(store)?.port].filter((port): port is number => Boolean(port))
  if (current.host === '127.0.0.1' && ours.includes(current.port)) {
    await setSystemProxy(store, { ...current, enabled: false }).catch(() => undefined)
  }
}

/* ---------------- 进程控制 ---------------- */

function isRunning(): boolean {
  return Boolean(coreProcess && coreProcess.exitCode === null && !coreProcess.killed)
}

function waitForCore(child: ChildProcess, port: number, timeout = START_TIMEOUT): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`代理核心启动超时（端口 ${port}）`)), timeout)
    const onExit = (code: number | null) => {
      clearTimeout(timer)
      reject(new Error(`sing-box 启动失败（${code ?? '未知'}）：${getRecentLog(20).map((item) => item.message).join('\n').slice(-600)}`))
    }
    child.once('exit', onExit)
    // mixed 入站监听成功后会开始接受连接，直接探测本地端口最可靠
    const probe = () => {
      if (child.exitCode !== null) return
      const socket = new net.Socket()
      socket.once('connect', () => {
        socket.destroy()
        clearTimeout(timer)
        child.off('exit', onExit)
        resolve()
      })
      socket.once('error', () => {
        socket.destroy()
        setTimeout(probe, 250)
      })
      socket.connect(port, '127.0.0.1')
    }
    setTimeout(probe, 300)
  })
}

async function killChild(child: ChildProcess, graceMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* 已退出 */
      }
      resolve()
    }, graceMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      child.kill()
    } catch {
      clearTimeout(timer)
      resolve()
    }
  })
}

/**
 * 拉起核心进程（不碰系统代理、不 check）。调用方负责：停止旧进程、校验配置、
 * 起好后挂系统代理。返回时端口已经在监听。
 */
async function spawnCore(store: Store, binary: string): Promise<ChildProcess> {
  const { configPath: target, serialized } = writeConfig(store)
  const port = getLocalPort(store)
  const child = spawn(binary, ['run', '-c', target], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  coreProcess = child
  attachLogStream(child)
  child.once('error', (error) => {
    lastError = error.message
    pushLog('error', error.message)
  })
  child.once('exit', (code, signal) => {
    if (coreProcess === child) coreProcess = null
    const wasReload = reloading
    const wasStopping = stopping
    if (!wasReload && !wasStopping) {
      lastError = `sing-box 意外退出（${code ?? signal ?? '未知'}）`
      pushLog('error', lastError)
      // 铁律 2：核心一旦意外退出，立刻摘掉系统代理，绝不让用户断网
      restoreSystemProxy().catch(() => undefined)
    } else if (code !== 0 && !wasReload) {
      pushLog('warn', `sing-box 已退出（${code ?? signal ?? '未知'}）`)
    }
  })
  await waitForCore(child, port)
  lastGoodConfig = serialized
  return child
}

/** 重载校验失败：把磁盘上的配置盖回上次跑通的版本，避免以后重启捡到坏配置 */
function restoreLastGoodConfig(): void {
  if (!lastGoodConfig) return
  try {
    writeFileSync(configPath(), lastGoodConfig, { mode: 0o600 })
  } catch {
    /* 写不回去也不影响当前运行的进程 */
  }
}

async function withBusy<T>(text: string, task: () => Promise<T>): Promise<T> {
  if (busy) throw new Error(`代理正在${busyText ?? '处理中'}，请稍候`)
  busy = true
  busyText = text
  try {
    return await task()
  } finally {
    busy = false
    busyText = undefined
  }
}

/**
 * 启动代理：
 * 1. 确保二进制；
 * 2. 写新配置并 `check`，失败直接抛错，running 状态不变；
 * 3. （若已在运行）停旧进程 → 起新进程；系统代理只在端口变化时才重挂。
 */
export async function startProxy(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  if (isRunning()) return getRuntimeState(store)
  return withBusy('启动中', async () => {
    lastError = ''
    pushLog('info', '正在准备 sing-box 核心…')
    let binary: string
    try {
      binary = await ensureCore()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      pushLog('error', lastError)
      throw error
    }

    const { configPath: target } = writeConfig(store)
    const check = await checkConfig(binary, target)
    if (!check.ok) {
      lastError = check.error || 'sing-box 配置校验失败'
      pushLog('error', lastError)
      throw new Error(lastError)
    }

    const previous = coreProcess
    stopping = true
    coreProcess = null
    if (previous) await killChild(previous, 3000)
    stopping = false
    reloading = false

    try {
      await spawnCore(store, binary)
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      pushLog('error', lastError)
      throw error
    }
    await ensureSystemProxy(store)
    pushLog('info', `sing-box ${CORE_VERSION} 已启动，混合端口 ${getLocalPort(store)}`)
    return getRuntimeState(store)
  })
}

/**
 * 平滑重载配置：先校验、再换进程。系统代理保持指向本机端口不动。
 * 校验失败时抛错且旧进程照常运行 —— 这是「绝不因改配置断网」的核心保证。
 */
export async function reloadCore(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  if (!isRunning()) return startProxy(store)
  return withBusy('重载配置', async () => {
    let binary: string
    try {
      binary = await ensureCore()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
    const { configPath: target } = writeConfig(store)
    const check = await checkConfig(binary, target)
    if (!check.ok) {
      lastError = check.error || 'sing-box 配置校验失败'
      pushLog('error', lastError)
      // 校验失败绝不换进程；磁盘上的新配置也要盖回去，否则以后核心重启时
      // 会捡到一份校验不过的配置、直接起不来
      restoreLastGoodConfig()
      throw new Error(lastError)
    }

    const previous = coreProcess
    reloading = true
    coreProcess = null
    if (previous) await killChild(previous, 1500)
    reloading = false

    try {
      await spawnCore(store, binary)
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      pushLog('error', lastError)
      // 新进程起不来 → 尽量把代理收回元，避免系统代理指向死端口
      await restoreSystemProxy().catch(() => undefined)
      throw error
    }
    lastError = ''
    await ensureSystemProxy(store)
    pushLog('info', '配置已平滑重载')
    return getRuntimeState(store)
  })
}

export async function stopProxy(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  return withBusy('停止中', async () => {
    stopping = true
    reloading = false
    // 先还原系统代理再杀进程：反过来的话中间那几百毫秒系统代理指向死端口
    await restoreSystemProxy().catch(() => undefined)
    const child = coreProcess
    coreProcess = null
    if (child) await killChild(child, 3000)
    stopping = false
    return getRuntimeState(store)
  })
}

/**
 * 应用退出前的同步清理：同步还原系统代理来不及（networksetup 是异步的），
 * 这里只杀进程；系统代理还原由 index.ts 在 before-quit 里 await stopProxy 完成。
 */
export async function shutdownProxy(store?: Store): Promise<void> {
  if (store) activeStore = store
  stopping = true
  reloading = false
  const child = coreProcess
  coreProcess = null
  await restoreSystemProxy().catch(() => undefined)
  if (child) await killChild(child, 1500)
  stopping = false
}

/**
 * 切换出站模式。
 * - 运行中优先热切（PATCH /configs），不断流；
 * - 热切失败（核心未响应）再退回重载；
 * - 停止状态下只记偏好，不改任何进程。
 * 规划里 direct 原本是「停核心」，现在由配置的 final=direct 实现，TUN 下同样生效。
 */
export async function updateRouteMode(store: Store, mode: ProxyRouteMode): Promise<ProxyRuntimeState> {
  activeStore = store
  if (mode !== 'rule' && mode !== 'global' && mode !== 'direct') throw new Error('分流模式只能是规则、全局或直连')
  const previous = getRouteMode(store)
  persistRouteMode(store, mode)
  if (previous === mode) return getRuntimeState(store)
  if (!isRunning()) return getRuntimeState(store)
  const switched = await clashApi.setMode(mode)
  if (switched) return getRuntimeState(store)
  return reloadCore(store)
}

/** 修改本地端口：入站端口写在启动配置里，运行中只能重载（系统代理会跟着指向新端口） */
export async function updateLocalPort(store: Store, port: number): Promise<ProxyRuntimeState> {
  activeStore = store
  const previous = getLocalPort(store)
  const next = persistLocalPort(store, port)
  if (next === previous || !isRunning()) return getRuntimeState(store)
  // 端口变了，系统代理必须重挂，否则指向旧端口；
  // reloadCore 里的 ensureSystemProxy 会把系统代理改到新端口（setSystemProxy 复用已有备份）
  return reloadCore(store)
}

export async function restartProxy(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  if (isRunning()) return reloadCore(store)
  return startProxy(store)
}

/* ---------------- 运行时状态 ---------------- */

/**
 * 活动节点：优先读 profile 主组当前选中的节点（热切换只会在核心内存里改，
 * store 未必同步）；核心没起来时回退到 store 里记录的 active node。
 */
function activeNodeIdOf(store: Store, proxies: Awaited<ReturnType<typeof clashApi.getProxies>> | null): string | undefined {
  const profile = activeProfile(store)
  const nodes = listNodes(store)
  const byTag = new Map(nodes.map((node) => [nodeTag(node), node]))
  const mainTag = profile?.policyGroups.find((group) => group.tag === GROUP.main)?.tag ?? GROUP.main
  const seen: string[] = []
  let current: string | undefined = proxies?.[mainTag]?.now
  const groups = new Map((profile?.policyGroups ?? []).map((group) => [group.tag, group]))
  const visited = new Set<string>()
  while (current && !visited.has(current)) {
    visited.add(current)
    const node = byTag.get(current)
    if (node) return node.id
    seen.push(current)
    // 主组选中项是子组（如自动测速）：继续往下找它当前的节点
    const group = groups.get(current)
    if (group?.type === 'selector') {
      const selected = proxies?.[current]?.now
      const fallback = resolveChain(current, profile!, nodes).resolved
      current = selected ?? fallback
      continue
    }
    // 自动组：用核心上报的 now
    current = proxies?.[current]?.now
  }
  const stored = getActiveNodeTag(store)
  if (stored) {
    const node = nodes.find((item) => item.id === stored || nodeTag(item) === stored)
    if (node) return node.id
  }
  return undefined
}

function logTail(): string {
  return logRing.slice(-15).map((item) => item.message).join('\n').slice(-1500)
}

export async function getRuntimeState(store: Store): Promise<ProxyRuntimeState> {
  const running = isRunning()
  // 核心在跑才问 Clash API，离线时 getProxies 会超时 3s，不能每个状态查询都吃这个延迟
  const proxies = running ? await clashApi.getProxies().catch(() => null) : null
  const profile = activeProfile(store)
  const activeNodeId = activeNodeIdOf(store, proxies)
  return {
    running,
    coreReady: isCoreReady(),
    coreVersion: CORE_VERSION,
    busy,
    ...(busyText ? { busyText } : {}),
    routeMode: getRouteMode(store),
    systemProxy: running,
    // TUN 的「已生效」以 profile + 核心在跑为准，外部 provider 则优先
    tunActive: running && (tunProvider ? tunProvider() : Boolean(tunActive || profile?.tun?.enabled)),
    mitmActive: mitmProvider ? mitmProvider() : mitmActive,
    localPort: getLocalPort(store),
    ...(activeNodeId ? { activeNodeId } : {}),
    ...(lastError ? { error: lastError } : {}),
    log: logTail(),
  }
}

/** 同步版：不请求 Clash API，用于托盘等高频 / 不能 await 的场景 */
export function getRuntimeStateSync(store: Store): ProxyRuntimeState {
  const running = isRunning()
  const profile = activeProfile(store)
  const nodes = listNodes(store)
  const stored = getActiveNodeTag(store)
  const storedNode = nodes.find((item) => item.id === stored || nodeTag(item) === stored)
  return {
    running,
    coreReady: isCoreReady(),
    coreVersion: CORE_VERSION,
    busy,
    ...(busyText ? { busyText } : {}),
    routeMode: getRouteMode(store),
    systemProxy: running,
    tunActive: running && (tunProvider ? tunProvider() : Boolean(tunActive || profile?.tun?.enabled)),
    mitmActive: mitmProvider ? mitmProvider() : mitmActive,
    localPort: getLocalPort(store),
    ...(storedNode ? { activeNodeId: storedNode.id } : {}),
    ...(lastError ? { error: lastError } : {}),
  }
}

export function clearLastError(): void {
  lastError = ''
}

/** 供 index.ts / 托盘快速判断是否需要「核心在跑才能做的操作」 */
export function isProxyRunning(): boolean {
  return isRunning()
}

/** 节点 outbound tag（测试 / 调试用），避免调用方再 import store 去拼 */
export function tagOf(node: ProxyNode): string {
  return nodeTag(node)
}

/** 清理失效的二进制缓存（stamp 与 CORE_VERSION 不一致、又不是当前运行文件） */
export function cleanupStaleCore(): void {
  try {
    const stampPath = path.join(coreDir(), CORE_STAMP)
    if (!existsSync(stampPath)) return
    const stamp = readFileSync(stampPath, 'utf8').trim()
    if (stamp === CORE_VERSION) return
    // 下次 ensureCore 会用内置副本覆盖；这里只把缓存标记清掉，避免误用旧二进制
    unlinkSync(stampPath)
    readyBinary = null
    ensuredVersion = ''
  } catch {
    /* 清理失败无伤大雅 */
  }
}
