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
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import https from 'https'
import net from 'net'
import path, { join } from 'path'
import type Store from 'electron-store'
import { applySystemDns, getSystemProxy, recoverStaleSystemDns, restoreSystemDns, setSystemProxy, type SystemProxyConfig } from '../systemProxy'
import * as clashApi from './clashApi'
import { buildConfigFor, resolveChain } from './configBuilder'
import {
  activeProfile,
  getActiveNodeTag,
  getAutoStart,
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
/** 最近一次检查时系统代理是否攥在别的实例手里（reload 时据此跳过系统代理操作） */
let activeStoreHeldByOther = false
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

/**
 * 内核缓存文件（规则集 + 规则集下载结果）的位置。configBuilder 生成配置时用的是同一个路径，
 * 两边必须一致，否则这里检查的和内核实际写的不是一份文件。
 */
export function cacheFilePath(): string {
  return path.join(coreDir(), 'cache.db')
}

/*
 * 启动前修好 cache.db 的属主与可写性。
 *
 * 这是「开代理很慢」的主要来源，不是网络：一旦 TUN 提权过，sing-box 二进制带上 setuid
 * 位（root:wheel -rwsr-xr-x），之后任何一次启动都以 root 运行，写出的 cache.db 属主就是
 * root。普通用户进程下次再启动时写不进这份缓存，等价于缓存失效 —— 退化成每次现下规则集
 * 的冷启动（实测 4~6s，热启动只要 0.02s）。
 *
 * 这里只做「能修就修」：
 * - 属主不是当前用户就把缓存挪开（rename 到 .stale 后缀），让内核重新建一份自己的；
 *   rename 不需要目标文件的写权限，只需要目录可写，比 chown 更安全、也不需要提权。
 * - 当前用户的缓存若不可写，同样挪开。
 * tun.ts 不再在关闭 TUN 时收回 setuid（收回要再弹一次密码框，而且新系统收不掉），
 * 所以 root 属主的缓存是常态而不是异常，这里就是唯一的修复点。
 */
function repairCacheFileOwnership(): void {
  const target = cacheFilePath()
  if (!existsSync(target)) return
  const uid = process.getuid?.()
  if (uid === undefined) return // Windows 没有属主概念，跳过
  try {
    const st = statSync(target)
    if (st.uid !== uid || (st.mode & 0o200) === 0) {
      const stale = `${target}.stale-${Date.now()}`
      renameSync(target, stale)
      pushLog('warn', `内核缓存属主异常（uid ${st.uid}），已挪开重建：${path.basename(stale)}`)
      // 顺带把历史遗留的 stale 文件清掉，避免无限堆积
      for (const name of readdirSync(coreDir())) {
        if (name.startsWith('cache.db.stale-') && name !== path.basename(stale)) {
          try {
            rmSync(path.join(coreDir(), name), { force: true })
          } catch {
            /* root 属主的旧文件删不掉就留着，下次再说 */
          }
        }
      }
    }
  } catch {
    /* 读不到 / 挪不动都不阻塞启动，缓存失效最坏也只是慢一点 */
  }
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

/** sing-box 的日志行里嵌着 ANSI 颜色码，界面直接显示会看到一串 `[36mINFO[0m` */
const ANSI = /\x1b\[[0-9;]*m/g

/**
 * 从 sing-box 的日志行里认出等级。
 *
 * 内核把 INFO / WARN / ERROR 全写 stderr，所以不能按流分等级 —— 以前整个 stderr 都记成
 * warn，界面的日志面板于是「满屏 warn」，用户看到的「莫名其妙的报错」大多就是这么来的。
 * 两种行首都要认：带时间戳的（`+0800 2026-12-07 20:19:56 INFO …`，配置里开了 timestamp）
 * 和启动阶段的（`WARN[0000] …`）。认不出来就返回 null，交给调用方按流兜底。
 */
function levelOfLine(plain: string): CoreLogEntry['level'] | null {
  const match = plain.match(/^(?:[+-]\d{4}\s+)?(?:\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+)?(DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\b/)
  const token = match?.[1]
  if (!token) return null
  if (token === 'DEBUG') return 'debug'
  if (token === 'INFO') return 'info'
  if (token === 'WARN' || token === 'WARNING') return 'warn'
  return 'error'
}

/** 把子进程输出按行拆开；\r 进度条（如规则集下载）等同换行 */
function attachLogStream(child: ChildProcess): void {
  const make = (stream: NodeJS.ReadableStream | null | undefined, fallback: CoreLogEntry['level']) => {
    let buffer = ''
    stream?.on('data', (chunk: Buffer | string) => {
      buffer += chunk.toString()
      const lines = buffer.split(/\r?\n|\r/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const text = line.replace(ANSI, '').trim()
        if (text) pushLog(levelOfLine(text) ?? fallback, text)
      }
      if (buffer.length > 8192) {
        const text = buffer.replace(ANSI, '').trim()
        if (text) pushLog(levelOfLine(text) ?? fallback, text)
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

/**
 * 系统代理此刻正被另一个实例（打包版 + 开发版常同时开着）接管：指向的本机端口是别人的。
 *
 * 「本机端口」不等于「我们自己的端口」—— 两边默认端口、连开两个开发实例都可能撞上，
 * 所以再从设置里拿对方的「接管模式」（mitm-system）和代理端口做一次确认；
 * 没有那批设置的就按端口不同处理（最常见的打包版 + 开发版就是这种）。
 * 确认是别人的，就什么都不动：既不改写系统代理，也不在退出时把它还原掉，谁接管谁负责还。
 */
async function systemProxyOwnedByOther(store: Store, current: SystemProxyConfig): Promise<boolean> {
  const port = desiredSystemProxyPort(store)
  if (!current.enabled || current.host !== '127.0.0.1' || current.port === port) return false
  try {
    const otherConfigPath = path.join(app.getPath('appData'), OTHER_INSTANCE_STORE, 'config.json')
    if (!existsSync(otherConfigPath)) return false
    const other = JSON.parse(readFileSync(otherConfigPath, 'utf8')) as Record<string, unknown>
    /*
     * 只认「另一个实例确实在接管」的证据：接管模式标记存在，且端口对得上。
     * 单看 proxy-client-local-port 不够 —— 它是旧版的遗留键，迁移后仍原样留在
     * config.json 里（旧版端口，例如 20171），端口一旦与之相同就会被误判成「别人接管」，
     * 本实例于是拒绝纠正系统代理，Wi-Fi 上的代理永远停在那个死端口。
     */
    const otherPort = Number(other['proxy-client-local-port'])
    const foreign =
      other['proxy-system-proxy:mitm-system'] === true && otherPort === current.port
    return foreign
  } catch {
    return false
  }
}

/** profile 里 TUN 是否开启。DNS 接管只在 TUN 下做（系统代理模式下浏览器自己会把域名交给代理） */
function tunEnabledInProfile(store: Store): boolean {
  try {
    return Boolean(activeProfile(store)?.tun?.enabled)
  } catch {
    return false
  }
}

/**
 * 系统 DNS 跟随 TUN 开关：开着就把解析器指向 TUN 网关，关着就还原。
 * 单独成函数，是因为它要在两处调用 —— ensureSystemProxy（起 / 重载）和 restoreSystemProxy（停 / 退出）。
 * 失败不抛：改不了 DNS 最坏只是封面加载失败，不该让整个代理起不来。
 */
async function syncSystemDns(store: Store, tunOn: boolean): Promise<void> {
  if (process.platform !== 'darwin') return
  // 开发实例不碰系统 DNS：正式版可能正接管着它
  if (isDevProxyDisabled()) return
  try {
    if (tunOn) await applySystemDns(store)
    else await restoreSystemDns(store)
  } catch (err) {
    pushLog('warn', `系统 DNS ${tunOn ? '接管' : '还原'}失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

async function ensureSystemProxy(store: Store, preRead?: Promise<SystemProxyConfig | null>): Promise<void> {
  const port = desiredSystemProxyPort(store)
  // 读系统代理要跑一串 networksetup，跟内核启动没有依赖关系，调用方可以提前发起
  const current = await (preRead ?? getSystemProxySafe(store))
  if (!current) return
  if (await systemProxyOwnedByOther(store, current)) {
    activeStoreHeldByOther = true
    pushLog('info', `系统代理当前由另一个实例接管（端口 ${current.port}），本实例只监听 ${port}，不修改系统代理`)
    return
  }
  activeStoreHeldByOther = false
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

/** 另一个实例的 userData 目录名（productName 小写，与 migrateUserData 的旧目录表同源） */
const OTHER_INSTANCE_STORE = 'devnotes'

/** 刷新「系统代理是否归本实例」的标记（只读检查，不改系统代理） */
export async function refreshSystemProxyOwnership(): Promise<boolean> {
  const store = activeStore
  if (!store) return activeStoreHeldByOther
  const current = await getSystemProxySafe(store)
  activeStoreHeldByOther = current ? await systemProxyOwnedByOther(store, current) : false
  return activeStoreHeldByOther
}

/**
 * 还原系统代理。比对的是「当前用户设置里是不是指向我们自己」——端口可能被改过、
 * 也可能被 MITM override 改过，两种都要认，否则核心崩了用户就断网。
 *
 * 之前这里还额外查了 `proxy-system-proxy:mitm-system` 和旧版废弃键 `proxy-client-route-mode`，
 * 这两个键在新版里都不存在，导致 activelyOwned 恒为 false、关闭代理永远直接提前返回。
 * 现在只要系统代理不是由另一个实例接管，且有备份或当前端口属于本实例，就正常还原。
 */
async function restoreSystemProxy(): Promise<void> {
  const store = activeStore
  if (!store) return
  // 开发实例从不接管系统代理，退出时也不该去还原：默认端口与正式版相同，会误关正式版的代理
  if (isDevProxyDisabled()) return
  // DNS 先还原：它和系统代理是独立的两套开关，这里一并收回
  await syncSystemDns(store, false)
  if (activeStoreHeldByOther) return
  const current = await getSystemProxySafe(store)
  const hasBackup = Boolean(store.get('system-proxy-state'))
  const ours = [getLocalPort(store), systemProxyOverride?.(store)?.port].filter((port): port is number => Boolean(port))
  const pointsToUs = Boolean(current && current.host === '127.0.0.1' && ours.includes(current.port))
  if (!hasBackup && !pointsToUs) return
  const targetPort = (pointsToUs && current?.port) || desiredSystemProxyPort(store)
  await setSystemProxy(store, {
    ...(current ?? {}),
    enabled: false,
    host: '127.0.0.1',
    port: targetPort,
  }).catch(() => undefined)
}

/* ---------------- 进程控制 ---------------- */

function isRunning(): boolean {
  return Boolean(coreProcess && coreProcess.exitCode === null && !coreProcess.killed)
}

/**
 * 内核起不来时给用户看的一句话。
 *
 * 以前是把最近 20 行日志拼起来再截后 600 字，结果往往从半个词开始（「x 核心…」），
 * 真正的 FATAL 行还经常被截掉。现在只挑最像根因的一行：优先内核自己的 FATAL / ERROR，
 * 其次最后一行 —— 我们自己 push 的「sing-box 意外退出」只是结果，不能盖住原因。
 */
function failureReason(): string {
  const recent = getRecentLog(60)
  for (let index = recent.length - 1; index >= 0; index--) {
    if (/\b(FATAL|ERROR)\b/.test(recent[index].message)) return recent[index].message
  }
  return recent[recent.length - 1]?.message ?? ''
}

/** lastError 是要直接摆到界面上的，类型契约写的是「单行摘要」，别塞多行日志进去 */
function singleLine(text: string, limit = 300): string {
  const flat = text.replace(/\s*\n\s*/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

function waitForCore(child: ChildProcess, port: number, timeout = START_TIMEOUT): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      settled = true
      reject(new Error(`代理核心启动超时（端口 ${port}）`))
    }, timeout)
    const onExit = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const reason = failureReason()
      reject(new Error(`sing-box 启动失败（${code ?? '未知'}）${reason ? `：${reason}` : ''}`))
    }
    child.once('exit', onExit)
    /*
     * 探测节奏：热启动（规则集已在 cache.db 里）内核 50ms 左右就监听完了，
     * 原来固定先等 300ms 再开始探测，等于每次白送四分之一秒；
     * 改成立刻探、前 1 秒每 50ms 一次，之后退回 250ms —— 冷启动要现下规则集，
     * 那几秒没必要空转着连端口。
     */
    const startedAt = Date.now()
    // mixed 入站监听成功后会开始接受连接，直接探测本地端口最可靠
    const probe = () => {
      if (settled || child.exitCode !== null) return
      const socket = new net.Socket()
      socket.once('connect', () => {
        socket.destroy()
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.off('exit', onExit)
        resolve()
      })
      socket.once('error', () => {
        socket.destroy()
        if (settled) return
        setTimeout(probe, Date.now() - startedAt < 1000 ? 50 : 250)
      })
      socket.connect(port, '127.0.0.1')
    }
    probe()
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
 *
 * written 由调用方传入：check 之前已经写过一份配置了，这里再 build + stringify + 落盘
 * 一遍纯属重复（90 个节点时是几十毫秒 + 两次磁盘写）。
 */
async function spawnCore(store: Store, binary: string, written?: { configPath: string; serialized: string }): Promise<ChildProcess> {
  const { configPath: target, serialized } = written ?? writeConfig(store)
  const port = getLocalPort(store)
  // 拉起前先修掉上次可能遗留的 root 属主 / 不可写缓存，否则这次启动会退化成冷启动甚至撞锁
  repairCacheFileOwnership()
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
      restoreSystemProxy()
        .catch(() => undefined)
        .finally(() => scheduleCrashRestart(store))
    } else if (code !== 0 && !wasReload) {
      pushLog('warn', `sing-box 已退出（${code ?? signal ?? '未知'}）`)
    }
  })
  await waitForCore(child, port)
  lastGoodConfig = serialized
  /*
   * 配置里的 clash_api.default_mode 恒为 rule（否则 mode-list 里会没有 rule、再也热切不回来，
   * 见 configBuilder 的 clash_mode 注释），所以用户上次选的全局 / 直连要在内核起来后补一刀。
   * 切不成只记日志：规则分流照常可用，比为了切模式再重载一次（断流 + 再挂一遍系统代理）划算。
   */
  const mode = getRouteMode(store)
  if (mode !== 'rule' && !(await clashApi.setMode(mode))) {
    pushLog('warn', `分流模式切回「${mode}」失败，当前按规则分流`)
  }
  return child
}

/*
 * 内核意外退出后的自动拉起。
 *
 * 为什么要有：之前崩了只摘系统代理，代理从此一直是关的，用户感知就是「代理又挂了」。
 * 摘系统代理仍然在前（保证不断网），拉起成功后 startProxy 会再把它挂回去。
 * 为什么要限流：配置本身有问题时会崩一次重启一次，所以 60 秒内最多重试 3 次，
 * 间隔指数退避（1s / 2s / 4s），超过就放弃并把原因留在日志里，由用户处理。
 */
const crashRestartTimes: number[] = []
function scheduleCrashRestart(store: Store): void {
  if (stopping || reloading || coreProcess || isDevProxyDisabled()) return
  const now = Date.now()
  while (crashRestartTimes.length && now - crashRestartTimes[0] > 60_000) crashRestartTimes.shift()
  if (crashRestartTimes.length >= 3) {
    pushLog('error', '内核 60 秒内连续崩溃 3 次，已停止自动重启')
    return
  }
  const delay = 1000 * 2 ** crashRestartTimes.length
  crashRestartTimes.push(now)
  pushLog('warn', `内核意外退出，${delay / 1000} 秒后自动重启`)
  setTimeout(() => {
    // 等待期间用户手动停了 / 已经被别的路径拉起，就不再插手
    if (stopping || reloading || coreProcess) return
    startProxy(store).catch((error) => {
      pushLog('error', `自动重启失败：${error instanceof Error ? error.message : String(error)}`)
      scheduleCrashRestart(store)
    })
  }, delay)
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
export function isDevProxyDisabled(): boolean {
  return !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL)
}

export async function startProxy(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  if (isDevProxyDisabled()) return getRuntimeState(store)
  if (isRunning()) return getRuntimeState(store)
  return withBusy('启动中', async () => {
    lastError = ''
    // 上次被强杀可能留下「系统 DNS 指向已消失的 TUN」，先自愈再启动（见 recoverStaleSystemDns）
    await recoverStaleSystemDns(store).catch(() => undefined)
    pushLog('info', '正在准备 sing-box 核心…')
    // 读系统代理（macOS 上一串 networksetup）跟内核启动互不依赖，提前并行发起
    const systemProxyRead = getSystemProxySafe(store)
    let binary: string
    try {
      binary = await ensureCore()
    } catch (error) {
      lastError = singleLine(error instanceof Error ? error.message : String(error))
      pushLog('error', lastError)
      throw error
    }

    const written = writeConfig(store)
    const check = await checkConfig(binary, written.configPath)
    if (!check.ok) {
      lastError = singleLine(check.error || 'sing-box 配置校验失败')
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
      await spawnCore(store, binary, written)
    } catch (error) {
      lastError = singleLine(error instanceof Error ? error.message : String(error))
      pushLog('error', lastError)
      throw error
    }
    /*
     * DNS 接管必须无条件执行，不能放进 ensureSystemProxy：后者会在「系统代理归别的实例」
     * 时提前 return，而 TUN 的 DNS 接管与系统代理归谁无关（TUN 开着就要接管）。
     */
    await syncSystemDns(store, tunEnabledInProfile(store))
    await ensureSystemProxy(store, systemProxyRead)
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
  if (isDevProxyDisabled()) return getRuntimeState(store)
  if (!isRunning()) return startProxy(store)
  // 系统代理归别的实例时只换内核进程，不去别人的端口上折腾
  const systemProxyHeldByOther = activeStoreHeldByOther
  return withBusy('重载配置', async () => {
    // 同 startProxy：读系统代理与 check / 拉起内核并行；归别人就干脆不读
    const systemProxyRead = systemProxyHeldByOther ? Promise.resolve(null) : getSystemProxySafe(store)
    let binary: string
    try {
      binary = await ensureCore()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
    const written = writeConfig(store)
    const check = await checkConfig(binary, written.configPath)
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
      await spawnCore(store, binary, written)
    } catch (error) {
      lastError = singleLine(error instanceof Error ? error.message : String(error))
      pushLog('error', lastError)
      // 新进程起不来 → 尽量把代理收回元，避免系统代理指向死端口
      if (!systemProxyHeldByOther) await restoreSystemProxy().catch(() => undefined)
      throw error
    }
    lastError = ''
    // DNS 接管与系统代理归属无关，重载后也要同步一次（TUN 开关就靠这次重载生效）
    await syncSystemDns(store, tunEnabledInProfile(store))
    if (!systemProxyHeldByOther) await ensureSystemProxy(store, systemProxyRead)
    pushLog('info', '配置已平滑重载')
    return getRuntimeState(store)
  })
}

export async function stopProxy(store: Store): Promise<ProxyRuntimeState> {
  activeStore = store
  if (isDevProxyDisabled()) return getRuntimeState(store)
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

/** 退出兜底：同步强杀内核，不等它优雅退出（见 main.ts 的退出看门狗） */
export function forceKillCore(): void {
  const child = coreProcess
  coreProcess = null
  if (!child) return
  try {
    child.kill('SIGKILL')
  } catch {
    /* 已退出 */
  }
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
  if (isDevProxyDisabled()) return getRuntimeState(store)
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
  if (isDevProxyDisabled()) return getRuntimeState(store)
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
    devDisabled: isDevProxyDisabled(),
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
    autoStart: getAutoStart(store),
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
    devDisabled: isDevProxyDisabled(),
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
    autoStart: getAutoStart(store),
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
