import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import https from 'https'
import net from 'net'
import path from 'path'
import type Store from 'electron-store'
import { getSystemProxy, setSystemProxy, type SystemProxyConfig } from './systemProxy'

export interface ProxyNode {
  id: string
  name: string
  uri: string
  type: string
}

/**
 * 分流模式写进 sing-box 配置，不是界面上的装饰：
 * - rule：私有网段和国内规则集直连，其余走当前节点
 * - global：全部流量走当前节点（旧行为）
 * - direct：核心停掉、系统代理恢复，流量不进本机端口
 */
export type ProxyRouteMode = 'rule' | 'global' | 'direct'

export interface ProxyClientState {
  running: boolean
  coreReady: boolean
  activeNodeId?: string
  localPort: number
  systemProxy: boolean
  routeMode: ProxyRouteMode
  error?: string
  log?: string
  nodes: ProxyNode[]
}

const NODE_KEY = 'proxy-client-nodes'
const ACTIVE_KEY = 'proxy-client-active-node'
const PORT_KEY = 'proxy-client-local-port'
const MODE_KEY = 'proxy-client-route-mode'
/**
 * Clash API 只监听本机，用来热切换 selector，不暴露到局域网。
 * 端口跟 mixed 入站错开；占用时启动会失败，错误会回到界面而不是静默连错进程。
 */
const CLASH_API_PORT = 19090
const CLASH_API_SECRET = 'devnotes-local'
/**
 * 1.10 已移除 geoip/geosite 字段，国内分流只能走规则集。
 * 用 jsDelivr 而不是 raw.githubusercontent.com：国内首次拉规则集时核心还没起来，
 * GitHub 直连经常超时，规则集下不来整个配置都会启动失败。
 */
const RULESET_BASE = 'https://cdn.jsdelivr.net/gh/SagerNet'
const DEFAULT_LOCAL_PORT = 7890
const CORE_VERSION = '1.10.7'
const RELEASE_HOST = 'https://github.com/SagerNet/sing-box/releases/download'
/** 空字符串是直连 GitHub，其余为国内可用反代，直连失败时依次回退 */
const RELEASE_MIRRORS = ['', 'https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/']
const CORE_STAMP = '.core-version'

let coreProcess: ChildProcess | null = null
let lastLog = ''
let lastError = ''
let stopping = false

function coreDir(): string {
  return path.join(app.getPath('userData'), 'proxy-core')
}

function coreBinaryName(): string {
  return process.platform === 'win32' ? 'sing-box.exe' : 'sing-box'
}

function coreBinary(): string {
  return path.join(coreDir(), coreBinaryName())
}

/**
 * 本地混合代理端口（SOCKS5 + HTTP 共用）。
 * 默认 7890 —— 和 Clash / 大部分客户端一致，用户机器上别的工具已经按这个端口配好了。
 * 允许 1024~65535：1024 以下是特权端口，非 root 起不来，干脆不放行。
 */
export function getLocalPort(store: Store): number {
  const saved = Number(store.get(PORT_KEY, DEFAULT_LOCAL_PORT))
  return Number.isInteger(saved) && saved >= 1024 && saved <= 65535 ? saved : DEFAULT_LOCAL_PORT
}

export function setLocalPort(store: Store, port: number): number {
  const next = Math.trunc(Number(port))
  if (!Number.isInteger(next) || next < 1024 || next > 65535) {
    throw new Error('端口需要是 1024~65535 之间的整数')
  }
  store.set(PORT_KEY, next)
  return next
}

/**
 * 随安装包内置的核心位置。
 *
 * 打包后 electron-builder 把对应平台的 sing-box 放到 Resources/proxy-core/；
 * 开发态则读仓库里的 resources/proxy-core/<platform>-<arch>/。找不到就返回 null，
 * 由 ensureCore 退回到「运行时下载 + 镜像回退」。
 */
function findBundledCore(): string | null {
  const exe = coreBinaryName()
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'proxy-core', exe)]
    : [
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

function download(url: string, destination: string, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('代理核心下载重定向过多'))
      return
    }
    const request = https.get(url, { headers: { 'User-Agent': 'devNotes-proxy-client' } }, (response) => {
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        const next = new URL(response.headers.location, url).toString()
        download(next, destination, redirects + 1).then(resolve, reject)
        return
      }
      if (status !== 200) {
        response.resume()
        reject(new Error(`代理核心下载失败：HTTP ${status}`))
        return
      }
      const output = createWriteStream(destination)
      response.pipe(output)
      output.on('finish', () => output.close(() => resolve()))
      output.on('error', reject)
    })
    request.on('error', reject)
    request.setTimeout(120000, () => request.destroy(new Error('代理核心下载超时')))
  })
}

/** 直连 GitHub 失败时依次尝试国内反代 */
async function downloadRelease(asset: string, destination: string, optional = false): Promise<boolean> {
  let lastError: unknown
  for (const mirror of RELEASE_MIRRORS) {
    try {
      await download(`${mirror}${RELEASE_HOST}/v${CORE_VERSION}/${asset}`, destination)
      return true
    } catch (error) {
      lastError = error
      rmSync(destination, { force: true })
    }
  }
  if (optional) return false
  throw lastError instanceof Error ? lastError : new Error('代理核心下载失败')
}

async function ensureCore(): Promise<string> {
  const binary = coreBinary()
  const bundled = findBundledCore()
  const stampPath = path.join(coreDir(), CORE_STAMP)
  const stamp = existsSync(stampPath) ? readFileSync(stampPath, 'utf8').trim() : ''
  // 内置核心随应用升级时版本可能变化，旧副本要重新覆盖
  if (existsSync(binary) && (!bundled || stamp === CORE_VERSION)) return binary
  // 优先使用随安装包内置的核心：国内网络下运行时下载几乎不可用
  if (bundled) return installBundledCore(bundled)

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
    return binary
  } finally {
    rmSync(archivePath, { force: true })
    rmSync(extractDir, { recursive: true, force: true })
  }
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

/** 把各种分享链接解析成 sing-box 出站配置；只支持常见协议，避免执行任意配置 */
function decodeNode(uri: string): Record<string, unknown> {
  const normalized = uri.startsWith('ss://') && !/^ss:\/\/.+@/.test(uri) ? normalizeShadowsocks(uri) : uri
  const parsed = new URL(normalized)
  const type = parsed.protocol.replace(':', '').toLowerCase()
  const server = parsed.hostname
  const serverPort = Number(parsed.port)
  if (!server || !serverPort) throw new Error('节点链接缺少服务器或端口')
  const query = parsed.searchParams
  const tag = 'selected'

  if (type === 'socks' || type === 'socks5' || type === 'http' || type === 'https') {
    return {
      type: type.startsWith('socks') ? 'socks' : 'http',
      tag,
      server,
      server_port: serverPort,
      ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
      ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
      ...(type === 'https' ? { tls: { enabled: true, server_name: server } } : {}),
    }
  }

  if (type === 'ss') {
    const method = parsed.username
    const password = parsed.password
    if (!method || !password) throw new Error('Shadowsocks 节点缺少加密方式或密码')
    return { type: 'shadowsocks', tag, server, server_port: serverPort, method, password }
  }

  if (type === 'trojan') {
    if (!parsed.username) throw new Error('Trojan 节点缺少密码')
    return {
      type,
      tag,
      server,
      server_port: serverPort,
      password: decodeURIComponent(parsed.username),
      tls: {
        enabled: true,
        server_name: query.get('sni') || server,
        ...(query.get('allowInsecure') === '1' ? { insecure: true } : {}),
      },
    }
  }

  if (type === 'vless') {
    if (!parsed.username) throw new Error('VLESS 节点缺少 UUID')
    const security = query.get('security')
    /*
     * sing-box 的 reality 出站强制要求 tls.utls：REALITY 握手本身就是模拟
     * 真实浏览器的 TLS ClientHello，不带 uTLS 会被核心直接拒绝
     * （FATAL create service: parse outbound[0]: uTLS is required by reality client）。
     * 分享链接里的 fp 参数就是客户端指纹，缺省按 chrome 处理；
     * 非 reality 节点也带上 uTLS —— 大部分机场默认就是 chrome 指纹。
     */
    const fingerprint = query.get('fp') || 'chrome'
    return {
      type,
      tag,
      server,
      server_port: serverPort,
      uuid: decodeURIComponent(parsed.username),
      ...(query.get('flow') ? { flow: query.get('flow') } : {}),
      tls: {
        enabled: security === 'tls' || security === 'reality' || Boolean(query.get('sni')),
        server_name: query.get('sni') || server,
        ...(query.get('alpn') ? { alpn: query.get('alpn')!.split(',') } : {}),
        // uTLS 必须在 reality 之前：sing-box 的 reality 校验要求同层已有客户端指纹
        utls: { enabled: true, fingerprint },
        ...(query.get('pbk') ? { reality: { enabled: true, public_key: query.get('pbk'), short_id: query.get('sid') ?? '' } } : {}),
        ...(query.get('allowInsecure') === '1' ? { insecure: true } : {}),
      },
    }
  }

  throw new Error(`暂不支持 ${type || '未知'} 节点协议；目前支持 SOCKS、HTTP、Shadowsocks、Trojan、VLESS`)
}

function normalizeShadowsocks(uri: string): string {
  const [bodyWithQuery, fragment] = uri.slice(5).split('#')
  const [body] = bodyWithQuery.split('?')
  const decoded = Buffer.from(body, 'base64').toString('utf8')
  const separator = decoded.lastIndexOf('@')
  if (separator < 1) throw new Error('Shadowsocks 节点链接格式无效')
  const credentials = decoded.slice(0, separator)
  const server = decoded.slice(separator + 1)
  return `ss://${encodeURIComponent(credentials).replace(/%3A/g, ':')}@${server}${fragment ? `#${fragment}` : ''}`
}

export function getRouteMode(store: Store): ProxyRouteMode {
  const saved = store.get(MODE_KEY)
  return saved === 'global' || saved === 'direct' ? saved : 'rule'
}

export function setRouteMode(store: Store, mode: ProxyRouteMode): ProxyRouteMode {
  if (mode !== 'rule' && mode !== 'global' && mode !== 'direct') {
    throw new Error('分流模式只能是规则、全局或直连')
  }
  store.set(MODE_KEY, mode)
  return mode
}

function buildConfig(store: Store, nodes: ProxyNode[], activeId: string): object {
  /*
   * 全部节点一次写进 selector。切节点只打 Clash API 改选中项，
   * 不再停进程重写配置——那一次重启要把系统代理摘掉再挂上，体感就是卡住。
   * interrupt_exist_connections 让已经建立的连接跟着新节点走，而不是粘在旧出口上。
   */
  const proxies = nodes.map((node, index) => ({ ...decodeNode(node.uri), tag: `node-${index}` }))
  const activeIndex = Math.max(0, nodes.findIndex((node) => node.id === activeId))
  const mode = getRouteMode(store)
  /*
   * 规则模式的国内直连靠远程 .srs。sing-box 第一次启动会同步下载，
   * 失败就整份配置起不来，所以 download_detour 必须走直连：
   * 这时代理自己还没监听，绕到 proxy 出口只会卡死。
   * 缓存写进 cache.db，之后离线也能用上次拉到的规则。
   */
  const route =
    mode === 'rule'
      ? {
          rules: [
            { ip_is_private: true, outbound: 'direct' },
            { rule_set: ['geoip-cn', 'geosite-cn'], outbound: 'direct' },
          ],
          rule_set: [
            {
              type: 'remote',
              tag: 'geoip-cn',
              format: 'binary',
              url: `${RULESET_BASE}/sing-geoip@rule-set/geoip-cn.srs`,
              download_detour: 'direct',
            },
            {
              type: 'remote',
              tag: 'geosite-cn',
              format: 'binary',
              url: `${RULESET_BASE}/sing-geosite@rule-set/geosite-cn.srs`,
              download_detour: 'direct',
            },
          ],
          final: 'proxy',
          auto_detect_interface: true,
        }
      : { final: 'proxy', auto_detect_interface: true }
  return {
    log: { level: 'warn', timestamp: true },
    inbounds: [{ type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: getLocalPort(store) }],
    outbounds: [
      {
        type: 'selector',
        tag: 'proxy',
        outbounds: proxies.map((item) => item.tag),
        default: proxies[activeIndex]?.tag ?? proxies[0]?.tag,
        interrupt_exist_connections: true,
      },
      ...proxies,
      { type: 'direct', tag: 'direct' },
    ],
    route,
    experimental: {
      clash_api: {
        external_controller: `127.0.0.1:${CLASH_API_PORT}`,
        secret: CLASH_API_SECRET,
      },
      cache_file: { enabled: true, path: path.join(coreDir(), 'cache.db') },
    },
  }
}

function nodeName(uri: string, fallback: string): string {
  const hash = uri.includes('#') ? decodeURIComponent(uri.slice(uri.indexOf('#') + 1)) : ''
  return hash.trim() || fallback
}

export function listNodes(store: Store): ProxyNode[] {
  return (store.get(NODE_KEY, []) as ProxyNode[]) ?? []
}

export async function addNodes(store: Store, links: string): Promise<ProxyNode[]> {
  const parsed: ProxyNode[] = []
  for (const raw of links.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    // 订阅解码后可能出现注释行或空行，只接受标准分享链接
    if (!/^(socks5?|https?|ss|trojan|vless):\/\//i.test(raw)) continue
    const uri = raw
    decodeNode(uri)
    const protocol = new URL(uri).protocol.replace(':', '')
    parsed.push({
      id: createHash('sha1').update(uri).digest('hex').slice(0, 16),
      name: nodeName(uri, `${protocol} · ${new URL(uri).hostname}`),
      uri,
      type: protocol,
    })
  }
  if (!parsed.length) throw new Error('没有识别到受支持的节点链接')
  const existing = listNodes(store)
  const nodes = [...existing, ...parsed.filter((node) => !existing.some((item) => item.id === node.id))]
  store.set(NODE_KEY, nodes)
  if (!store.get(ACTIVE_KEY)) store.set(ACTIVE_KEY, nodes[0].id)
  // 运行中的 selector 只有启动时那一份节点，新节点不重载就切不过去
  if (parsed.length && coreProcess && coreProcess.exitCode === null) await reloadCore(store)
  return nodes
}

export async function selectNode(store: Store, id: string): Promise<void> {
  const nodes = listNodes(store)
  const index = nodes.findIndex((node) => node.id === id)
  if (index < 0) throw new Error('找不到该代理节点')
  store.set(ACTIVE_KEY, id)
  // 核心没在跑时只记选择，下次启动用这份配置；在跑就热切，失败再整进程换
  if (coreProcess && coreProcess.exitCode === null) {
    const switched = await switchSelector(`node-${index}`)
    if (!switched) await reloadCore(store)
  }
}

export async function removeNode(store: Store, id: string): Promise<ProxyNode[]> {
  const wasRunning = Boolean(coreProcess && coreProcess.exitCode === null)
  const wasActive = store.get(ACTIVE_KEY) === id
  if (wasRunning && wasActive) await stopProxy(store)
  const nodes = listNodes(store).filter((node) => node.id !== id)
  store.set(NODE_KEY, nodes)
  if (wasActive) store.set(ACTIVE_KEY, nodes[0]?.id ?? '')
  // 删的不是当前节点时核心还在跑，但 selector 里仍挂着已删除的出口，重载一次对齐
  if (wasRunning && !wasActive && nodes.length) await reloadCore(store)
  return nodes
}

export function getProxyState(store: Store): ProxyClientState {
  const nodes = listNodes(store)
  const activeNodeId = (store.get(ACTIVE_KEY) as string | undefined) || nodes[0]?.id
  return {
    running: Boolean(coreProcess && coreProcess.exitCode === null),
    coreReady: existsSync(coreBinary()) || Boolean(findBundledCore()),
    activeNodeId,
    localPort: getLocalPort(store),
    systemProxy: false,
    routeMode: getRouteMode(store),
    nodes,
    ...(lastError ? { error: lastError } : {}),
    ...(lastLog ? { log: lastLog.slice(-1000) } : {}),
  }
}

let activeStore: Store | null = null

async function getSystemProxySafe(store: Store): Promise<SystemProxyConfig | null> {
  try {
    return await getSystemProxy(store)
  } catch {
    return null
  }
}

export async function startProxy(store: Store): Promise<ProxyClientState> {
  activeStore = store
  if (coreProcess && coreProcess.exitCode === null) return getProxyState(store)

  const nodes = listNodes(store)
  const activeNodeId = (store.get(ACTIVE_KEY) as string | undefined) || nodes[0]?.id
  const node = nodes.find((item) => item.id === activeNodeId)
  if (!node) throw new Error('请先添加一个代理节点')

  stopping = false
  lastError = ''
  lastLog = '正在准备 sing-box 核心…'

  let binary: string
  try {
    binary = await ensureCore()
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error)
    throw error
  }

  const configPath = path.join(coreDir(), 'active-config.json')
  const localPort = getLocalPort(store)
  writeFileSync(configPath, JSON.stringify(buildConfig(store, nodes, node.id), null, 2), { mode: 0o600 })

  const child = spawn(binary, ['run', '-c', configPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  coreProcess = child
  const appendLog = (chunk: Buffer | string) => {
    lastLog = `${lastLog}\n${chunk.toString()}`.slice(-2000)
  }
  child.stdout?.on('data', appendLog)
  child.stderr?.on('data', appendLog)
  child.once('error', (error) => {
    lastError = error.message
  })
  child.once('exit', (code) => {
    coreProcess = null
    if (!stopping && code !== 0) lastError = `sing-box 已退出（${code ?? '未知'}）`
    if (!stopping) restoreSystemProxy().catch(() => undefined)
  })

  await waitForCore(child, localPort).catch(async (error) => {
    stopping = true
    child.kill()
    coreProcess = null
    lastError = error instanceof Error ? error.message : String(error)
    throw error
  })

  // 核心起好后把系统代理指向本机 mixed 端口；关闭时恢复启用前的设置。
  // 已经指到同一个端口就别再走一遍 networksetup：切节点不该碰系统代理。
  await ensureSystemProxy(store, localPort)
  return { ...getProxyState(store), systemProxy: true }
}

/** Clash API 改 selector 的选中项。连不上或核心拒绝时返回 false，交给调用方重启 */
async function switchSelector(tag: string): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${CLASH_API_PORT}/proxies/proxy`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${CLASH_API_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: tag }),
      signal: AbortSignal.timeout(1500),
    })
    return response.status === 204
  } catch {
    return false
  }
}

/**
 * 运行中重写配置并换进程，但系统代理保持指向本机端口。
 * 端口没变，系统设置不用动；只等旧进程退出再拉起，窗口期通常远短于「摘代理 + 重启 + 再挂代理」。
 */
async function reloadCore(store: Store): Promise<ProxyClientState> {
  const child = coreProcess
  stopping = true
  coreProcess = null
  if (child && child.exitCode === null) {
    child.kill()
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 800)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  stopping = false
  return startProxy(store)
}

async function ensureSystemProxy(store: Store, port: number): Promise<void> {
  const current = await getSystemProxySafe(store)
  if (!current) return
  if (current.enabled && current.host === '127.0.0.1' && current.port === port && current.protocol === 'http') return
  await setSystemProxy(store, {
    enabled: true,
    host: '127.0.0.1',
    port,
    protocol: 'http',
    bypass: current.bypass || '<local>',
  })
}

function waitForCore(child: ChildProcess, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`代理核心启动超时：${lastLog.slice(-400)}`)), 10000)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`sing-box 启动失败（${code ?? '未知'}）：${lastLog.slice(-400)}`))
    })
    // mixed 入站监听成功后会开始接受连接，直接探测本地端口最可靠
    const probe = () => {
      if (child.exitCode !== null) return
      const socket = new net.Socket()
      socket.once('connect', () => {
        socket.destroy()
        clearTimeout(timer)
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

async function restoreSystemProxy(): Promise<void> {
  const store = activeStore
  if (!store) return
  const current = await getSystemProxySafe(store)
  // 端口可能被用户改过，比对时用当前配置而不是写死的常量
  if (current?.host === '127.0.0.1' && current.port === getLocalPort(store)) {
    await setSystemProxy(store, { ...current, enabled: false }).catch(() => undefined)
  }
}

export async function stopProxy(store: Store): Promise<ProxyClientState> {
  activeStore = store
  stopping = true
  await restoreSystemProxy()
  const child = coreProcess
  coreProcess = null
  if (child) {
    child.kill()
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve()
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 3000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  return getProxyState(store)
}

/**
 * 修改本地端口。核心正在运行时必须重启才生效：
 * sing-box 的入站端口写在启动时的配置里，改 store 不会热更新。
 */
/**
 * 切换分流模式。规则 / 全局都要重写 sing-box 配置，运行中只能停掉再拉起。
 * 直连则把核心和系统代理一起关掉：本机端口不再接管流量。
 */
export async function updateRouteMode(store: Store, mode: ProxyRouteMode): Promise<ProxyClientState> {
  const previous = getRouteMode(store)
  const next = setRouteMode(store, mode)
  if (next === previous) return getProxyState(store)
  const wasRunning = Boolean(coreProcess && coreProcess.exitCode === null)
  if (next === 'direct') {
    if (wasRunning) await stopProxy(store)
    return getProxyState(store)
  }
  if (!wasRunning) return getProxyState(store)
  // 规则集只在启动时读配置，模式变化必须换进程；系统代理不用动
  return reloadCore(store)
}

export async function updateLocalPort(store: Store, port: number): Promise<ProxyClientState> {
  const previous = getLocalPort(store)
  const next = setLocalPort(store, port)
  if (next === previous) return getProxyState(store)
  const wasRunning = Boolean(coreProcess && coreProcess.exitCode === null)
  if (!wasRunning) return getProxyState(store)
  // 入站端口变了，旧的系统代理指向会失效，先停干净再按新端口挂上
  await stopProxy(store)
  return startProxy(store)
}

export async function importSubscription(store: Store, url: string): Promise<ProxyNode[]> {
  let response: Response
  try {
    response = await fetch(url, { headers: { 'User-Agent': 'devNotes-proxy-client' }, signal: AbortSignal.timeout(20000) })
  } catch (error) {
    throw new Error(`订阅获取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) throw new Error(`订阅获取失败：HTTP ${response.status}`)
  const text = await response.text()
  const decoded = Buffer.from(text.trim(), 'base64').toString('utf8')
  return addNodes(store, /:\/\//.test(decoded) ? decoded : text)
}

export function shutdownProxy(): void {
  stopping = true
  if (coreProcess) {
    coreProcess.kill()
    coreProcess = null
  }
}

export async function testLatency(store: Store, id: string): Promise<{ ok: boolean; ms: number; error?: string }> {
  const node = listNodes(store).find((item) => item.id === id)
  if (!node) throw new Error('找不到该代理节点')
  const parsed = new URL(node.uri.startsWith('ss://') && !/^ss:\/\/.+@/.test(node.uri) ? normalizeShadowsocks(node.uri) : node.uri)
  const host = parsed.hostname
  const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80)
  const started = Date.now()
  return new Promise((resolve) => {
    const socket = new net.Socket()
    socket.setTimeout(6000)
    socket.once('connect', () => {
      socket.destroy()
      resolve({ ok: true, ms: Date.now() - started })
    })
    socket.once('timeout', () => {
      socket.destroy()
      resolve({ ok: false, ms: -1, error: '连接超时' })
    })
    socket.once('error', (error: Error) => {
      socket.destroy()
      resolve({ ok: false, ms: -1, error: error.message })
    })
    socket.connect(port, host)
  })
}
