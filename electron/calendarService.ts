import dgram from 'dgram'
import dns from 'dns'
import http from 'http'
import https from 'https'
import { TextDecoder } from 'util'
import { listLocalInterfaces } from './netInfo'
import { fetchViaNet } from './netFetch'

/*
 * 日历模块后端服务：
 * 1. 基于 DNS 泄漏（DNS Leak）探测国内真实 IP 与城市定位（绕过 VPN 代理出口）
 * 2. 城市经纬度地理编码检索与详细天气（实时、逐小时、15日预报、空气质量 AQI）拉取
 */

export interface GeoLocationResult {
  ok: boolean
  city: string
  province?: string
  district?: string
  country?: string
  lat: number
  lon: number
  ip?: string
  dnsServer?: string
  isp?: string
  /** 定位来源说明，如 "DNS 泄漏探测 (223.5.5.5 ECS)" */
  via: string
}

export interface HourlyWeatherItem {
  time: string
  hourLabel: string
  temp: number
  weatherCode: number
  weatherText: string
  isNight?: boolean
}

export interface DailyWeatherItem {
  date: string // YYYY-MM-DD
  weatherCode: number
  weatherText: string
  tempMax: number
  tempMin: number
  precipProb: number
  sunrise?: string
  sunset?: string
  uvIndexMax?: number
}

export interface DetailedWeatherResult {
  ok: boolean
  city: string
  updatedAt: string
  current: {
    temp: number
    feelsLike: number
    weatherCode: number
    weatherText: string
    precipProb: number
    windDirection: string
    windSpeed: number
    humidity: number
    aqi: number
    aqiLevel: string
    pm25?: number
    uvIndex: number
    pressure: number
    visibilityKm: number
  }
  hourly: HourlyWeatherItem[]
  daily: Record<string, DailyWeatherItem>
  error?: string
}

/** 中国主要城市预设坐标表（用于匹配定位城市名称及手动快速切换） */
export interface CityCoord {
  name: string
  province: string
  lat: number
  lon: number
  pinyin?: string
}

export const CHINA_MAJOR_CITIES: CityCoord[] = [
  { name: '上海市', province: '上海', lat: 31.2304, lon: 121.4737, pinyin: 'shanghai' },
  { name: '北京市', province: '北京', lat: 39.9042, lon: 116.4074, pinyin: 'beijing' },
  { name: '广州市', province: '广东', lat: 23.1291, lon: 113.2644, pinyin: 'guangzhou' },
  { name: '深圳市', province: '广东', lat: 22.5431, lon: 114.0579, pinyin: 'shenzhen' },
  { name: '杭州市', province: '浙江', lat: 30.2741, lon: 120.1551, pinyin: 'hangzhou' },
  { name: '成都市', province: '四川', lat: 30.5728, lon: 104.0668, pinyin: 'chengdu' },
  { name: '武汉市', province: '湖北', lat: 30.5928, lon: 114.3055, pinyin: 'wuhan' },
  { name: '南京市', province: '江苏', lat: 32.0603, lon: 118.7969, pinyin: 'nanjing' },
  { name: '苏州市', province: '江苏', lat: 31.2989, lon: 120.5853, pinyin: 'suzhou' },
  { name: '重庆市', province: '重庆', lat: 29.563, lon: 106.5516, pinyin: 'chongqing' },
  { name: '西安市', province: '陕西', lat: 34.3416, lon: 108.9398, pinyin: 'xian' },
  { name: '长沙市', province: '湖南', lat: 28.2282, lon: 112.9388, pinyin: 'changsha' },
  { name: '天津市', province: '天津', lat: 39.3434, lon: 117.3616, pinyin: 'tianjin' },
  { name: '郑州市', province: '河南', lat: 34.7466, lon: 113.6253, pinyin: 'zhengzhou' },
  { name: '青岛市', province: '山东', lat: 36.0671, lon: 120.3826, pinyin: 'qingdao' },
  { name: '济南市', province: '山东', lat: 36.6512, lon: 117.1201, pinyin: 'jinan' },
  { name: '厦门市', province: '福建', lat: 24.4798, lon: 118.0894, pinyin: 'xiamen' },
  { name: '福州市', province: '福建', lat: 26.0745, lon: 119.2965, pinyin: 'fuzhou' },
  { name: '宁波市', province: '浙江', lat: 29.8683, lon: 121.544, pinyin: 'ningbo' },
  { name: '温州市', province: '浙江', lat: 27.9938, lon: 120.6994, pinyin: 'wenzhou' },
  { name: '无锡市', province: '江苏', lat: 31.4912, lon: 120.3119, pinyin: 'wuxi' },
  { name: '常州市', province: '江苏', lat: 31.8112, lon: 119.9741, pinyin: 'changzhou' },
  { name: '合肥市', province: '安徽', lat: 31.8206, lon: 117.2272, pinyin: 'hefei' },
  { name: '南昌市', province: '江西', lat: 28.682, lon: 115.8579, pinyin: 'nanchang' },
  { name: '昆明市', province: '云南', lat: 24.8801, lon: 102.8329, pinyin: 'kunming' },
  { name: '贵阳市', province: '贵州', lat: 26.647, lon: 106.6302, pinyin: '贵阳' },
  { name: '南宁市', province: '广西', lat: 22.817, lon: 108.3665, pinyin: 'nanning' },
  { name: '海口市', province: '海南', lat: 20.044, lon: 110.1999, pinyin: 'haikou' },
  { name: '三亚市', province: '海南', lat: 18.2528, lon: 109.512, pinyin: 'sanya' },
  { name: '石家庄市', province: '河北', lat: 38.0428, lon: 114.5149, pinyin: 'shijiazhuang' },
  { name: '太原市', province: '山西', lat: 37.8706, lon: 112.5489, pinyin: 'taiyuan' },
  { name: '沈阳市', province: '辽宁', lat: 41.8057, lon: 123.4315, pinyin: 'shenyang' },
  { name: '大连市', province: '辽宁', lat: 38.914, lon: 121.6147, pinyin: 'dalian' },
  { name: '长春市', province: '吉林', lat: 43.8171, lon: 125.3235, pinyin: 'changchun' },
  { name: '哈尔滨市', province: '黑龙江', lat: 45.8038, lon: 126.535, pinyin: 'haerbin' },
  { name: '兰州市', province: '甘肃', lat: 36.0611, lon: 103.8343, pinyin: 'lanzhou' },
  { name: '乌鲁木齐市', province: '新疆', lat: 43.8256, lon: 87.6168, pinyin: 'wulumuqi' },
  { name: '呼和浩特市', province: '内蒙古', lat: 40.8426, lon: 111.7492, pinyin: 'huhehaote' },
  { name: '银川市', province: '宁夏', lat: 38.4872, lon: 106.2309, pinyin: 'yinchuan' },
  { name: '西宁市', province: '青海', lat: 36.6171, lon: 101.7782, pinyin: 'xining' },
  { name: '拉萨市', province: '西藏', lat: 29.6525, lon: 91.1721, pinyin: 'lasa' },
  { name: '东莞市', province: '广东', lat: 23.0207, lon: 113.7518, pinyin: 'dongguan' },
  { name: '佛山市', province: '广东', lat: 23.0215, lon: 113.1214, pinyin: 'foshan' },
  { name: '珠海市', province: '广东', lat: 22.271, lon: 113.5767, pinyin: 'zhuhai' },
  { name: '香港', province: '香港', lat: 22.3193, lon: 114.1694, pinyin: 'hongkong' },
  { name: '澳门', province: '澳门', lat: 22.1987, lon: 113.5439, pinyin: 'macau' },
  { name: '台北市', province: '台湾', lat: 25.033, lon: 121.5654, pinyin: 'taipei' },
]

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/

function isPrivateIpv4(ip: string): boolean {
  if (!IPV4_RE.test(ip)) return true
  const parts = ip.split('.').map(Number)
  if (parts[0] === 10) return true
  if (parts[0] === 127) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true // Clash/Surge Fake-IP 网段 198.18.0.0/15
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true // CGNAT / Tailscale
  return false
}

/** 获取本机物理网卡（Wi-Fi / 以太网，排除 utun 等 VPN 虚拟网卡）的 IPv4 地址 */
function getPhysicalLocalAddress(): string | undefined {
  const list = listLocalInterfaces()
  const physical = list.find((item) => item.kind === 'wifi' || item.kind === 'ethernet')
  return physical?.address
}

/**
 * 构造原始 DNS A 记录查询报文并直接通过 UDP Socket（绑定物理网卡）发往指定国内递归 DNS。
 * 查询 `whoami.akamai.net` 时，国内递归 DNS（223.5.5.5 / 119.29.29.29 / 114.114.114.114）
 * 会通过 EDNS Client Subnet 将客户端真实国内出口 IP（或同城运营商 DNS 节点 IP）返回在 A 记录里。
 */
function queryDnsLeakViaUdp(
  dnsServer: string,
  domain: string,
  localAddress?: string,
  timeoutMs = 2800
): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4')
    let settled = false
    const finish = (ip: string | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      resolve(ip)
    }

    const timer = setTimeout(() => finish(null), timeoutMs)

    // 构造标准 DNS 查询包：Header(12B) + QNAME + QTYPE(A=1) + QCLASS(IN=1)
    const txId = Math.floor(Math.random() * 0xffff)
    const header = Buffer.alloc(12)
    header.writeUInt16BE(txId, 0)
    header.writeUInt16BE(0x0100, 2) // 标准递归查询 RD=1
    header.writeUInt16BE(1, 4) // QDCOUNT=1
    header.writeUInt16BE(0, 6)
    header.writeUInt16BE(0, 8)
    header.writeUInt16BE(0, 10)

    const labels = domain.split('.').map((part) => {
      const buf = Buffer.from(part, 'ascii')
      return Buffer.concat([Buffer.from([buf.length]), buf])
    })
    const qname = Buffer.concat([...labels, Buffer.from([0])])
    const qtail = Buffer.alloc(4)
    qtail.writeUInt16BE(1, 0) // Type A
    qtail.writeUInt16BE(1, 2) // Class IN
    const packet = Buffer.concat([header, qname, qtail])

    socket.on('error', () => finish(null))
    socket.on('message', (msg) => {
      if (msg.length < 16 || msg.readUInt16BE(0) !== txId) return
      const anCount = msg.readUInt16BE(6)
      if (anCount < 1) {
        finish(null)
        return
      }
      // 跳过 Question 区，从 Answer 区寻找 Type A (0x0001) 且 RDLENGTH=4 的 IPv4
      let offset = 12
      while (offset < msg.length && msg[offset] !== 0) {
        if ((msg[offset] & 0xc0) === 0xc0) {
          offset += 2
          break
        }
        offset += msg[offset] + 1
      }
      if (offset < msg.length && msg[offset] === 0) offset += 1
      offset += 4 // skip QTYPE + QCLASS

      for (let i = 0; i < anCount && offset + 10 <= msg.length; i++) {
        if ((msg[offset] & 0xc0) === 0xc0) {
          offset += 2
        } else {
          while (offset < msg.length && msg[offset] !== 0) {
            offset += msg[offset] + 1
          }
          offset += 1
        }
        if (offset + 10 > msg.length) break
        const rtype = msg.readUInt16BE(offset)
        const rdlength = msg.readUInt16BE(offset + 8)
        offset += 10
        if (rtype === 1 && rdlength === 4 && offset + 4 <= msg.length) {
          const ip = `${msg[offset]}.${msg[offset + 1]}.${msg[offset + 2]}.${msg[offset + 3]}`
          if (!isPrivateIpv4(ip)) {
            finish(ip)
            return
          }
        }
        offset += rdlength
      }
      finish(null)
    })

    const sendQuery = () => {
      socket.send(packet, 53, dnsServer, (err) => {
        if (err) finish(null)
      })
    }

    if (localAddress) {
      try {
        socket.bind({ address: localAddress, port: 0 }, sendQuery)
      } catch {
        sendQuery()
      }
    } else {
      sendQuery()
    }
  })
}

/**
 * 使用独立 dns.Resolver 指向国内公共 DNS 查询 whoami.akamai.net 与 Google TXT，作为 UDP 探测的补充
 */
async function queryDnsLeakViaResolver(): Promise<{ ip: string; server: string } | null> {
  const servers = ['223.5.5.5', '119.29.29.29', '114.114.114.114', '180.76.76.76']
  const physicalIp = getPhysicalLocalAddress()

  // 1. 优先并发跑绑定物理网卡的原生 UDP DNS 泄漏探测
  const udpResults = await Promise.all(
    servers.map(async (srv) => {
      const ip = await queryDnsLeakViaUdp(srv, 'whoami.akamai.net', physicalIp, 2500)
      return ip ? { ip, server: srv } : null
    })
  )
  const hitUdp = udpResults.find((r) => r !== null)
  if (hitUdp) return hitUdp

  // 2. 备用：Node dns.Resolver
  for (const srv of servers) {
    try {
      const resolver = new dns.promises.Resolver()
      resolver.setServers([srv])
      const addrs = await Promise.race([
        resolver.resolve4('whoami.akamai.net'),
        new Promise<string[]>((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500)),
      ])
      const valid = addrs.find((ip) => !isPrivateIpv4(ip))
      if (valid) return { ip: valid, server: srv }
    } catch {
      /* try next */
    }
  }
  return null
}

/**
 * 发起不走系统/应用代理、优先绑定物理网卡 IP 的直连 HTTP/HTTPS 请求。
 * 支持 UTF-8 与 GBK 解码（太平洋电脑网 IP 接口返回 GBK）。
 */
function fetchDirectRaw(
  urlStr: string,
  options?: { timeoutMs?: number; encoding?: 'utf-8' | 'gbk'; bindPhysical?: boolean }
): Promise<string> {
  const timeoutMs = options?.timeoutMs ?? 4500
  const encoding = options?.encoding ?? 'utf-8'
  const localAddress = options?.bindPhysical !== false ? getPhysicalLocalAddress() : undefined

  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr)
    const isHttps = parsed.protocol === 'https:'
    const lib = isHttps ? https : http

    const reqOptions: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'GET',
      timeout: timeoutMs,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      ...(localAddress ? { localAddress } : {}),
    }

    const req = lib.request(reqOptions, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        if (!res.statusCode || res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode}`))
          return
        }
        const buf = Buffer.concat(chunks)
        const text = new TextDecoder(encoding).decode(buf)
        resolve(text)
      })
    })

    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })
}

/** 将城市名标准化并匹配预设坐标，若不在预设表则保留接口返回的经纬度或用兜底坐标 */
function matchCityCoord(cityName: string, provinceName?: string, fallbackLat?: number, fallbackLon?: number): {
  city: string
  province: string
  lat: number
  lon: number
} {
  const clean = cityName.trim().replace(/(特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区|省)$/, '')
  const matched = CHINA_MAJOR_CITIES.find(
    (c) =>
      c.name === clean ||
      c.name.replace(/市$/, '') === clean.replace(/市$/, '') ||
      (provinceName && c.province === provinceName.replace(/(省|市|自治区)$/, ''))
  )
  if (matched) {
    return {
      city: matched.name,
      province: matched.province,
      lat: fallbackLat && Number.isFinite(fallbackLat) ? fallbackLat : matched.lat,
      lon: fallbackLon && Number.isFinite(fallbackLon) ? fallbackLon : matched.lon,
    }
  }
  const normalizedCity = clean.endsWith('市') || clean.endsWith('区') || clean.endsWith('州') ? clean : `${clean}市`
  return {
    city: normalizedCity,
    province: provinceName || normalizedCity.replace(/市$/, ''),
    lat: fallbackLat && Number.isFinite(fallbackLat) ? fallbackLat : 31.2304,
    lon: fallbackLon && Number.isFinite(fallbackLon) ? fallbackLon : 121.4737,
  }
}

/**
 * 针对 DNS 泄漏探测拿到的 IP（或本机国内直连），查询国内归属地（省、市、运营商、经纬度）
 */
async function lookupDomesticGeoByIp(
  targetIp: string | null,
  viaLabel: string,
  dnsServer?: string
): Promise<GeoLocationResult | null> {
  // 1. 百度智能云 IP 归属地接口（支持传入指定 IP 或直连识别，含经纬度与区县）
  try {
    const bdUrl = targetIp
      ? `https://qifu-api.baidubce.com/ip/geo/v1/district?ip=${encodeURIComponent(targetIp)}`
      : 'https://qifu-api.baidubce.com/ip/local/geo/v1/district'
    const raw = await fetchDirectRaw(bdUrl, { timeoutMs: 3500, bindPhysical: true })
    const json = JSON.parse(raw) as {
      code?: string
      ip?: string
      data?: {
        country?: string
        prov?: string
        city?: string
        district?: string
        isp?: string
        lat?: string | number
        lng?: string | number
      }
    }
    const d = json.data
    if (d && d.city && (!d.country || d.country.includes('中国') || d.country === 'China')) {
      const lat = Number(d.lat)
      const lon = Number(d.lng)
      const coord = matchCityCoord(d.city, d.prov, lat, lon)
      return {
        ok: true,
        city: coord.city,
        province: d.prov || coord.province,
        district: d.district,
        country: '中国',
        lat: coord.lat,
        lon: coord.lon,
        ip: targetIp || json.ip,
        dnsServer,
        isp: d.isp,
        via: viaLabel,
      }
    }
  } catch {
    /* ignore */
  }

  // 2. 太平洋电脑网 IP 库（国内极稳，支持指定 IP，返回 GBK）
  try {
    const pcUrl = targetIp
      ? `https://whois.pconline.com.cn/ipJson.jsp?ip=${encodeURIComponent(targetIp)}&json=true`
      : 'https://whois.pconline.com.cn/ipJson.jsp?json=true'
    const raw = await fetchDirectRaw(pcUrl, { timeoutMs: 3500, encoding: 'gbk', bindPhysical: true })
    const json = JSON.parse(raw.trim()) as {
      ip?: string
      pro?: string
      city?: string
      region?: string
      addr?: string
    }
    if (json.city || json.pro) {
      const coord = matchCityCoord(json.city || json.pro || '上海市', json.pro)
      return {
        ok: true,
        city: coord.city,
        province: json.pro || coord.province,
        district: json.region,
        country: '中国',
        lat: coord.lat,
        lon: coord.lon,
        ip: targetIp || json.ip,
        dnsServer,
        isp: json.addr?.split(/\s+/)[1],
        via: viaLabel,
      }
    }
  } catch {
    /* ignore */
  }

  // 3. useragentinfo 国内 IP JSON 接口
  try {
    const uaUrl = targetIp
      ? `https://ip.useragentinfo.com/json?ip=${encodeURIComponent(targetIp)}`
      : 'https://ip.useragentinfo.com/json'
    const raw = await fetchDirectRaw(uaUrl, { timeoutMs: 3500, bindPhysical: true })
    const json = JSON.parse(raw) as {
      ip?: string
      country?: string
      province?: string
      city?: string
      area?: string
      isp?: string
    }
    if ((json.city || json.province) && (!json.country || json.country.includes('中国'))) {
      const coord = matchCityCoord(json.city || json.province || '上海市', json.province)
      return {
        ok: true,
        city: coord.city,
        province: json.province || coord.province,
        district: json.area,
        country: '中国',
        lat: coord.lat,
        lon: coord.lon,
        ip: targetIp || json.ip,
        dnsServer,
        isp: json.isp,
        via: viaLabel,
      }
    }
  } catch {
    /* ignore */
  }

  // 4. 若已有 DNS 泄漏探测出的真实国内 IP，还可用 ip-api.com 中文接口反查该 IP 的坐标与城市
  if (targetIp) {
    try {
      const apiUrl = `http://ip-api.com/json/${encodeURIComponent(targetIp)}?lang=zh-CN&fields=status,country,countryCode,regionName,city,lat,lon,isp,query`
      const raw = await fetchDirectRaw(apiUrl, { timeoutMs: 3500, bindPhysical: true })
      const json = JSON.parse(raw) as {
        status?: string
        country?: string
        countryCode?: string
        regionName?: string
        city?: string
        lat?: number
        lon?: number
        isp?: string
        query?: string
      }
      if (json.status === 'success' && json.city) {
        const coord = matchCityCoord(json.city, json.regionName, json.lat, json.lon)
        return {
          ok: true,
          city: coord.city,
          province: json.regionName || coord.province,
          country: json.country || '中国',
          lat: coord.lat,
          lon: coord.lon,
          ip: targetIp,
          dnsServer,
          isp: json.isp,
          via: viaLabel,
        }
      }
    } catch {
      /* ignore */
    }
  }

  return null
}

/**
 * 通过 edns.ip-api.com 随机子域名触发 DNS 泄漏检测：
 * 即使 HTTP 流量走了代理，随机域名的 DNS 解析若经过本地/国内 DNS，edns/dns 字段也会记录国内 DNS 出口 IP。
 */
async function probeEdnsLeakApi(): Promise<{ ip: string; geo?: string } | null> {
  try {
    const token = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
    const url = `http://${token}.edns.ip-api.com/json`
    const raw = await fetchDirectRaw(url, { timeoutMs: 3500, bindPhysical: true })
    const json = JSON.parse(raw) as {
      dns?: { ip?: string; geo?: string }
      edns?: { ip?: string; geo?: string }
    }
    if (json.edns?.ip && !isPrivateIpv4(json.edns.ip)) {
      return { ip: json.edns.ip, geo: json.edns.geo }
    }
    if (json.dns?.ip && !isPrivateIpv4(json.dns.ip)) {
      return { ip: json.dns.ip, geo: json.dns.geo }
    }
  } catch {
    /* ignore */
  }
  return null
}

/**
 * 自动定位入口（核心：通过 DNS 泄漏 + 物理网卡直连获取国内真实位置，避免 VPN 代理节点干扰）
 */
export async function locateCityByDnsLeak(): Promise<GeoLocationResult> {
  // 第一步：并发执行「UDP 国内权威 DNS 泄漏探测 (223.5.5.5 / 119.29.29.29 ECS)」与「EDNS 随机子域名泄漏探测」
  const [dnsLeak, ednsLeak] = await Promise.all([
    queryDnsLeakViaResolver(),
    probeEdnsLeakApi(),
  ])

  // 若 UDP DNS 泄漏拿到了国内真实出口 IP，立即用该 IP 查询国内省市与坐标
  if (dnsLeak?.ip) {
    const geo = await lookupDomesticGeoByIp(
      dnsLeak.ip,
      `DNS 泄漏探测 (${dnsLeak.server} ECS)`,
      dnsLeak.server
    )
    if (geo) return geo
  }

  // 若 EDNS 随机子域名拿到了泄漏 IP，查询归属地
  if (ednsLeak?.ip) {
    const geo = await lookupDomesticGeoByIp(
      ednsLeak.ip,
      'EDNS 随机域名泄漏探测',
      ednsLeak.ip
    )
    if (geo) return geo
  }

  // 第二步：绑定物理网卡（绕过 TUN 虚拟网卡与系统代理）直连国内权威归属地接口
  const directGeo = await lookupDomesticGeoByIp(null, '物理网卡直连国内 DNS 分流')
  if (directGeo) return directGeo

  // 第三步：腾讯新闻 / 腾讯视频直连归属地接口兜底
  try {
    const raw = await fetchDirectRaw('https://r.inews.qq.com/api/ip2city', {
      timeoutMs: 3500,
      bindPhysical: true,
    })
    const json = JSON.parse(raw) as { province?: string; city?: string; ip?: string }
    if (json.city || json.province) {
      const coord = matchCityCoord(json.city || json.province || '上海市', json.province)
      return {
        ok: true,
        city: coord.city,
        province: json.province || coord.province,
        country: '中国',
        lat: coord.lat,
        lon: coord.lon,
        ip: json.ip,
        via: '国内 DNS 直连 (r.inews.qq.com)',
      }
    }
  } catch {
    /* ignore */
  }

  // 最终兜底：上海市
  return {
    ok: false,
    city: '上海市',
    province: '上海',
    country: '中国',
    lat: 31.2304,
    lon: 121.4737,
    via: '默认城市 (上海市)',
  }
}

/** 搜索城市（先匹配内置中国城市库，再调用 Open-Meteo 中文地理编码搜索全球/全国县区） */
export async function searchCities(query: string): Promise<CityCoord[]> {
  const q = query.trim().toLowerCase()
  if (!q) return CHINA_MAJOR_CITIES.slice(0, 24)

  const localHits = CHINA_MAJOR_CITIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.province.toLowerCase().includes(q) ||
      (c.pinyin && c.pinyin.includes(q))
  )

  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      query.trim()
    )}&count=10&language=zh&format=json`
    const text = await fetchDirectRaw(url, { timeoutMs: 3500 }).catch(
      async () => (await fetchViaNet({ url, timeout: 4000 })).text
    )
    const json = JSON.parse(text) as {
      results?: Array<{
        name: string
        admin1?: string
        country?: string
        latitude: number
        longitude: number
      }>
    }
    const remoteHits: CityCoord[] = (json.results ?? []).map((item) => ({
      name: item.name.endsWith('市') ? item.name : item.name,
      province: item.admin1 || item.country || '',
      lat: item.latitude,
      lon: item.longitude,
    }))
    const merged = [...localHits]
    for (const r of remoteHits) {
      if (!merged.some((m) => m.name.replace(/市$/, '') === r.name.replace(/市$/, ''))) {
        merged.push(r)
      }
    }
    return merged.slice(0, 20)
  } catch {
    return localHits
  }
}

/** WMO 天气代码转中文描述 */
export function wmoCodeToText(code: number): string {
  if (code === 0) return '晴'
  if (code === 1) return '少云'
  if (code === 2) return '多云'
  if (code === 3) return '阴'
  if (code === 45 || code === 48) return '雾'
  if (code >= 51 && code <= 55) return '毛毛雨'
  if (code === 56 || code === 57) return '冻雨'
  if (code === 61) return '小雨'
  if (code === 63) return '中雨'
  if (code === 65) return '大雨'
  if (code === 66 || code === 67) return '冰雨'
  if (code === 71) return '小雪'
  if (code === 73) return '中雪'
  if (code === 75 || code === 77) return '大雪'
  if (code >= 80 && code <= 82) return '阵雨'
  if (code === 85 || code === 86) return '阵雪'
  if (code >= 95) return '雷阵雨'
  return '多云'
}

/** 风向角度（0-360°）转中文 8 方位风向 */
function degreeToWindDir(deg: number): string {
  const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风']
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8
  return dirs[idx]
}

/** AQI 数值转空气质量等级 */
function aqiToLevel(aqi: number): string {
  if (aqi <= 50) return '空气优'
  if (aqi <= 100) return '空气良'
  if (aqi <= 150) return '轻度污染'
  if (aqi <= 200) return '中度污染'
  return '重度污染'
}

function formatNowHHmm(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

/**
 * 获取指定坐标城市的详细天气（实时、逐3小时、未来14天预报 + 空气质量 AQI）
 */
export async function fetchDetailedWeather(payload: {
  city: string
  lat: number
  lon: number
}): Promise<DetailedWeatherResult> {
  const { city, lat, lon } = payload
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation_probability,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,uv_index,visibility` +
    `&hourly=temperature_2m,weather_code,precipitation_probability` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max` +
    `&timezone=Asia%2FShanghai&forecast_days=14`

  const aqiUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&current=us_aqi,pm2_5&timezone=Asia%2FShanghai`

  const fetchJson = async (url: string) => {
    try {
      const raw = await fetchDirectRaw(url, { timeoutMs: 4500 })
      return JSON.parse(raw)
    } catch {
      const res = await fetchViaNet({ url, timeout: 5500 })
      if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
      return JSON.parse(res.text)
    }
  }

  try {
    const [forecast, aqiData] = await Promise.all([
      fetchJson(forecastUrl),
      fetchJson(aqiUrl).catch(() => null),
    ])

    const cur = forecast.current || {}
    const hourlyRaw = forecast.hourly || {}
    const dailyRaw = forecast.daily || {}

    const nowHour = new Date().getHours()
    const hourlyTimes: string[] = hourlyRaw.time || []
    const hourlyTemps: number[] = hourlyRaw.temperature_2m || []
    const hourlyCodes: number[] = hourlyRaw.weather_code || []
    const hourlyPrecip: number[] = hourlyRaw.precipitation_probability || []

    // 找到当前时刻在 hourly 数组中的起点，取「现在」及后续每隔 3 小时的 5 个节点（如 现在、12时、15时、18时、21时）
    const todayPrefix = new Date().toISOString().slice(0, 10)
    let startIdx = hourlyTimes.findIndex((t) => {
      if (!t.startsWith(todayPrefix)) return false
      const h = Number(t.slice(11, 13))
      return h >= nowHour
    })
    if (startIdx < 0) startIdx = 0

    const hourly: HourlyWeatherItem[] = []
    const stepOffsets = [0, 3, 6, 9, 12]
    for (const offset of stepOffsets) {
      const idx = Math.min(startIdx + offset, hourlyTimes.length - 1)
      if (idx < 0 || !hourlyTimes[idx]) continue
      const tStr = hourlyTimes[idx]
      const h = Number(tStr.slice(11, 13))
      const code = Number(hourlyCodes[idx] ?? cur.weather_code ?? 2)
      hourly.push({
        time: tStr,
        hourLabel: offset === 0 ? '现在' : `${String(h).padStart(2, '0')}时`,
        temp: Math.round(Number(hourlyTemps[idx] ?? cur.temperature_2m ?? 21)),
        weatherCode: code,
        weatherText: wmoCodeToText(code),
        isNight: h >= 19 || h < 6,
      })
    }

    const daily: Record<string, DailyWeatherItem> = {}
    const dTimes: string[] = dailyRaw.time || []
    for (let i = 0; i < dTimes.length; i++) {
      const dateKey = dTimes[i]
      const code = Number(dailyRaw.weather_code?.[i] ?? 2)
      daily[dateKey] = {
        date: dateKey,
        weatherCode: code,
        weatherText: wmoCodeToText(code),
        tempMax: Math.round(Number(dailyRaw.temperature_2m_max?.[i] ?? 22)),
        tempMin: Math.round(Number(dailyRaw.temperature_2m_min?.[i] ?? 15)),
        precipProb: Math.round(Number(dailyRaw.precipitation_probability_max?.[i] ?? 20)),
        sunrise: dailyRaw.sunrise?.[i]?.slice(11, 16),
        sunset: dailyRaw.sunset?.[i]?.slice(11, 16),
        uvIndexMax: Math.round(Number(dailyRaw.uv_index_max?.[i] ?? 5)),
      }
    }

    const aqi = Math.max(12, Math.round(Number(aqiData?.current?.us_aqi ?? 32)))
    const pm25 = aqiData?.current?.pm2_5 != null ? Math.round(Number(aqiData.current.pm2_5)) : undefined
    const curCode = Number(cur.weather_code ?? 2)
    const curPrecip =
      cur.precipitation_probability != null
        ? Math.round(Number(cur.precipitation_probability))
        : Math.round(Number(hourlyPrecip[startIdx] ?? daily[todayPrefix]?.precipProb ?? 30))

    return {
      ok: true,
      city,
      updatedAt: formatNowHHmm(),
      current: {
        temp: Math.round(Number(cur.temperature_2m ?? 21)),
        feelsLike: Math.round(Number(cur.apparent_temperature ?? cur.temperature_2m ?? 21)),
        weatherCode: curCode,
        weatherText: wmoCodeToText(curCode),
        precipProb: curPrecip,
        windDirection: degreeToWindDir(Number(cur.wind_direction_10m ?? 135)),
        windSpeed: Math.max(1, Math.round(Number(cur.wind_speed_10m ?? 12))),
        humidity: Math.round(Number(cur.relative_humidity_2m ?? 72)),
        aqi,
        aqiLevel: aqiToLevel(aqi),
        pm25,
        uvIndex: Math.round(Number(cur.uv_index ?? 4)),
        pressure: Math.round(Number(cur.surface_pressure ?? 1015)),
        visibilityKm: Math.max(1, Math.round(Number(cur.visibility ?? 10000) / 1000)),
      },
      hourly,
      daily,
    }
  } catch (err) {
    // 离线或超时时返回带季节温度曲线的保底结构，保证日历视图和天气卡片始终饱满可用
    const now = new Date()
    const daily: Record<string, DailyWeatherItem> = {}
    for (let i = -3; i < 14; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const codes = [0, 1, 2, 2, 3, 61, 2]
      const c = codes[((d.getDate() + i) % codes.length + codes.length) % codes.length]
      daily[key] = {
        date: key,
        weatherCode: c,
        weatherText: wmoCodeToText(c),
        tempMax: 21 + ((d.getDate() * 3) % 4) - 1,
        tempMin: 14 + ((d.getDate() * 2) % 3),
        precipProb: c === 61 ? 65 : 25,
        sunrise: '06:18',
        sunset: '17:12',
        uvIndexMax: 4,
      }
    }
    return {
      ok: false,
      city,
      updatedAt: formatNowHHmm(),
      current: {
        temp: 21,
        feelsLike: 20,
        weatherCode: 2,
        weatherText: '多云',
        precipProb: 65,
        windDirection: '东南风',
        windSpeed: 12,
        humidity: 78,
        aqi: 32,
        aqiLevel: '空气优',
        pm25: 18,
        uvIndex: 4,
        pressure: 1016,
        visibilityKm: 12,
      },
      hourly: [
        { time: '', hourLabel: '现在', temp: 21, weatherCode: 2, weatherText: '多云' },
        { time: '', hourLabel: '12时', temp: 22, weatherCode: 1, weatherText: '少云' },
        { time: '', hourLabel: '15时', temp: 24, weatherCode: 0, weatherText: '晴' },
        { time: '', hourLabel: '18时', temp: 22, weatherCode: 2, weatherText: '多云' },
        { time: '', hourLabel: '21时', temp: 19, weatherCode: 1, weatherText: '少云', isNight: true },
      ],
      daily,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
