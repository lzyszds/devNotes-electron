import { execFile, execFileSync } from 'child_process'
import { app } from 'electron'
import { promisify } from 'util'
import type Store from 'electron-store'

const execFileAsync = promisify(execFile)
const STORE_KEY = 'system-proxy-state'

type ProxyProtocol = 'http' | 'https' | 'socks5'

export interface SystemProxyConfig {
  enabled: boolean
  host: string
  port: number
  protocol: ProxyProtocol
  bypass: string
}

interface MacProxyBackup {
  services: Record<string, { web: string; secure: string; socks: string; bypass?: string }>
}

interface WindowsProxyBackup {
  proxyEnable: string
  proxyServer: string
  proxyOverride: string
}

type ProxyBackup = { platform: NodeJS.Platform; mac?: MacProxyBackup; windows?: WindowsProxyBackup }

const DEFAULT_CONFIG: SystemProxyConfig = {
  enabled: false,
  host: '127.0.0.1',
  port: 7890,
  protocol: 'http',
  bypass: '<local>',
}

async function run(command: string, args: string[]): Promise<string> {
  const result = await execFileAsync(command, args, { encoding: 'utf8', windowsHide: true })
  return result.stdout.trim()
}

function parsePort(value: string): number | null {
  const port = Number(value.trim())
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null
}

function normalize(config: Partial<SystemProxyConfig>): SystemProxyConfig {
  const host = String(config.host ?? '').trim()
  const port = Number(config.port)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('请输入有效的代理主机和端口')
  }
  if (!['http', 'https', 'socks5'].includes(config.protocol ?? '')) {
    throw new Error('代理协议无效')
  }
  return {
    enabled: Boolean(config.enabled),
    host,
    port,
    protocol: config.protocol as ProxyProtocol,
    bypass: String(config.bypass ?? '<local>').trim(),
  }
}

async function macServices(): Promise<string[]> {
  const output = await run('/usr/sbin/networksetup', ['-listallnetworkservices'])
  return output
    .split(/\r?\n/)
    .slice(1)
    .map((item) => item.replace(/^\*\s*/, '').trim())
    .filter(Boolean)
}

async function macProxy(service: string, kind: 'web' | 'secure' | 'socks'): Promise<string> {
  return run('/usr/sbin/networksetup', [`-get${kind === 'web' ? 'web' : kind === 'secure' ? 'secureweb' : 'socksfirewall'}proxy`, service])
}

async function macProxyBypassDomains(service: string): Promise<string> {
  return run('/usr/sbin/networksetup', ['-getproxybypassdomains', service])
}

function macProxyEnabled(output: string): boolean {
  return /Enabled:\s*Yes/i.test(output)
}

function parseMacEndpoint(output: string): { host: string; port: number } | null {
  const host = output.match(/Server:\s*(\S+)/i)?.[1]
  const port = parsePort(output.match(/Port:\s*(\S+)/i)?.[1] ?? '')
  if (!host || !port) return null
  return { host, port }
}

function isSameLocalProxy(output: string, host: string, port: number): boolean {
  if (!macProxyEnabled(output)) return false
  const endpoint = parseMacEndpoint(output)
  return Boolean(endpoint && endpoint.host === host && endpoint.port === port)
}

function parseMacBypassDomains(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item && !/^There aren't any/i.test(item))
}

async function macActiveServices(): Promise<string[]> {
  const services = await macServices()
  const infos = await Promise.all(services.map((service) =>
    run('/usr/sbin/networksetup', ['-getinfo', service]).catch(() => ''),
  ))
  const active = services.filter((_, index) => /IP address:\s*\d+\.\d+\.\d+\.\d+/i.test(infos[index]))
  return active.length ? active : services.filter((service) => !/Thunderbolt Bridge|Bluetooth PAN/i.test(service))
}

/*
 * 读状态必须覆盖所有活动服务的 web / secure / socks 三项。
 * 之前只读 web 且跳过未启用的服务，导致「Ethernet 的 HTTP 关着、HTTPS/SOCKS 开着、
 * Wi-Fi 的 HTTP 开着」这种半残状态被误判成已正确启用，ensureSystemProxy 直接早退不纠正。
 *
 * 现在只有所有活动服务都一致处于「HTTP/HTTPS 开启且指向同一 host:port、SOCKS 关闭」时，
 * 才上报 enabled: true；只要有一项不一致就上报 enabled: false，同时尽量带回检测到的
 * host:port，方便关闭路径判断它是不是指向本机代理。
 */
async function getMacStatus(): Promise<SystemProxyConfig> {
  const services = await macActiveServices()
  if (!services.length) return { ...DEFAULT_CONFIG, enabled: false }
  let candidate: { host: string; port: number } | null = null
  let allHttpUniform = true
  let anyEnabled = false
  const bypassDomains = new Set<string>()

  for (const service of services) {
    const [webOut, secureOut, socksOut, bypassOut] = await Promise.all([
      macProxy(service, 'web'),
      macProxy(service, 'secure'),
      macProxy(service, 'socks'),
      macProxyBypassDomains(service),
    ])
    for (const domain of parseMacBypassDomains(bypassOut)) bypassDomains.add(domain)
    const webOn = macProxyEnabled(webOut)
    const secureOn = macProxyEnabled(secureOut)
    const socksOn = macProxyEnabled(socksOut)
    const webEp = webOn ? parseMacEndpoint(webOut) : null
    const secureEp = secureOn ? parseMacEndpoint(secureOut) : null
    const socksEp = socksOn ? parseMacEndpoint(socksOut) : null

    if (webOn || secureOn || socksOn) {
      anyEnabled = true
      candidate = candidate ?? webEp ?? secureEp ?? socksEp
    }

    if (!webOn || !secureOn || socksOn || !webEp || !secureEp) {
      allHttpUniform = false
      continue
    }
    if (webEp.host !== secureEp.host || webEp.port !== secureEp.port) {
      allHttpUniform = false
      continue
    }
    if (candidate && (webEp.host !== candidate.host || webEp.port !== candidate.port)) {
      allHttpUniform = false
    }
  }

  if (!anyEnabled || !candidate) return { ...DEFAULT_CONFIG, enabled: false }
  return {
    ...DEFAULT_CONFIG,
    enabled: allHttpUniform,
    host: candidate.host,
    port: candidate.port,
    protocol: 'http',
    bypass: [...bypassDomains].join(','),
  }
}

function sanitizeMacBackupOutput(output: string, host: string, port: number): string {
  // 如果开代理时该项已经指着我们自己的 host:port（常见于上次异常退出残留），
  // 按「原为关闭」记录，绝不能把死端口存成用户原始设置，否则关闭时会重新开回去。
  if (isSameLocalProxy(output, host, port)) {
    return 'Enabled: No\nServer: \nPort: 0\nAuthenticated Proxy Enabled: 0'
  }
  return output
}

async function setMacProxy(store: Store, config: SystemProxyConfig): Promise<void> {
  const services = await macActiveServices()
  if (!services.length) throw new Error('未找到可用的网络服务')

  if (config.enabled) {
    /*
     * 备份是为了关闭时还原「开代理之前」的设置。已经有一份就不要重读：
     * 重读会把我们自己刚写进去的 127.0.0.1 当成用户原设置存下来，
     * 关闭时就恢复不回去，而且每个网卡要再打三轮 networksetup。
     */
    const saved = store.get(STORE_KEY) as ProxyBackup | undefined
    if (!(saved?.platform === 'darwin' && saved.mac)) {
      const existing: MacProxyBackup = { services: {} }
      for (const service of services) {
        const [web, secure, socks, bypass] = await Promise.all([
          macProxy(service, 'web'),
          macProxy(service, 'secure'),
          macProxy(service, 'socks'),
          macProxyBypassDomains(service),
        ])
        existing.services[service] = {
          web: sanitizeMacBackupOutput(web, config.host, config.port),
          secure: sanitizeMacBackupOutput(secure, config.host, config.port),
          socks: sanitizeMacBackupOutput(socks, config.host, config.port),
          bypass,
        }
      }
      store.set(STORE_KEY, { platform: process.platform, mac: existing } satisfies ProxyBackup)
    }

    for (const service of services) {
      const command = config.protocol === 'socks5' ? '-setsocksfirewallproxy' : '-setwebproxy'
      await run('/usr/sbin/networksetup', [command, service, config.host, String(config.port)])
      if (config.protocol !== 'socks5') {
        await run('/usr/sbin/networksetup', ['-setsecurewebproxy', service, config.host, String(config.port)])
      }
      if (config.protocol === 'socks5') {
        await run('/usr/sbin/networksetup', ['-setsocksfirewallproxystate', service, 'on'])
        await run('/usr/sbin/networksetup', ['-setwebproxystate', service, 'off'])
        await run('/usr/sbin/networksetup', ['-setsecurewebproxystate', service, 'off'])
      } else {
        await run('/usr/sbin/networksetup', ['-setwebproxystate', service, 'on'])
        await run('/usr/sbin/networksetup', ['-setsecurewebproxystate', service, 'on'])
        await run('/usr/sbin/networksetup', ['-setsocksfirewallproxystate', service, 'off'])
      }
      if (config.bypass) await run('/usr/sbin/networksetup', ['-setproxybypassdomains', service, ...config.bypass.split(/[,\n\s]+/).filter(Boolean)])
    }
    return
  }

  const backup = store.get(STORE_KEY) as ProxyBackup | undefined
  const restoredServices = new Set<string>()
  if (backup?.platform === 'darwin' && backup.mac) {
    for (const [service, values] of Object.entries(backup.mac.services)) {
      restoredServices.add(service)
      await restoreMacProxy(service, 'web', sanitizeMacBackupOutput(values.web, config.host, config.port))
      await restoreMacProxy(service, 'secure', sanitizeMacBackupOutput(values.secure, config.host, config.port))
      await restoreMacProxy(service, 'socks', sanitizeMacBackupOutput(values.socks, config.host, config.port))
      if (values.bypass !== undefined) await restoreMacProxyBypassDomains(service, values.bypass)
    }
    store.delete(STORE_KEY)
  }

  // 兜底：对于备份里没有覆盖到的活动服务（例如开代理期间新插了网线/切了 Wi-Fi，
  // 或备份已丢失），把仍指向本机目标端口的协议一并关掉，避免留下死端口。
  for (const service of services) {
    if (restoredServices.has(service)) continue
    const [web, secure, socks] = await Promise.all([
      macProxy(service, 'web'),
      macProxy(service, 'secure'),
      macProxy(service, 'socks'),
    ])
    const noBackup = !(backup?.platform === 'darwin' && backup.mac)
    if (noBackup || isSameLocalProxy(web, config.host, config.port)) {
      await run('/usr/sbin/networksetup', ['-setwebproxystate', service, 'off']).catch(() => undefined)
    }
    if (noBackup || isSameLocalProxy(secure, config.host, config.port)) {
      await run('/usr/sbin/networksetup', ['-setsecurewebproxystate', service, 'off']).catch(() => undefined)
    }
    if (noBackup || isSameLocalProxy(socks, config.host, config.port)) {
      await run('/usr/sbin/networksetup', ['-setsocksfirewallproxystate', service, 'off']).catch(() => undefined)
    }
  }
}

async function restoreMacProxy(service: string, kind: 'web' | 'secure' | 'socks', output: string): Promise<void> {
  const stateFlag = kind === 'web' ? '-setwebproxystate' : kind === 'secure' ? '-setsecurewebproxystate' : '-setsocksfirewallproxystate'
  const setFlag = kind === 'web' ? '-setwebproxy' : kind === 'secure' ? '-setsecurewebproxy' : '-setsocksfirewallproxy'
  if (!macProxyEnabled(output)) {
    await run('/usr/sbin/networksetup', [stateFlag, service, 'off'])
    return
  }
  const host = output.match(/Server:\s*(\S+)/i)?.[1]
  const port = output.match(/Port:\s*(\S+)/i)?.[1]
  if (!host || !port) throw new Error(`无法恢复网络服务 ${service} 的代理配置`)
  await run('/usr/sbin/networksetup', [setFlag, service, host, port])
  await run('/usr/sbin/networksetup', [stateFlag, service, 'on'])
}

async function restoreMacProxyBypassDomains(service: string, output: string | undefined): Promise<void> {
  const domains = parseMacBypassDomains(output ?? '')
  await run('/usr/sbin/networksetup', [
    '-setproxybypassdomains',
    service,
    ...(domains.length ? domains : ['Empty']),
  ])
}

async function windowsRead(): Promise<WindowsProxyBackup> {
  const output = await run('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'])
  const read = (name: string) => output.match(new RegExp(`\\s${name}\\s+REG_[A-Z0-9]+\\s+(.+)`, 'i'))?.[1].trim() ?? ''
  return { proxyEnable: read('ProxyEnable'), proxyServer: read('ProxyServer'), proxyOverride: read('ProxyOverride') }
}

async function getWindowsStatus(): Promise<SystemProxyConfig> {
  const state = await windowsRead()
  const match = state.proxyServer.match(/^(?:https?|socks5?)=([^;]+)|^([^;]+)$/i)
  const value = match?.[1] ?? match?.[2] ?? ''
  const [host, rawPort] = value.split(':')
  const port = parsePort(rawPort ?? '')
  return { ...DEFAULT_CONFIG, enabled: state.proxyEnable === '0x1', host: host || DEFAULT_CONFIG.host, port: port ?? DEFAULT_CONFIG.port }
}

async function setWindowsProxy(store: Store, config: SystemProxyConfig): Promise<void> {
  if (config.enabled) {
    const saved = store.get(STORE_KEY) as ProxyBackup | undefined
    // 同 macOS：已有备份就别再用当前值覆盖，否则关掉时代理恢复不回用户原来的设置
    if (!(saved?.platform === 'win32' && saved.windows)) {
      store.set(STORE_KEY, { platform: process.platform, windows: await windowsRead() } satisfies ProxyBackup)
    }
    const server = `${config.protocol}=${config.host}:${config.port}`
    await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f'])
    await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', server, '/f'])
    await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', config.bypass, '/f'])
  } else {
    const backup = store.get(STORE_KEY) as ProxyBackup | undefined
    const state = backup?.platform === 'win32' ? backup.windows : undefined
    if (state) {
      await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', state.proxyEnable === '0x1' ? '1' : '0', '/f'])
      if (state.proxyServer) await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', state.proxyServer, '/f'])
      if (state.proxyOverride) await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', state.proxyOverride, '/f'])
      store.delete(STORE_KEY)
    } else {
      await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'])
    }
  }
  // 让已打开的应用立刻感知代理变化；部分系统没有 wininet，失败忽略即可
  await run('rundll32.exe', ['wininet.dll,InternetSetOption', 'NULL', '39', 'NULL', '0']).catch(() => undefined)
}

/* ---------------- 系统 DNS 接管（TUN 模式专用） ---------------- */

/*
 * 为什么要接管系统 DNS：sing-box 的 TUN 只在路由层接管流量，`dns_mode: hijack` 在
 * macOS 上实测并不能改写系统解析器（scutil --dns 里始终没有 TUN 的 nameserver）。
 * 浏览器仍按系统 DNS 查域名，而运营商/路由器 DNS 对境外域名返回污染结果
 * （i.ytimg.com 被解析成 Facebook 段），表现就是 YouTube 封面全挂、X 详情报错。
 * 这里用 networksetup 把当前活动网卡的 DNS 指向 TUN 的 fake-ip 网关，查询进入 sing-box。
 *
 * 备份单独存一个 key：系统代理和 DNS 是两套开关，不能共用一份备份。DNS 的原始值
 * 可能为空（走 DHCP），还原时必须还原成「空」而不是某个写死的值。
 */
const DNS_STORE_KEY = 'system-dns-state'
/** 开 TUN 时写入的系统 DNS：TUN 网卡上的 fake-ip DNS 地址（与 configBuilder 的 TUN_DNS_V4 一致） */
export const TUN_SYSTEM_DNS = ['172.19.0.2']

interface MacDnsBackup {
  /** 服务名 → 原始 DNS 列表；空数组表示原来走 DHCP（没有显式 DNS） */
  services: Record<string, string[]>
}

async function macDns(service: string): Promise<string[]> {
  try {
    const output = await run('/usr/sbin/networksetup', ['-getdnsservers', service])
    // 未设置时 networksetup 输出一句英文提示，而不是 IP 列表
    if (/There aren't any DNS Servers/i.test(output)) return []
    return output.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
  } catch {
    return []
  }
}

async function setMacDns(store: Store, servers: string[]): Promise<void> {
  if (process.platform !== 'darwin') return
  const services = await macActiveServices()
  if (!services.length) return

  const saved = store.get(DNS_STORE_KEY) as MacDnsBackup | undefined
  // 已有备份就不覆盖：重载 / 反复开 TUN 时再读到的会是我们自己写进去的 172.19.0.2
  if (!saved) {
    const services0: Record<string, string[]> = {}
    for (const service of services) services0[service] = await macDns(service)
    store.set(DNS_STORE_KEY, { services: services0 } satisfies MacDnsBackup)
  }

  for (const service of services) {
    // Empty 是 networksetup 的专用值：清空显式 DNS、回到 DHCP 下发的配置
    await run('/usr/sbin/networksetup', ['-setdnsservers', service, ...(servers.length ? servers : ['Empty'])]).catch(() => undefined)
  }
}

/** 还原系统 DNS 到接管前（空列表还原成 Empty / DHCP）。可重复调用，没有备份时什么都不做。 */
export async function restoreSystemDns(store: Store): Promise<void> {
  if (process.platform !== 'darwin') return
  const backup = store.get(DNS_STORE_KEY) as MacDnsBackup | undefined
  if (!backup) return
  for (const [service, servers] of Object.entries(backup.services)) {
    await run('/usr/sbin/networksetup', ['-setdnsservers', service, ...(servers.length ? servers : ['Empty'])]).catch(() => undefined)
  }
  store.delete(DNS_STORE_KEY)
}

/** 接管系统 DNS 为 TUN 网关，供开 TUN 时调用。切网卡 / 重载时幂等。 */
export async function applySystemDns(store: Store): Promise<void> {
  await setMacDns(store, TUN_SYSTEM_DNS)
}

/**
 * 启动自愈：上次进程被 SIGKILL / 断电等无法捕获的路径杀死，系统 DNS 可能还停在
 * TUN 网关，而内核已经不在 —— 此时系统解析不了任何域名，等于断网。
 *
 * 判断依据是「有 DNS 备份」：备份只在接管期间存在，正常退出会被 restoreSystemDns 删掉。
 * 所以开新进程时还留着备份，就说明上次没收干净，直接按备份还原。内核是否已在跑不影响这个
 * 判断 —— 内核在跑时后面的 applySystemDns 会把 DNS 再设回去（内核由 startProxy 拉起，
 * 那时才调 applySystemDns）。
 */
export async function recoverStaleSystemDns(store: Store): Promise<void> {
  if (process.platform !== 'darwin') return
  if (!app.isPackaged) return
  if (!store.get(DNS_STORE_KEY)) return
  await restoreSystemDns(store)
}

/**
 * 同步还原系统 DNS，专给「来不及 await 的退出路径」用（SIGINT / SIGTERM / 未捕获异常）。
 *
 * execFile 是异步的，进程退出时发出的异步命令多半来不及执行；这里用 execFileSync 阻塞到
 * networksetup 返回。只碰有备份的服务，正常退出时备份已被 restoreSystemDns 删掉，这里就是 no-op。
 * 单条失败不影响其他服务：宁可少还原一张网卡，也不能让退出流程卡死。
 */
export function restoreSystemDnsSync(store: Store): void {
  if (process.platform !== 'darwin') return
  if (!app.isPackaged) return
  let backup: MacDnsBackup | undefined
  try {
    backup = store.get(DNS_STORE_KEY) as MacDnsBackup | undefined
  } catch {
    return
  }
  if (!backup) return
  for (const [service, servers] of Object.entries(backup.services)) {
    try {
      execFileSync('/usr/sbin/networksetup', ['-setdnsservers', service, ...(servers.length ? servers : ['Empty'])], {
        stdio: 'ignore',
        timeout: 3000,
      })
    } catch {
      /* 单张网卡失败就跳过，继续还其他网卡 */
    }
  }
  try {
    store.delete(DNS_STORE_KEY)
  } catch {
    /* 存储写不进去也不阻塞退出：至少本次系统 DNS 已经还原 */
  }
}

export function getOriginalProxyBypass(store: Store): string | undefined {
  const backup = store.get(STORE_KEY) as ProxyBackup | undefined
  if (backup?.platform === 'darwin' && backup.mac) {
    const domains = new Set<string>()
    let hasBypassBackup = false
    for (const values of Object.values(backup.mac.services)) {
      if (values.bypass !== undefined) hasBypassBackup = true
      for (const domain of parseMacBypassDomains(values.bypass ?? '')) domains.add(domain)
    }
    return hasBypassBackup ? [...domains].join(',') : undefined
  }
  if (backup?.platform === 'win32' && backup.windows) return backup.windows.proxyOverride
  return undefined
}

export async function getSystemProxy(store: Store): Promise<SystemProxyConfig> {
  if (process.platform === 'darwin') return getMacStatus()
  if (process.platform === 'win32') return getWindowsStatus()
  return { ...DEFAULT_CONFIG }
}

export async function applySystemProxy(store: Store, input: Partial<SystemProxyConfig>): Promise<void> {
  const config = normalize({ ...DEFAULT_CONFIG, ...input })
  if (process.platform === 'darwin') await setMacProxy(store, config)
  else if (process.platform === 'win32') await setWindowsProxy(store, config)
  else throw new Error('当前系统暂不支持修改系统代理')
}

export async function setSystemProxy(store: Store, input: Partial<SystemProxyConfig>): Promise<SystemProxyConfig> {
  await applySystemProxy(store, input)
  return getSystemProxy(store)
}
