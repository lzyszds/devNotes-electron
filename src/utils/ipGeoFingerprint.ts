/** 代理 / VPN / 机房指纹：看 ASN 与组织名关键词（本地启发式，不联网） */

const PROXY_HINT_RE =
  /\b(hosting|cloud|cdn|vpn|vps|proxy|datacenter|data.?center|tor|colocation|colo|digitalocean|linode|vultr|ovh|hetzner|amazon|aws|azure|google.?cloud|oracle.?cloud|alibaba|tencent|bandwagon|contabo)\b/i

export function detectProxyFingerprint(asn: string, organization: string): {
  likelyProxy: boolean
  reason: string
} {
  const hay = `${asn} ${organization}`.trim()
  if (!hay) return { likelyProxy: false, reason: '缺少 ASN / 组织信息' }
  if (PROXY_HINT_RE.test(hay)) {
    return {
      likelyProxy: true,
      reason: '组织名或 ASN 命中 HOSTING / CLOUD / VPN / TOR 等关键词，疑似数据中心或代理出口',
    }
  }
  return {
    likelyProxy: false,
    reason: '未命中常见托管/代理关键词（仅供参考，不能证明无代理）',
  }
}
