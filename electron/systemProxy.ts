import { execFile } from 'child_process'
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
  services: Record<string, { web: string; secure: string; socks: string }>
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

function macProxyEnabled(output: string): boolean {
  return /Enabled:\s*Yes/i.test(output)
}

async function macActiveServices(): Promise<string[]> {
  const services = await macServices()
  const active: string[] = []
  for (const service of services) {
    try {
      const info = await run('/usr/sbin/networksetup', ['-getinfo', service])
      if (/IP address:\s*(?!在使用 DHCP 时|若使用 DHCP)/i.test(info) || /IP address:\s*\d+\.\d+\.\d+\.\d+/i.test(info)) {
        active.push(service)
      }
    } catch {
      // 某些虚拟网络服务可能无法读取，跳过即可
    }
  }
  return active.length ? active : services.filter((service) => !/Thunderbolt Bridge|Bluetooth PAN/i.test(service))
}

async function getMacStatus(): Promise<SystemProxyConfig> {
  const services = await macActiveServices()
  for (const service of services) {
    const output = await macProxy(service, 'web')
    if (macProxyEnabled(output)) {
      const host = output.match(/Server:\s*(\S+)/i)?.[1] ?? DEFAULT_CONFIG.host
      const port = parsePort(output.match(/Port:\s*(\S+)/i)?.[1] ?? '') ?? DEFAULT_CONFIG.port
      return { ...DEFAULT_CONFIG, enabled: true, host, port, protocol: 'http' }
    }
  }
  return { ...DEFAULT_CONFIG, enabled: false }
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
        existing.services[service] = {
          web: await macProxy(service, 'web'),
          secure: await macProxy(service, 'secure'),
          socks: await macProxy(service, 'socks'),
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
  if (backup?.platform === 'darwin' && backup.mac) {
    for (const [service, values] of Object.entries(backup.mac.services)) {
      await restoreMacProxy(service, 'web', values.web)
      await restoreMacProxy(service, 'secure', values.secure)
      await restoreMacProxy(service, 'socks', values.socks)
    }
    store.delete(STORE_KEY)
  } else {
    for (const service of services) {
      await run('/usr/sbin/networksetup', ['-setwebproxystate', service, 'off'])
      await run('/usr/sbin/networksetup', ['-setsecurewebproxystate', service, 'off'])
      await run('/usr/sbin/networksetup', ['-setsocksfirewallproxystate', service, 'off'])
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

export async function getSystemProxy(store: Store): Promise<SystemProxyConfig> {
  if (process.platform === 'darwin') return getMacStatus()
  if (process.platform === 'win32') return getWindowsStatus()
  return { ...DEFAULT_CONFIG }
}

export async function setSystemProxy(store: Store, input: Partial<SystemProxyConfig>): Promise<SystemProxyConfig> {
  const config = normalize({ ...DEFAULT_CONFIG, ...input })
  if (process.platform === 'darwin') await setMacProxy(store, config)
  else if (process.platform === 'win32') await setWindowsProxy(store, config)
  else throw new Error('当前系统暂不支持修改系统代理')
  return getSystemProxy(store)
}
