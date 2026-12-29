import { net, session } from 'electron'
import type Store from 'electron-store'

export type ProxyMode = 'system' | 'manual' | 'direct'

export interface ProxyConfig {
  mode: ProxyMode
  /** 如 127.0.0.1:7890 或 socks5://127.0.0.1:1080 */
  url?: string
}

const PROXY_STORE_KEY = 'proxy-config'

const DEFAULT_PROXY_CONFIG: ProxyConfig = {
  mode: 'system',
}

export function getProxyConfig(store: Store): ProxyConfig {
  const saved = store.get(PROXY_STORE_KEY) as ProxyConfig | undefined
  if (!saved) return DEFAULT_PROXY_CONFIG
  try {
    return normalizeProxyConfig(saved)
  } catch {
    // 配置文件可能来自旧版本或被手动修改；无效时宁可回到系统代理，也不阻断启动
    return DEFAULT_PROXY_CONFIG
  }
}

export function setProxyConfig(store: Store, config: ProxyConfig): ProxyConfig {
  const normalized = normalizeProxyConfig(config)
  store.set(PROXY_STORE_KEY, normalized)
  return normalized
}

function normalizeProxyConfig(config: ProxyConfig): ProxyConfig {
  if (!config || !['system', 'manual', 'direct'].includes(config.mode)) {
    throw new Error('代理模式无效')
  }

  if (config.mode !== 'manual') {
    return { mode: config.mode }
  }

  const url = config.url?.trim()
  if (!url) {
    throw new Error('请输入代理地址')
  }

  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `http://${url}`
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new Error('代理地址格式无效')
  }

  if (!['http:', 'https:', 'socks4:', 'socks5:'].includes(parsed.protocol)) {
    throw new Error('仅支持 HTTP、HTTPS、SOCKS4 或 SOCKS5 代理')
  }
  if (!parsed.hostname || !parsed.port && !/^\[[0-9a-f:]+\]$/i.test(parsed.hostname)) {
    throw new Error('代理地址必须包含有效主机')
  }
  if (parsed.username || parsed.password) {
    throw new Error('暂不支持在代理地址中填写用户名或密码')
  }

  return { mode: 'manual', url }
}

function toProxyRules(url: string): string {
  const trimmed = url.trim()
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`

  if (withScheme.startsWith('socks5://') || withScheme.startsWith('socks4://')) {
    return withScheme
  }

  const withoutScheme = withScheme.replace(/^https?:\/\//i, '')
  return `http=${withoutScheme};https=${withoutScheme}`
}

export async function applyProxyConfig(store: Store): Promise<ProxyConfig> {
  const config = getProxyConfig(store)

  if (config.mode === 'system') {
    await session.defaultSession.setProxy({ mode: 'system' })
    return config
  }

  if (config.mode === 'manual' && config.url) {
    await session.defaultSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: toProxyRules(config.url),
    })
    return config
  }

  await session.defaultSession.setProxy({ mode: 'direct' })
  return { mode: 'direct' }
}

// 系统代理可能正指向尚未安装的 sing-box，内核下载不能依赖默认会话。
export async function fetchCoreDirect(url: string, init: RequestInit): Promise<Response> {
  const direct = session.fromPartition('core-download', { cache: false })
  await direct.setProxy({ mode: 'direct' })
  return direct.fetch(url, init)
}

export async function resolveProxyForUrl(url: string): Promise<string> {
  return session.defaultSession.resolveProxy(url)
}

export interface NetFetchOptions {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
  timeout?: number
  encoding?: 'utf-8' | 'gbk'
}

export interface NetFetchResult {
  ok: boolean
  status: number
  text: string
  error?: string
}

/**
 * 响应体上限。这个函数是给翻译 / 云同步 / 各类 API 用的，正常响应都是
 * 几十 KB 级；一旦对方给的是视频流、超长日志或恶意大包，无上限累积会把
 * 主进程内存直接吃掉（字符串拼接还会 O(n²) 抖动）。超限即断，按错误返回。
 */
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024

/**
 * 现代桌面浏览器通用 User-Agent。
 * 历史原因曾写死 Chrome/120.0.0.0，已被部分交易平台与 CDN（如 Gate.io、Cloudflare WAF）
 * 加入爬虫黑名单直接返回 HTTP 403 forbidden request(1)。
 * 这里统一切换为现代主流浏览器 UA，并且不要默认带 Referer: translate.google.com，
 * 避免非翻译类外部 API（行情、AI、新闻等）因防盗链 / 跨域校验被拒。
 */
export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 使用 Electron net 模块发起请求，自动走 session 代理配置 */
export function fetchViaNet(options: NetFetchOptions): Promise<NetFetchResult> {
  return new Promise((resolve) => {
    const request = net.request({
      method: options.method || 'GET',
      url: options.url,
      session: session.defaultSession,
    })

    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json, text/plain, */*',
      ...options.headers,
    }

    for (const [key, value] of Object.entries(headers)) {
      if (value) request.setHeader(key, value)
    }

    const timeoutMs = options.timeout ?? 10000
    const timer = setTimeout(() => {
      request.abort()
    }, timeoutMs)

    const responseChunks: Buffer[] = []
    let receivedBytes = 0
    let settled = false
    const settle = (result: NetFetchResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    request.on('response', (response) => {
      response.on('data', (chunk) => {
        if (settled) return
        receivedBytes += chunk.length
        if (receivedBytes > MAX_RESPONSE_BYTES) {
          settle({ ok: false, status: 0, text: '', error: '响应体超过 10MB，已中断' })
          request.abort()
          return
        }
        responseChunks.push(Buffer.from(chunk))
      })

      response.on('end', () => {
        const status = response.statusCode || 0
        settle({
          ok: status >= 200 && status < 300,
          status,
          text: new TextDecoder(options.encoding || 'utf-8').decode(Buffer.concat(responseChunks)),
        })
      })

      response.on('error', (err) => {
        settle({
          ok: false,
          status: 0,
          text: '',
          error: err.message,
        })
      })
    })

    request.on('error', (err) => {
      settle({
        ok: false,
        status: 0,
        text: '',
        error: err.message,
      })
    })

    request.on('abort', () => {
      settle({
        ok: false,
        status: 0,
        text: '',
        error: '请求超时',
      })
    })

    if (options.body) {
      request.write(options.body)
    }
    request.end()
  })
}

export async function testGoogleTranslate(store: Store): Promise<{
  ok: boolean
  proxy: string
  status: number
  error?: string
}> {
  await applyProxyConfig(store)

  const testUrl =
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&dj=1&q=hi'

  const proxy = await resolveProxyForUrl(testUrl)
  const result = await fetchViaNet({
    url: testUrl,
    timeout: 15000,
    headers: {
      Referer: 'https://translate.google.com/',
    },
  })

  const translated = parseGtxResponse(result.text)

  return {
    ok: result.ok && !!translated,
    proxy,
    status: result.status,
    error: result.error || (!translated ? '响应解析失败，代理可能未生效' : undefined),
  }
}

function parseGtxResponse(raw: string): string | null {
  let text = raw.trim()
  if (!text) return null
  if (text.startsWith(")]}'")) {
    text = text.slice(text.indexOf('\n') + 1).trim()
  }
  try {
    const data = JSON.parse(text)
    if (data?.sentences) {
      return data.sentences.map((s: { trans?: string }) => s.trans || '').join('').trim() || null
    }
    if (Array.isArray(data?.[0])) {
      return data[0].map((item: unknown[]) => item?.[0]).filter(Boolean).join('').trim() || null
    }
  } catch {
    return null
  }
  return null
}

/* ---------------- 流式请求 ---------------- */

export interface StreamFetchOptions extends NetFetchOptions {
  /** 每收到一块数据就回调一次（原始 chunk，可能是半行） */
  onChunk: (chunk: string) => void
  /** 请求结束（成功或失败都会调，error 有值即失败） */
  onEnd: (error?: string) => void
}

/**
 * 流式请求：边收边回调，不累积成完整文本。
 *
 * 与 fetchViaNet 走同一套 net/session（代理、UA 都一致），区别只在
 * response 的 data 事件里立刻把 chunk 交出去 —— SSE 的逐字输出就靠这个。
 *
 * 不返回 Promise：调用方在 onEnd 里收尾。用 Promise 会让「中途流式推送」
 * 和「最终结果」两件事挤在一个返回值里，反而绕。
 */
export function fetchViaNetStream(options: StreamFetchOptions): { abort: () => void } {
  const request = net.request({
    method: options.method || 'POST',
    url: options.url,
    session: session.defaultSession,
  })

  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_USER_AGENT,
    Accept: 'text/event-stream',
    ...options.headers,
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value) request.setHeader(key, value)
  }

  // 流式响应可能持续很久，超时给得比普通请求宽
  const timeoutMs = options.timeout ?? 120000
  let finished = false
  const finish = (error?: string) => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    options.onEnd(error)
  }
  const timer = setTimeout(() => {
    request.abort()
    finish('请求超时')
  }, timeoutMs)

  request.on('response', (response) => {
    const status = response.statusCode || 0
    if (status < 200 || status >= 300) {
      // 非 2xx 时把错误体收全再报，方便看清服务端说了什么。
      // 错误体也限长：服务端可能回几 MB 的 HTML 错误页，全收进内存再拼进错误信息没有意义
      let body = ''
      response.on('data', (chunk) => {
        if (body.length < 1024) body += chunk.toString().slice(0, 1024)
      })
      response.on('end', () => finish(`HTTP ${status}: ${body.slice(0, 300)}`))
      return
    }

    response.on('data', (chunk) => {
      options.onChunk(chunk.toString())
    })
    response.on('end', () => finish())
    response.on('error', (err) => finish(err.message))
  })

  request.on('error', (err) => finish(err.message))

  if (options.body) request.write(options.body)
  request.end()

  return {
    abort: () => {
      // 主动中止时也要清掉 120s 超时计时器，否则 Node 里留着它把事件循环多撑一分钟
      clearTimeout(timer)
      request.abort()
    },
  }
}
