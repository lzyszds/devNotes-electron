import { expect, mock, test } from 'bun:test'
import { DEFAULT_DNS } from '../electron/proxy/store'

mock.module('electron', () => ({ app: {} }))
const { buildDnsConfig, SB_DIRECT, SB_DNS_FOREIGN } = await import('../electron/proxy/configBuilder')

test('NetBird DNS 默认直连，内部域名优先于 FakeIP，境外 DNS 保留代理组', () => {
  const domains = ['internal.test']
  const servers = ['192.0.2.1', '2001:db8::1']
  const dns = buildDnsConfig(DEFAULT_DNS, true, 'proxy-group', [], false, domains, servers)
  expect(dns.servers).toEqual(expect.arrayContaining([
    { tag: 'netbird-dns-0', type: 'udp', server: servers[0] },
    { tag: 'netbird-dns-1', type: 'udp', server: servers[1] },
    expect.objectContaining({ tag: SB_DNS_FOREIGN, detour: 'proxy-group' }),
  ]))
  expect((dns.rules as unknown[])[0]).toEqual({ domain_suffix: domains, server: 'netbird-dns-0' })
})

test('没有主代理组时境外 DNS 不显式指定 direct 出站', () => {
  const dns = buildDnsConfig(DEFAULT_DNS, false, SB_DIRECT, [])
  expect(dns.servers).toContainEqual(expect.objectContaining({ tag: SB_DNS_FOREIGN }))
  expect(dns.servers).not.toContainEqual(expect.objectContaining({ detour: SB_DIRECT }))
})
