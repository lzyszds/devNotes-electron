/*
 * 局域网双路设备发现（多网卡子网 UDP 广播 + 原生 mDNS）与可达性探测。
 *
 * 为什么不再用旧版单一 255.255.255.255 广播：
 * 1. 多网卡环境（Wi-Fi + 有线 + Clash/VPN TUN 虚拟网卡）下，255.255.255.255 常从默认路由的虚拟网卡发出，
 *    真正的物理局域网段完全收不到；
 * 2. 对每张非回环、非虚拟的 IPv4 网卡计算各自的子网定向广播地址分别发送，并同时跑一条
 *    `_devnotes-share._tcp.local` mDNS 组播路径，两路互为兜底；
 * 3. 发现包携带本机全部可用 IPv4，连对端前做并发 TCP 探测，自动挑第一条真正通的地址。
 */
import { spawnSync } from 'node:child_process'
import dgram, { type Socket as UdpSocket } from 'node:dgram'
import net from 'node:net'
import os from 'node:os'
import { sanitizeScreenName } from './configBuilder'
import { pushLog } from './core'
import { runWinElevatedPowerShell } from './systemService'
import type {
  DeskflowDiagnostics,
  DeskflowDiscoveredPeer,
  DeskflowNetInterfaceInfo,
} from './types'

export const DISCOVERY_UDP_PORT = 24801
const DISCOVERY_MAGIC = 'devnotes-share-v2'
const MDNS_ADDR = '224.0.0.251'
const MDNS_PORT = 5353
const MDNS_SERVICE = '_devnotes-share._tcp.local'
const BROADCAST_INTERVAL_MS = 4000
const PEER_TTL_MS = 18000

const WIN_FW_RULE_UDP = 'devNotes Deskflow Discovery (UDP v2)'
const WIN_FW_RULE_TCP = 'devNotes Deskflow Control & Data (TCP v2)'

export interface LocalDiscoveryIdentity {
  deviceId: string
  computerName: string
  screenName: string
  ctrlPort: number
  dataPort: number
}

const VIRTUAL_IFACE_PATTERN =
  /^(utun|tun|tap|wg|tailscale|clash|mihomo|sing-?box|docker|br-|veth|vmnet|vboxnet|virbr|awdl|llw|anpi|bridge|lo|gif|stf|ap\d)/i

const VIRTUAL_WIN_PATTERN =
  /(vEthernet|Hyper-V|VMware|VirtualBox|WSL|Tailscale|ZeroTier|Clash|Mihomo|Wintun|TAP-Windows|OpenVPN|Radmin|Hamachi|Npcap|Loopback|Meta)/i

function isVirtualInterface(name: string, address: string): boolean {
  // macOS「互联网共享」Wi-Fi 热点落在 bridge100/bridge101 的 192.168.2.x 网段，放行以支持热点直连发现
  if (process.platform === 'darwin' && /^bridge\d+$/i.test(name) && address.startsWith('192.168.2.')) {
    return false
  }
  if (address.startsWith('169.254.') || address.startsWith('198.18.') || address.startsWith('198.19.')) {
    return true
  }
  if (VIRTUAL_IFACE_PATTERN.test(name)) return true
  if (process.platform === 'win32' && VIRTUAL_WIN_PATTERN.test(name)) return true
  return false
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((n) => Number(n) & 255)
  if (parts.length !== 4) return 0
  return (((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

function intToIpv4(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.')
}

function computeBroadcast(address: string, netmask: string): string {
  const ip = ipv4ToInt(address)
  const mask = ipv4ToInt(netmask || '255.255.255.0')
  const bcast = ((ip & mask) | (~mask >>> 0)) >>> 0
  return intToIpv4(bcast)
}

/** 列出本机全部非回环 IPv4 网卡及其子网广播地址与虚拟网卡标记 */
export function listNetworkInterfaces(): DeskflowNetInterfaceInfo[] {
  const nets = os.networkInterfaces()
  const result: DeskflowNetInterfaceInfo[] = []
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue
      const netmask = info.netmask || '255.255.255.0'
      result.push({
        name,
        address: info.address,
        netmask,
        broadcast: computeBroadcast(info.address, netmask),
        isVirtual: isVirtualInterface(name, info.address),
      })
    }
  }
  return result
}

/** 优先返回物理/局域网网卡；若全部被判成虚拟网卡则兜底返回非 link-local IPv4 */
export function getEligibleInterfaces(): DeskflowNetInterfaceInfo[] {
  const all = listNetworkInterfaces()
  const physical = all.filter((i) => !i.isVirtual)
  if (physical.length > 0) return physical
  return all.filter((i) => !i.address.startsWith('169.254.'))
}

export function getLocalIpv4List(): string[] {
  return Array.from(new Set(getEligibleInterfaces().map((i) => i.address)))
}

/**
 * 针对指定对端 IP 筛选最匹配的本机 IP 列表：
 * 若本机存在与 peerIp 同子网的网卡（例如 Mac 热点 192.168.2.1 对应 192.168.2.10），
 * 仅返回该同子网本机 IP，避免把不可达的隔离网段 IP（如公司有线网段）发给对端导致误选。
 */
export function getLocalIpsForPeer(peerIp: string): string[] {
  const cleaned = peerIp.trim()
  const eligible = getEligibleInterfaces()
  if (cleaned) {
    const peerInt = ipv4ToInt(cleaned)
    const sameSubnet = eligible
      .filter((iface) => {
        const mask = ipv4ToInt(iface.netmask || '255.255.255.0')
        return mask !== 0 && (ipv4ToInt(iface.address) & mask) === (peerInt & mask)
      })
      .map((iface) => iface.address)
    if (sameSubnet.length > 0) {
      return Array.from(new Set(sameSubnet))
    }
  }
  return Array.from(new Set(eligible.map((i) => i.address)))
}

/* ---------------- TCP 可达性探测 ---------------- */

export function testTcpConnect(ip: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: ip, port })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

/**
 * 并发探测候选 IP 列表，返回第一个 TCP 连通的地址；
 * 全部不可达时返回列表首项（让上层拿到具体连接报错）。
 */
export async function probeReachableIp(ips: string[], port: number, timeoutMs = 1500): Promise<string> {
  const unique = Array.from(new Set(ips.map((s) => s.trim()).filter(Boolean)))
  if (unique.length === 0) return ''
  if (unique.length === 1) return unique[0]

  return new Promise((resolve) => {
    let pending = unique.length
    let done = false
    for (const ip of unique) {
      void testTcpConnect(ip, port, timeoutMs).then((ok) => {
        if (done) return
        if (ok) {
          done = true
          resolve(ip)
          return
        }
        pending -= 1
        if (pending === 0 && !done) {
          done = true
          resolve(unique[0])
        }
      })
    }
  })
}

/* ---------------- 轻量级零依赖 mDNS 编解码 ---------------- */

function encodeDnsName(name: string): Buffer {
  const labels = name.replace(/\.$/, '').split('.').filter(Boolean)
  const chunks: Buffer[] = []
  for (const label of labels) {
    const b = Buffer.from(label, 'utf8')
    if (b.length > 63) continue
    chunks.push(Buffer.from([b.length]), b)
  }
  chunks.push(Buffer.from([0]))
  return Buffer.concat(chunks)
}

function decodeDnsName(buf: Buffer, offset: number): { name: string; nextOffset: number } | null {
  const labels: string[] = []
  let pos = offset
  let jumped = false
  let nextOffset = offset
  let guard = 0

  while (pos < buf.length && guard < 64) {
    guard += 1
    const len = buf[pos]
    if (len === 0) {
      if (!jumped) nextOffset = pos + 1
      return { name: labels.join('.'), nextOffset }
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) return null
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1]
      if (!jumped) nextOffset = pos + 2
      jumped = true
      pos = ptr
      continue
    }
    pos += 1
    if (pos + len > buf.length) return null
    labels.push(buf.subarray(pos, pos + len).toString('utf8'))
    pos += len
  }
  return null
}

function buildMdnsPtrQuery(): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(0, 0) // ID = 0
  header.writeUInt16BE(0, 2) // Standard query
  header.writeUInt16BE(1, 4) // QDCOUNT = 1
  const qname = encodeDnsName(MDNS_SERVICE)
  const qtail = Buffer.alloc(4)
  qtail.writeUInt16BE(12, 0) // QTYPE = PTR
  qtail.writeUInt16BE(1, 2) // QCLASS = IN
  return Buffer.concat([header, qname, qtail])
}

function buildRr(name: string, type: number, ttl: number, rdata: Buffer): Buffer {
  const nameBuf = encodeDnsName(name)
  const meta = Buffer.alloc(10)
  meta.writeUInt16BE(type, 0)
  meta.writeUInt16BE(1, 2) // CLASS IN
  meta.writeUInt32BE(ttl, 4)
  meta.writeUInt16BE(rdata.length, 8)
  return Buffer.concat([nameBuf, meta, rdata])
}

function buildMdnsAnnouncement(identity: LocalDiscoveryIdentity, ips: string[]): Buffer {
  const instanceLabel = sanitizeScreenName(identity.deviceId, 'devnotes')
  const instanceName = `${instanceLabel}.${MDNS_SERVICE}`
  const hostName = `${instanceLabel}.local`

  // PTR: _devnotes-share._tcp.local -> <instance>._devnotes-share._tcp.local
  const ptrRdata = encodeDnsName(instanceName)
  const ptrRr = buildRr(MDNS_SERVICE, 12, 120, ptrRdata)

  // SRV: priority=0, weight=0, port=ctrlPort, target=hostName
  const srvHead = Buffer.alloc(6)
  srvHead.writeUInt16BE(0, 0)
  srvHead.writeUInt16BE(0, 2)
  srvHead.writeUInt16BE(identity.ctrlPort, 4)
  const srvRr = buildRr(instanceName, 33, 120, Buffer.concat([srvHead, encodeDnsName(hostName)]))

  // TXT: 键值对元数据
  const txtPairs = [
    `id=${identity.deviceId}`,
    `name=${identity.computerName}`,
    `screen=${identity.screenName}`,
    `ctrl=${identity.ctrlPort}`,
    `data=${identity.dataPort}`,
    `plat=${process.platform}`,
    `ips=${ips.slice(0, 6).join(',')}`,
  ]
  const txtChunks: Buffer[] = []
  for (const pair of txtPairs) {
    const b = Buffer.from(pair, 'utf8')
    if (b.length > 255) continue
    txtChunks.push(Buffer.from([b.length]), b)
  }
  const txtRr = buildRr(instanceName, 16, 120, Buffer.concat(txtChunks))

  const header = Buffer.alloc(12)
  header.writeUInt16BE(0, 0)
  header.writeUInt16BE(0x8400, 2) // Response + Authoritative
  header.writeUInt16BE(0, 4) // QDCOUNT
  header.writeUInt16BE(3, 6) // ANCOUNT = PTR + SRV + TXT
  return Buffer.concat([header, ptrRr, srvRr, txtRr])
}

interface ParsedMdnsInfo {
  isQueryForUs: boolean
  txt: Record<string, string>
}

function parseMdnsPacket(buf: Buffer): ParsedMdnsInfo {
  const result: ParsedMdnsInfo = { isQueryForUs: false, txt: {} }
  if (buf.length < 12) return result

  const flags = buf.readUInt16BE(2)
  const isResponse = (flags & 0x8000) !== 0
  const qdCount = buf.readUInt16BE(4)
  const anCount = buf.readUInt16BE(6)
  const nsCount = buf.readUInt16BE(8)
  const arCount = buf.readUInt16BE(10)

  let offset = 12
  for (let i = 0; i < qdCount && offset < buf.length; i += 1) {
    const decoded = decodeDnsName(buf, offset)
    if (!decoded) return result
    offset = decoded.nextOffset + 4
    if (!isResponse && decoded.name.toLowerCase() === MDNS_SERVICE) {
      result.isQueryForUs = true
    }
  }

  const totalRrs = anCount + nsCount + arCount
  for (let i = 0; i < totalRrs && offset + 10 <= buf.length; i += 1) {
    const decoded = decodeDnsName(buf, offset)
    if (!decoded) break
    offset = decoded.nextOffset
    if (offset + 10 > buf.length) break
    const type = buf.readUInt16BE(offset)
    const rdLength = buf.readUInt16BE(offset + 8)
    offset += 10
    if (offset + rdLength > buf.length) break

    // 只解析属于我们服务后缀的 TXT 记录（type === 16）
    if (type === 16 && decoded.name.toLowerCase().endsWith(MDNS_SERVICE)) {
      let p = offset
      const end = offset + rdLength
      while (p < end) {
        const len = buf[p]
        p += 1
        if (p + len > end) break
        const str = buf.subarray(p, p + len).toString('utf8')
        const eq = str.indexOf('=')
        if (eq > 0) {
          result.txt[str.slice(0, eq)] = str.slice(eq + 1)
        }
        p += len
      }
    }
    offset += rdLength
  }

  return result
}

/* ---------------- Windows 防火墙检测与放行 ---------------- */

let firewallStatus: DeskflowDiagnostics['firewallStatus'] =
  process.platform === 'win32' ? 'unknown' : 'not-applicable'
let firewallMessage =
  process.platform === 'win32' ? '尚未检测 Windows 防火墙入站规则' : '当前平台无需额外配置 Windows 防火墙'

export function inspectWindowsFirewall(): {
  status: DeskflowDiagnostics['firewallStatus']
  message: string
} {
  if (process.platform !== 'win32') {
    firewallStatus = 'not-applicable'
    firewallMessage = '当前平台无需额外配置 Windows 防火墙'
    return { status: firewallStatus, message: firewallMessage }
  }
  try {
    const udpRes = spawnSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${WIN_FW_RULE_UDP}`], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    })
    const tcpRes = spawnSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${WIN_FW_RULE_TCP}`], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    })
    if (udpRes.status === 0 && tcpRes.status === 0) {
      firewallStatus = 'ok'
      firewallMessage = '已添加 devNotes 键鼠共享入站规则（UDP + TCP）'
    } else {
      firewallStatus = 'missing'
      firewallMessage = '未检测到 devNotes 防火墙入站规则，Windows 防火墙可能拦截局域网发现与连接'
    }
  } catch {
    firewallStatus = 'unknown'
    firewallMessage = '无法检测 Windows 防火墙状态'
  }
  return { status: firewallStatus, message: firewallMessage }
}

/** Windows 首次或用户手动触发：通过 UAC 提权一次性添加 UDP + TCP 入站规则（覆盖 Private/Domain/Public 全配置文件） */
export async function setupWindowsFirewallRules(): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') return { ok: true }
  const script = [
    `Remove-NetFirewallRule -DisplayName 'devNotes Deskflow Discovery (UDP)' -ErrorAction SilentlyContinue`,
    `Remove-NetFirewallRule -DisplayName 'devNotes Deskflow Control & Data (TCP)' -ErrorAction SilentlyContinue`,
    `Remove-NetFirewallRule -DisplayName '${WIN_FW_RULE_UDP}' -ErrorAction SilentlyContinue`,
    `Remove-NetFirewallRule -DisplayName '${WIN_FW_RULE_TCP}' -ErrorAction SilentlyContinue`,
    `New-NetFirewallRule -DisplayName '${WIN_FW_RULE_UDP}' -Direction Inbound -Protocol UDP -LocalPort 24801,5353 -Action Allow -Profile Any | Out-Null`,
    `New-NetFirewallRule -DisplayName '${WIN_FW_RULE_TCP}' -Direction Inbound -Protocol TCP -LocalPort 24800,24801,24803-24814 -Action Allow -Profile Any | Out-Null`,
  ].join('\r\n')

  const res = await runWinElevatedPowerShell(script)
  inspectWindowsFirewall()
  notifyChange()
  if (res.ok) {
    pushLog('info', '已添加 Windows 防火墙全配置文件入站放行规则（UDP 24801/5353，TCP 24800/24801/24803-24814）')
  } else if (res.error) {
    pushLog('warn', `添加 Windows 防火墙规则失败：${res.error}`)
  }
  return res
}

/* ---------------- 双路发现管理器 ---------------- */

let identityGetter: (() => LocalDiscoveryIdentity) | null = null
let udpSocket: UdpSocket | null = null
let mdnsSocket: UdpSocket | null = null
let broadcastTimer: NodeJS.Timeout | null = null
let udpBound = false
let mdnsBound = false
let lastPacketReceivedAt: number | null = null
let lastPacketFrom = ''

const discoveredMap = new Map<string, DeskflowDiscoveredPeer>()
const changeListeners = new Set<() => void>()

export function subscribeDiscovery(cb: () => void): () => void {
  changeListeners.add(cb)
  return () => changeListeners.delete(cb)
}

function notifyChange(): void {
  for (const cb of changeListeners) cb()
}

export function getDiscoveredPeers(): DeskflowDiscoveredPeer[] {
  return Array.from(discoveredMap.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export function getDiscoveredPeerById(id: string): DeskflowDiscoveredPeer | undefined {
  return discoveredMap.get(id)
}

function upsertPeer(
  incoming: Omit<DeskflowDiscoveredPeer, 'source' | 'lastSeen'>,
  via: 'udp' | 'mdns',
): void {
  const now = Date.now()
  lastPacketReceivedAt = now
  lastPacketFrom = `${incoming.name} (${incoming.ip})`

  const prev = discoveredMap.get(incoming.id)
  const mergedIps = Array.from(
    new Set([incoming.ip, ...incoming.ips, ...(prev?.ips || [])].filter(Boolean)),
  )
  const source: DeskflowDiscoveredPeer['source'] =
    prev && prev.source !== via ? 'both' : prev ? prev.source : via

  const next: DeskflowDiscoveredPeer = {
    ...incoming,
    ips: mergedIps,
    ip: incoming.ip || mergedIps[0] || '',
    source,
    lastSeen: now,
  }
  discoveredMap.set(incoming.id, next)

  const changed =
    !prev ||
    prev.ip !== next.ip ||
    prev.name !== next.name ||
    prev.screenName !== next.screenName ||
    prev.ctrlPort !== next.ctrlPort ||
    prev.source !== next.source ||
    prev.ips.length !== next.ips.length

  if (changed) notifyChange()
}

function buildUdpPayload(kind: 'hello' | 'hello-ack'): Buffer | null {
  if (!identityGetter) return null
  const id = identityGetter()
  const ips = getLocalIpv4List()
  if (ips.length === 0) return null
  return Buffer.from(
    JSON.stringify({
      magic: DISCOVERY_MAGIC,
      kind,
      id: id.deviceId,
      name: id.computerName,
      screenName: id.screenName,
      ips,
      ctrlPort: id.ctrlPort,
      dataPort: id.dataPort,
      platform: process.platform,
    }),
  )
}

function sendUdpBroadcasts(): void {
  if (!udpSocket || !udpBound) return
  const payload = buildUdpPayload('hello')
  if (!payload) return

  const ifaces = getEligibleInterfaces()
  const targets = new Set<string>(['255.255.255.255'])
  for (const iface of ifaces) {
    if (iface.broadcast && iface.broadcast !== '0.0.0.0') {
      targets.add(iface.broadcast)
    }
  }
  for (const target of targets) {
    try {
      udpSocket.send(payload, 0, payload.length, DISCOVERY_UDP_PORT, target)
    } catch {
      /* 单个网卡禁止广播时跳过，不影响其他子网 */
    }
  }

  // 多网卡/代理 TUN 环境下，绑定 0.0.0.0 的 socket 常把广播包路由进默认虚拟网卡；
  // 额外按每张物理网卡的源 IP 发送一次子网广播，确保包从真实局域网口出去。
  for (const iface of ifaces) {
    if (!iface.broadcast || iface.broadcast === '0.0.0.0') continue
    try {
      const sender = dgram.createSocket('udp4')
      sender.once('error', () => {
        try {
          sender.close()
        } catch {
          /* ignore */
        }
      })
      sender.bind(0, iface.address, () => {
        try {
          sender.setBroadcast(true)
          sender.send(payload, 0, payload.length, DISCOVERY_UDP_PORT, iface.broadcast, () => {
            try {
              sender.close()
            } catch {
              /* ignore */
            }
          })
        } catch {
          try {
            sender.close()
          } catch {
            /* ignore */
          }
        }
      })
    } catch {
      /* ignore */
    }
  }
}

function sendMdnsBurst(): void {
  if (!mdnsSocket || !mdnsBound || !identityGetter) return
  const identity = identityGetter()
  const ifaces = getEligibleInterfaces()
  const ips = ifaces.map((i) => i.address)
  if (ips.length === 0) return

  const query = buildMdnsPtrQuery()
  const announce = buildMdnsAnnouncement(identity, ips)
  for (const iface of ifaces) {
    try {
      mdnsSocket.setMulticastInterface(iface.address)
      mdnsSocket.send(query, 0, query.length, MDNS_PORT, MDNS_ADDR)
      mdnsSocket.send(announce, 0, announce.length, MDNS_PORT, MDNS_ADDR)
    } catch {
      /* 单个网卡不支持组播时跳过 */
    }
  }
}

/* ---------------- TCP 主动探测（绕过路由器禁广播 / 禁组播） ---------------- */

/**
 * 向指定 IP 的控制端口发起一次只读 TCP probe，获取对端身份并写入发现列表。
 * 用于：1) 手动输入 IP 直接配对；2) 办公网禁广播时的 /24 子网主动兜底扫描。
 */
export function probePeerByIp(
  ip: string,
  ctrlPort = DISCOVERY_UDP_PORT,
  timeoutMs = 1500,
): Promise<DeskflowDiscoveredPeer | null> {
  const cleanIp = ip.trim()
  if (!cleanIp) return Promise.resolve(null)

  return new Promise((resolve) => {
    const socket = net.createConnection({ host: cleanIp, port: ctrlPort })
    let settled = false
    let buf = ''
    const finish = (peer: DeskflowDiscoveredPeer | null) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(peer)
    }

    socket.setTimeout(timeoutMs)
    socket.once('timeout', () => finish(null))
    socket.once('error', () => finish(null))
    socket.once('connect', () => {
      try {
        socket.write(`${JSON.stringify({ type: 'probe' })}\n`, 'utf8')
      } catch {
        finish(null)
      }
    })
    socket.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8')
      const idx = buf.indexOf('\n')
      if (idx < 0) return
      try {
        const data = JSON.parse(buf.slice(0, idx).trim()) as Record<string, unknown>
        if (data.type !== 'probe-reply' || !data.id) {
          finish(null)
          return
        }
        const localId = identityGetter?.().deviceId
        if (localId && String(data.id) === localId) {
          finish(null)
          return
        }
        const ips: string[] = Array.isArray(data.ips)
          ? data.ips.map((x) => String(x || '').trim()).filter(Boolean)
          : []
        const incoming = {
          id: String(data.id),
          name: sanitizeScreenName(String(data.name || cleanIp)),
          screenName: sanitizeScreenName(String(data.screenName || data.name || cleanIp)),
          ips: Array.from(new Set([cleanIp, ...ips])),
          ip: cleanIp,
          ctrlPort: Number(data.ctrlPort) || ctrlPort,
          dataPort: Number(data.dataPort) || 24800,
          platform: String(data.platform || 'unknown'),
        }
        upsertPeer(incoming, 'udp')
        finish(discoveredMap.get(incoming.id) || null)
      } catch {
        finish(null)
      }
    })
  })
}

let subnetScanRunning = false

/**
 * 兜底 /24 子网 TCP 24801 并发探测：当路由器或 AP 隔离拦掉所有 UDP 广播和 mDNS 时，
 * 用户点一次「扫描」仍可在约 1.5 秒内找到同网段开着 devNotes 的设备。
 */
export async function scanSubnetTcp(ctrlPort = DISCOVERY_UDP_PORT): Promise<void> {
  if (subnetScanRunning) return
  subnetScanRunning = true
  try {
    const localIps = new Set(getLocalIpv4List())
    const targets: string[] = []
    const seenPrefixes = new Set<string>()
    for (const iface of getEligibleInterfaces()) {
      const parts = iface.address.split('.')
      if (parts.length !== 4) continue
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`
      if (seenPrefixes.has(prefix)) continue
      seenPrefixes.add(prefix)
      for (let last = 1; last <= 254; last += 1) {
        const candidate = `${prefix}.${last}`
        if (!localIps.has(candidate)) targets.push(candidate)
      }
    }
    const CONCURRENCY = 64
    let cursor = 0
    const workers = Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
      while (cursor < targets.length) {
        const ip = targets[cursor++]
        await probePeerByIp(ip, ctrlPort, 450)
      }
    })
    await Promise.all(workers)
  } finally {
    subnetScanRunning = false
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
  if (changed) notifyChange()
}

function startUdpSocket(): void {
  if (udpSocket) return
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', (err) => {
      pushLog('warn', `UDP 发现通道异常：${err.message}`)
      udpBound = false
      try {
        sock.close()
      } catch {
        /* ignore */
      }
      if (udpSocket === sock) udpSocket = null
      notifyChange()
    })

    sock.on('message', (msg, rinfo) => {
      if (!identityGetter) return
      const local = identityGetter()
      try {
        const data = JSON.parse(msg.toString('utf8'))
        if (data?.magic !== DISCOVERY_MAGIC || !data.id || data.id === local.deviceId) return
        const ips: string[] = Array.isArray(data.ips)
          ? data.ips.map((x: unknown) => String(x || '').trim()).filter(Boolean)
          : []
        const primaryIp = rinfo.address || ips[0] || ''
        if (!primaryIp) return

        upsertPeer(
          {
            id: String(data.id),
            name: sanitizeScreenName(String(data.name || primaryIp)),
            screenName: sanitizeScreenName(String(data.screenName || data.name || primaryIp)),
            ips: [primaryIp, ...ips],
            ip: primaryIp,
            ctrlPort: Number(data.ctrlPort) || 24801,
            dataPort: Number(data.dataPort) || 24800,
            platform: String(data.platform || 'unknown'),
          },
          'udp',
        )

        // 收到对端广播 hello 后立即单播回应，避免等下一轮定时广播
        if (data.kind === 'hello') {
          const ack = buildUdpPayload('hello-ack')
          if (ack) {
            try {
              sock.send(ack, 0, ack.length, rinfo.port || DISCOVERY_UDP_PORT, rinfo.address)
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* 忽略非本协议数据 */
      }
    })

    sock.bind(DISCOVERY_UDP_PORT, () => {
      udpBound = true
      try {
        sock.setBroadcast(true)
      } catch {
        /* ignore */
      }
      sendUdpBroadcasts()
      notifyChange()
    })
    udpSocket = sock
  } catch (err) {
    pushLog('warn', `启动 UDP 发现失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

function startMdnsSocket(): void {
  if (mdnsSocket) return
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', (err) => {
      pushLog('debug', `mDNS 发现通道不可用（已回退至 UDP 子网广播）：${err.message}`)
      mdnsBound = false
      try {
        sock.close()
      } catch {
        /* ignore */
      }
      if (mdnsSocket === sock) mdnsSocket = null
      notifyChange()
    })

    sock.on('message', (msg, rinfo) => {
      if (!identityGetter) return
      const local = identityGetter()
      try {
        const parsed = parseMdnsPacket(msg)
        if (parsed.isQueryForUs) {
          const ips = getLocalIpv4List()
          if (ips.length > 0) {
            const announce = buildMdnsAnnouncement(local, ips)
            try {
              sock.send(announce, 0, announce.length, MDNS_PORT, MDNS_ADDR)
            } catch {
              /* ignore */
            }
          }
        }
        const remoteId = parsed.txt.id
        if (!remoteId || remoteId === local.deviceId) return
        const ips = (parsed.txt.ips || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        const primaryIp = rinfo.address || ips[0] || ''
        if (!primaryIp) return

        upsertPeer(
          {
            id: remoteId,
            name: sanitizeScreenName(parsed.txt.name || primaryIp),
            screenName: sanitizeScreenName(parsed.txt.screen || parsed.txt.name || primaryIp),
            ips: [primaryIp, ...ips],
            ip: primaryIp,
            ctrlPort: Number(parsed.txt.ctrl) || 24801,
            dataPort: Number(parsed.txt.data) || 24800,
            platform: parsed.txt.plat || 'unknown',
          },
          'mdns',
        )
      } catch {
        /* 忽略格式不符的 mDNS 包 */
      }
    })

    sock.bind(MDNS_PORT, () => {
      mdnsBound = true
      try {
        sock.setMulticastTTL(255)
        sock.setMulticastLoopback(false)
      } catch {
        /* ignore */
      }
      let joinedAny = false
      for (const iface of getEligibleInterfaces()) {
        try {
          sock.addMembership(MDNS_ADDR, iface.address)
          joinedAny = true
        } catch {
          /* 部分网卡不支持组播 */
        }
      }
      if (!joinedAny) {
        try {
          sock.addMembership(MDNS_ADDR)
        } catch {
          /* ignore */
        }
      }
      sendMdnsBurst()
      notifyChange()
    })
    mdnsSocket = sock
  } catch {
    mdnsBound = false
  }
}

export function startDiscovery(getIdentity: () => LocalDiscoveryIdentity): void {
  identityGetter = getIdentity
  inspectWindowsFirewall()
  startUdpSocket()
  startMdnsSocket()
  if (!broadcastTimer) {
    broadcastTimer = setInterval(() => {
      sendUdpBroadcasts()
      sendMdnsBurst()
      pruneStalePeers()
    }, BROADCAST_INTERVAL_MS)
  }
}

export function triggerDiscoveryScan(): void {
  if (!udpSocket && identityGetter) startUdpSocket()
  if (!mdnsSocket && identityGetter) startMdnsSocket()
  inspectWindowsFirewall()
  sendUdpBroadcasts()
  sendMdnsBurst()
  pruneStalePeers()
  notifyChange()
}

export function stopDiscovery(): void {
  if (broadcastTimer) {
    clearInterval(broadcastTimer)
    broadcastTimer = null
  }
  if (udpSocket) {
    try {
      udpSocket.close()
    } catch {
      /* ignore */
    }
    udpSocket = null
    udpBound = false
  }
  if (mdnsSocket) {
    try {
      mdnsSocket.close()
    } catch {
      /* ignore */
    }
    mdnsSocket = null
    mdnsBound = false
  }
}

export function getDiagnostics(
  ctrlPortListening: boolean,
  ctrlPort: number,
  dataPort: number,
): DeskflowDiagnostics {
  const interfaces = listNetworkInterfaces()
  const localIps = Array.from(
    new Set(
      (interfaces.some((i) => !i.isVirtual) ? interfaces.filter((i) => !i.isVirtual) : interfaces)
        .filter((i) => !i.address.startsWith('169.254.'))
        .map((i) => i.address),
    ),
  )
  return {
    localIps,
    interfaces,
    udpBound,
    mdnsBound,
    ctrlPortListening,
    ctrlPort,
    dataPort,
    firewallStatus,
    firewallMessage,
    lastPacketReceivedAt,
    lastPacketFrom,
  }
}
