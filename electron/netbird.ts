import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import type { NetBirdConfig } from './proxy/types'

const execFileAsync = promisify(execFile)

export interface NetBirdIntegration {
  cidrs: string[]
  domains: string[]
  dnsServers: string[]
  proxyBypassDomains: string[]
}

const EMPTY_INTEGRATION: NetBirdIntegration = {
  cidrs: [],
  domains: [],
  dnsServers: [],
  proxyBypassDomains: [],
}

let currentIntegration: NetBirdIntegration = EMPTY_INTEGRATION

const NETBIRD_COMMANDS = [
  'netbird',
  path.join(os.homedir(), '.local/bin/netbird'),
  '/opt/homebrew/bin/netbird',
  '/usr/local/bin/netbird',
  '/usr/bin/netbird',
  '/Applications/NetBird.app/Contents/MacOS/netbird',
]

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function normalizeDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const domain = value.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '')
  if (!domain || domain.length > 253 || domain.includes('/') || domain.includes(':') || isIP(domain) !== 0 || ipv4ToInt(domain) !== null) return null
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)) return null
  return domain
}

function ipv4ToInt(value: string): number | null {
  const parts = value.split('.')
  if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part))) return null
  const numbers = parts.map(Number)
  if (numbers.some((part) => part < 0 || part > 255)) return null
  return (((numbers[0] << 24) >>> 0) | (numbers[1] << 16) | (numbers[2] << 8) | numbers[3]) >>> 0
}

function intToIpv4(value: number): string {
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.')
}

function normalizeCidr(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const match = text.match(/^([^/]+)\/(\d{1,3})$/)
  if (!match) return null
  const address = match[1]
  const prefix = Number(match[2])
  const ipv4 = ipv4ToInt(address)
  if (ipv4 !== null) {
    if (prefix > 32) return null
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
    return `${intToIpv4(ipv4 & mask)}/${prefix}`
  }
  if (!address.includes(':') || prefix > 128 || !/^[0-9a-f:]+$/i.test(address)) return null
  return `${address.toLowerCase()}/${prefix}`
}

function ipInCidr(ip: string, cidr: string): boolean {
  const address = ipv4ToInt(ip)
  const match = cidr.match(/^([\d.]+)\/(\d+)$/)
  if (address === null || !match) return false
  const network = ipv4ToInt(match[1])
  const prefix = Number(match[2])
  if (network === null || prefix > 32) return false
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return (address & mask) === (network & mask)
}

function isIpv4(value: string): boolean {
  return ipv4ToInt(value) !== null
}

async function runNetBirdStatus(): Promise<Record<string, unknown> | null> {
  for (const command of NETBIRD_COMMANDS) {
    try {
      const result = await execFileAsync(command, ['status', '--json'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
      })
      const parsed: unknown = JSON.parse(result.stdout)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch {
      // Try the next known installation path. NetBird is optional.
    }
  }
  return null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function collectNetworkValues(status: Record<string, unknown>): string[] {
  const values = [...stringArray(status.networks)]
  if (typeof status.netbirdIp === 'string') values.push(status.netbirdIp)
  const peers = status.peers
  if (!peers || typeof peers !== 'object') return values
  const details = (peers as Record<string, unknown>).details
  if (!Array.isArray(details)) return values
  for (const peer of details) {
    if (!peer || typeof peer !== 'object') continue
    const item = peer as Record<string, unknown>
    values.push(...stringArray(item.networks))
    if (typeof item.netbirdIp === 'string') values.push(item.netbirdIp)
  }
  return values
}

interface ResolverBlock {
  domains: string[]
  nameservers: string[]
  supplemental: boolean
}

function parseMacResolvers(output: string): ResolverBlock[] {
  return output.split(/\n\s*\n/).map((block) => ({
    domains: [...block.matchAll(/^\s*(?:domain|search domain)\[?\d*\]?\s*:\s*(\S+)/gim)].map((match) => match[1].toLowerCase()),
    nameservers: [...block.matchAll(/^\s*nameserver\[\d+\]\s*:\s*(\S+)/gim)].map((match) => match[1]),
    supplemental: /\bSupplemental\b/i.test(block),
  }))
}

async function discoverMacDns(domains: string[], cidrs: string[]): Promise<string[]> {
  if (process.platform !== 'darwin') return []
  try {
    const result = await execFileAsync('/usr/sbin/scutil', ['--dns'], { encoding: 'utf8', timeout: 3000 })
    const wanted = new Set(domains)
    const servers: string[] = []
    for (const resolver of parseMacResolvers(result.stdout)) {
      const domainMatch = resolver.domains.some((domain) => wanted.has(domain))
      for (const server of resolver.nameservers) {
        if ((domainMatch && resolver.supplemental) || cidrs.some((cidr) => ipInCidr(server, cidr))) {
          servers.push(server)
        }
      }
    }
    return unique(servers.filter(isIpv4))
  } catch {
    return []
  }
}

export function getNetBirdIntegration(config?: Partial<NetBirdConfig>): NetBirdIntegration {
  if (config?.enabled === false) return EMPTY_INTEGRATION
  const manualCidrs = Array.isArray(config?.cidrs) ? config.cidrs.map(normalizeCidr).filter((item): item is string => Boolean(item)) : []
  const manualDomains = Array.isArray(config?.domains) ? config.domains.map(normalizeDomain).filter((item): item is string => Boolean(item)) : []
  const manualDns = Array.isArray(config?.dnsServers) ? config.dnsServers.filter((server) => isIP(server) !== 0) : []
  const cidrs = unique([...currentIntegration.cidrs, ...manualCidrs])
  const domains = unique([...currentIntegration.domains, ...manualDomains])
  const dnsServers = unique([...currentIntegration.dnsServers, ...manualDns])
  return {
    cidrs,
    domains,
    dnsServers,
    proxyBypassDomains: unique(domains.flatMap((domain) => [domain, `*.${domain}`])),
  }
}

export async function refreshNetBirdIntegration(): Promise<NetBirdIntegration> {
  const status = await runNetBirdStatus()
  if (!status) {
    currentIntegration = EMPTY_INTEGRATION
    return currentIntegration
  }

  const cidrs = unique(collectNetworkValues(status).map(normalizeCidr).filter((item): item is string => Boolean(item)))
  const domains = unique(
    collectNetworkValues(status)
      .map(normalizeDomain)
      .filter((item): item is string => Boolean(item)),
  )

  const ownFqdn = normalizeDomain(status.fqdn)
  if (ownFqdn) {
    const suffix = ownFqdn.split('.').slice(1).join('.')
    const normalizedSuffix = normalizeDomain(suffix)
    if (normalizedSuffix) domains.push(normalizedSuffix)
  }

  const normalizedDomains = unique(domains)
  const dnsServers = await discoverMacDns(normalizedDomains, cidrs)
  const proxyBypassDomains = unique(normalizedDomains.flatMap((domain) => [domain, `*.${domain}`]))
  currentIntegration = { cidrs, domains: normalizedDomains, dnsServers, proxyBypassDomains }
  return currentIntegration
}
