/*
 * devNotes 更新中转（Cloudflare Worker 代理）。
 *
 * 背景：应用源码仓库是私有的，electron-updater 拉 latest*.yml 和安装包时需要匿名可访问，
 * 而 GitHub Release 对匿名请求一律 404。这里用一个 Worker 在服务端持有只读 Token，
 * 把私有 Release 的更新资源通过公开域名转发出去 —— 安装包本身不打码，源码与仓库仍然私有。
 *
 * 为什么不直接公开 Release：Release 的资源路径、版本历史和提交信息都属于仓库的一部分，
 * 公开 Release 等于把私有仓库的一部分暴露出去；走中转则只暴露「这个应用有更新」这一个事实。
 *
 * 部署：
 *   npx wrangler deploy --config cloudflare/update-worker/wrangler.jsonc
 *   npx wrangler secret put GITHUB_TOKEN --config cloudflare/update-worker/wrangler.jsonc
 * （Token 只需对该仓库有 Contents: Read 权限。）
 *
 * 客户端用的 feed 地址来自构建时注入的 DEVNOTES_UPDATE_FEED（见 electron/updater.ts），
 * 这里不硬编码 host，换域名只需要改一处。
 *
 * 路由约定（autoUpdater 的 feed URL 就指向这个 Worker 根路径）：
 *   /latest-mac.yml          → Release 资源 latest-mac.yml
 *   /latest.yml              → Release 资源 latest.yml
 *   /devNotes-2.3.4.dmg      → Release 资源同名安装包
 *   /devNotes-2.3.4.dmg.blockmap → 差量更新的分块索引
 * 全部走「tag 固定的直连下载地址」，不依赖 GitHub 的 Release 列表接口，
 * 这样匿名 60 次/小时 的 API 配额与差量更新都不受影响。
 *
 * 差量更新会去请求「上一次安装」版本的 blockmap，所以文件名里的 tag 与当前最新
 * tag 不同时，去文件名自己的 Release 里取资产（详见 handleAsset 里的说明）。
 */

const GITHUB_API = 'https://api.github.com'

/** 更新资源按 tag 拼地址：发布流程里 tag 固定为 v{version}，客户端请求的又是同一个版本产物 */
const TAG_PREFIX = 'v'

/** 只要安装包与更新清单这两类文件，避免被当成通用代理刷流量 */
const ALLOWED_FILE = /^(latest(-mac)?(-[\w-]+)?\.ya?ml|[^/]+\.(dmg|zip|exe|blockmap|7z))$/i

interface Env {
  /** 只读 Token；Deploy 后偶发 undefined（Secret 生效延迟），调用处需要判空 */
  GITHUB_TOKEN?: string
  /** 形如 owner/repo，放在 wrangler.jsonc 的 vars 里，避免硬编码 */
  GITHUB_REPO: string
}

function notFound(message: string) {
  return new Response(message + '\n', { status: 404, headers: { 'Cache-Control': 'no-store' } })
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

/*
 * 失败原因要能直接说清楚：之前统一返回 404，线上到底是 Token 失效、限流还是资源缺失
 * 全靠猜。这里把上游状态码和 GitHub 的错误信息一起带出去（只带 message，不带请求头）。
 */
async function describeGithubError(res: Response): Promise<string> {
  let detail = ''
  try {
    const body = (await res.json()) as { message?: string }
    if (body?.message) detail = `：${body.message}`
  } catch {
    // 非 JSON 响应（比如 302 跳对象存储）不需要额外信息
  }
  if (res.status === 401) return `GitHub Token 无效或已过期（401）${detail}`
  if (res.status === 403) return `GitHub 拒绝访问（403，可能限流或缺少 Contents 读权限）${detail}`
  if (res.status === 404) return `资源或仓库不存在（404，Token 无该仓库权限时 GitHub 也回 404）${detail}`
  return `GitHub 返回 ${res.status}${detail}`
}

async function githubFetch(env: Env, url: string, accept: string) {
  return fetch(url, {
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: accept,
      'User-Agent': 'devnotes-update-worker',
    },
  })
}

/*
 * 从安装包文件名解析出发布 tag：devNotes-2.3.4.dmg → v2.3.4，devNotes-3.0.0.zip.blockmap → v3.0.0。
 * 注意 blockmap 名里有两段扩展名（.zip.blockmap），之前的正则只允许单段，
 * 导致所有 .blockmap 请求都解析不出 tag、被当成「最新版资产」去找 → 404 → 差量退回整包。
 */
function tagFromFileName(fileName: string): string | null {
  const match = /-(\d+\.\d+\.\d+(?:-[\w.]+)?)\.(?:dmg|zip|exe|7z)(?:\.blockmap)?$/i.exec(fileName)
  return match ? TAG_PREFIX + match[1] : null
}

/*
 * 更新清单（latest*.yml）本身不带版本号，必须先去 Release 列表找「最新且已发布的」那个。
 * 这一步只走 API 的 releases/latest（1 次请求），成功结果在 Worker 内缓存，正常用户一天只会触发极少几次回源。
 */
let latestTagCache: { tag: string; at: number } | null = null
const LATEST_TAG_TTL_MS = 5 * 60_000

async function resolveLatestTag(env: Env): Promise<string | null> {
  if (latestTagCache && Date.now() - latestTagCache.at < LATEST_TAG_TTL_MS) {
    return latestTagCache.tag
  }
  const res = await githubFetch(env, `${GITHUB_API}/repos/${env.GITHUB_REPO}/releases/latest`, 'application/vnd.github+json')
  if (!res.ok) {
    throw new Error(await describeGithubError(res))
  }
  const data = (await res.json()) as { tag_name?: string; draft?: boolean; prerelease?: boolean }
  if (!data.tag_name || data.draft) return null
  latestTagCache = { tag: data.tag_name, at: Date.now() }
  return data.tag_name
}

/*
 * 取 tag 对应的资产列表（含资产 id），短缓存。
 *
 * 资产下载只能用 `/releases/assets/{id}` + `Accept: application/octet-stream`
 * —— GitHub 会 302 到对象存储（预签名，无需带 Token）。而拼
 * `/releases/download/{tag}/{name}` 的路径对私有库一律 404（api 与 web 主机皆然），
 * 这正是之前清单/安装包全 404 的根因。
 */
type CachedAsset = { id: number; name: string }
/* 差量更新会同时查新旧两个 tag（如 v3.0.1 与 v3.0.0），只缓存一个会把另一个挤掉、每次都回源 */
const MAX_CACHED_TAGS = 4
let assetsCache: { tag: string; assets: CachedAsset[]; at: number }[] = []

async function resolveAssets(env: Env, tag: string): Promise<CachedAsset[]> {
  const hit = assetsCache.find((entry) => entry.tag === tag && Date.now() - entry.at < LATEST_TAG_TTL_MS)
  if (hit) return hit.assets
  const res = await githubFetch(env, `${GITHUB_API}/repos/${env.GITHUB_REPO}/releases/tags/${tag}`, 'application/vnd.github+json')
  if (!res.ok) {
    throw new Error(await describeGithubError(res))
  }
  const data = (await res.json()) as { assets?: CachedAsset[] }
  const assets = (data.assets ?? []).filter(
    (a) => typeof a?.id === 'number' && typeof a?.name === 'string',
  )
  assetsCache = [{ tag, assets, at: Date.now() }, ...assetsCache.filter((entry) => entry.tag !== tag)].slice(0, MAX_CACHED_TAGS)
  return assets
}

type ByteRange = { start: number; end: number }

/**
 * 解析多段 Range 请求头（如 "bytes=0-99, 200-299"）。
 * 仅当存在 >=2 段合法闭区间时返回数组；单段或非标准格式返回 null，继续走原生透传。
 */
function parseMultiRanges(rangeHeader: string | null): ByteRange[] | null {
  if (!rangeHeader) return null
  const match = /^\s*bytes\s*=\s*(.+)$/i.exec(rangeHeader)
  if (!match) return null
  const parts = match[1].split(',').map((s) => s.trim()).filter(Boolean)
  if (parts.length < 2) return null
  const ranges: ByteRange[] = []
  for (const part of parts) {
    const m = /^(\d+)-(\d+)$/.exec(part)
    if (!m) return null
    const start = Number(m[1])
    const end = Number(m[2])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return null
    ranges.push({ start, end })
  }
  return ranges
}

type MergedSpan = { start: number; end: number; parts: ByteRange[] }

/**
 * 把大量碎片区间按间距合并成不超过 maxSpans 个单段窗口：
 * - Cloudflare Worker 免费版单次请求最多 50 个子请求（前面查 Release + 拿 302 已用 1~3 个）；
 * - 差量更新一个批次可能带几十到几百个碎片区间，逐段 fetch 会直接撞子请求上限；
 * - 贪心合并间距最小的相邻窗口直到窗口数 <= maxSpans，后续按流式游标边读边切出精确子区间，
 *   峰值内存只占单个网络 chunk，客户端收到的仍然是严格精确的差量字节。
 */
function coalesceRanges(ranges: ByteRange[], maxSpans = 35): MergedSpan[] {
  const spans: MergedSpan[] = ranges.map((r) => ({ start: r.start, end: r.end, parts: [r] }))
  // 只合并单调递增的相邻段（electron-updater 始终按文件偏移升序生成区间）
  while (spans.length > maxSpans) {
    let bestIdx = -1
    let bestGap = Number.POSITIVE_INFINITY
    for (let i = 0; i < spans.length - 1; i++) {
      const gap = spans[i + 1].start - spans[i].end - 1
      if (gap < 0) continue
      if (gap < bestGap) {
        bestGap = gap
        bestIdx = i
      }
    }
    if (bestIdx < 0) break
    const merged: MergedSpan = {
      start: spans[bestIdx].start,
      end: Math.max(spans[bestIdx].end, spans[bestIdx + 1].end),
      parts: [...spans[bestIdx].parts, ...spans[bestIdx + 1].parts],
    }
    spans.splice(bestIdx, 2, merged)
  }
  return spans
}

/**
 * 响应多段 Range 请求（RFC 9110 multipart/byteranges）。
 * GitHub Release 背后的 Azure Blob Storage 不支持多段 Range（返回 501），
 * 这里在 Worker 层拆成单段 Range 流式拉取并按标准边界拼回 206 响应。
 */
async function handleMultiRange(location: string, ranges: ByteRange[], cacheControl: string): Promise<Response> {
  const spans = coalesceRanges(ranges, 35)
  const boundary = `devnotes_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
  const encoder = new TextEncoder()

  // 先发起第一个窗口的单段请求，既校验上游可用性，又从 Content-Range 拿到文件总大小
  const firstSpan = spans[0]
  const firstRes = await fetch(location, {
    headers: {
      'User-Agent': 'devnotes-update-worker',
      Range: `bytes=${firstSpan.start}-${firstSpan.end}`,
    },
  })
  if (!firstRes.ok || !firstRes.body) {
    return jsonResponse({ ok: false, error: `上游单段拉取失败（${firstRes.status}）` }, 502)
  }
  const contentRange = firstRes.headers.get('Content-Range') ?? ''
  const totalMatch = /\/(\d+)$/.exec(contentRange)
  const totalSize = totalMatch ? totalMatch[1] : '*'

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let emittedCount = 0

      // 从一个合并窗口的字节流中精确切出属于各个子区间的字节，丢弃中间空洞
      const pumpSpan = async (span: MergedSpan, body: ReadableStream<Uint8Array>) => {
        const reader = body.getReader()
        let cursor = span.start
        let partIdx = 0
        let partHeaderSent = false

        try {
          while (partIdx < span.parts.length) {
            const { value, done } = await reader.read()
            if (done) break
            if (!value || value.byteLength === 0) continue

            const chunkStart = cursor
            const chunkEnd = cursor + value.byteLength - 1
            cursor += value.byteLength

            while (partIdx < span.parts.length) {
              const part = span.parts[partIdx]
              if (chunkEnd < part.start) break
              if (chunkStart > part.end) {
                partIdx += 1
                partHeaderSent = false
                continue
              }

              if (!partHeaderSent) {
                // 首段开头不能带 \r\n（electron-updater 的 DataSplitter 严格校验首边界无前导换行）
                const prefix = emittedCount === 0 ? '' : '\r\n'
                const header =
                  `${prefix}--${boundary}\r\n` +
                  `Content-Type: application/octet-stream\r\n` +
                  `Content-Range: bytes ${part.start}-${part.end}/${totalSize}\r\n\r\n`
                controller.enqueue(encoder.encode(header))
                partHeaderSent = true
                emittedCount += 1
              }

              const sliceStart = Math.max(part.start, chunkStart) - chunkStart
              const sliceEnd = Math.min(part.end, chunkEnd) - chunkStart + 1
              controller.enqueue(value.subarray(sliceStart, sliceEnd))

              if (chunkEnd >= part.end) {
                partIdx += 1
                partHeaderSent = false
              } else {
                break
              }
            }
          }
        } finally {
          reader.releaseLock()
        }
      }

      try {
        await pumpSpan(firstSpan, firstRes.body!)
        for (let i = 1; i < spans.length; i++) {
          const span = spans[i]
          const res = await fetch(location, {
            headers: {
              'User-Agent': 'devnotes-update-worker',
              Range: `bytes=${span.start}-${span.end}`,
            },
          })
          if (!res.ok || !res.body) {
            throw new Error(`上游分块 ${span.start}-${span.end} 返回 ${res.status}`)
          }
          await pumpSpan(span, res.body)
        }
        controller.enqueue(encoder.encode(`\r\n--${boundary}--\r\n`))
        controller.close()
      } catch (err) {
        controller.error(err)
      }
    },
  })

  const responseHeaders = new Headers({
    'Content-Type': `multipart/byteranges; boundary=${boundary}`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
  })
  return new Response(stream, { status: 206, headers: responseHeaders })
}

async function handleAsset(request: Request, env: Env, fileName: string, tag: string | null) {
  const targetTag = tag ?? (await resolveLatestTag(env))
  if (!targetTag) return notFound('未找到可用的发布版本')

  /*
   * 差量更新的旧 blockmap 按「客户端当前版本」拼地址（devNotes-3.0.0.zip.blockmap），
   * 文件名自带的版本和当前最新版本往往不一致。以前这里只去 targetTag 里找，
   * 找不到就把 404 原样回给 electron-updater —— 它拿不到旧分块索引，只能退回整包下载，
   * 客户端进度条上就表现为「差量更新」却拉了 200MB。
   * 所以：文件名版本 ≠ 目标 tag 时，去文件名对应的 Release 里找，并校验该 tag 里
   * 同版本的安装包确实还在（blockmap 与安装包必须成对，否则算出来的计划对不上）。
   */
  let assetTag = targetTag
  if (tag && tag !== targetTag) {
    const assetsAtOwnTag = await resolveAssets(env, tag)
    const ownName = fileName.replace(/\.blockmap$/i, '')
    const paired = assetsAtOwnTag.some((a) => a.name === ownName)
    if (!paired) {
      return notFound(
        `差量更新不可用：${targetTag} 的资产里没有 ${fileName}，${tag} 里也找不到与它配对的 ${ownName}（完整下载会被客户端自动执行）`,
      )
    }
    assetTag = tag
  }

  // 在 Release 资产里按文件名找到对应资产 id（清单与安装包都走这里）
  const assets = await resolveAssets(env, assetTag)
  const asset = assets.find((a) => a.name === fileName)
  if (!asset) return notFound(`资源不存在：${fileName}@${assetTag}`)

  /*
   * 资产下载地址必须用 assets/{id}。差量更新会带 Range 头来拉分块，
   * GitHub 的资产接口会 302 到对象存储，Worker 里 fetch 默认跟随重定向后
   * Range 会丢，所以手动跟一次并透传 Range/If-Range。
   */
  const assetUrl = `${GITHUB_API}/repos/${env.GITHUB_REPO}/releases/assets/${asset.id}`

  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/octet-stream',
    'User-Agent': 'devnotes-update-worker',
  }
  const range = request.headers.get('Range')
  const multiRanges = parseMultiRanges(range)
  if (range && !multiRanges) headers.Range = range
  const ifRange = request.headers.get('If-Range')
  if (ifRange && !multiRanges) headers['If-Range'] = ifRange

  let res = await fetch(assetUrl, { headers, redirect: 'manual' })

  const isManifest = /^latest(-mac)?(-[\w-]+)?\.ya?ml$/i.test(fileName)
  const cacheControl = isManifest ? 'public, max-age=60' : 'public, max-age=31536000, immutable'

  // 302：按 Location 重新发起同样的请求；多段 Range 由 Worker 拆成单段拉取并拼装 multipart/byteranges
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('Location')
    if (!location) return notFound('下载地址缺失')
    if (multiRanges) {
      return handleMultiRange(location, multiRanges, cacheControl)
    }
    res = await fetch(location, { headers: { 'User-Agent': 'devnotes-update-worker', ...(range ? { Range: range } : {}) } })
  }

  // 资源缺失（版本还没发布）照旧 404；鉴权/限流这类要如实报出来，否则线上只能靠猜
  if (!res.ok) {
    if (res.status === 404) return notFound(`资源不存在：${fileName}@${targetTag}`)
    return jsonResponse({ ok: false, error: await describeGithubError(res), file: fileName, tag: targetTag }, 502)
  }

  const responseHeaders = new Headers()
  const passHeaders = ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']
  for (const name of passHeaders) {
    const value = res.headers.get(name)
    if (value) responseHeaders.set(name, value)
  }
  responseHeaders.set('Cache-Control', cacheControl)
  // 允许桌面客户端跨域直接下载（file:// 与自定义协议下都能用）
  responseHeaders.set('Access-Control-Allow-Origin', '*')
  responseHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')

  return new Response(res.body, { status: res.status, headers: responseHeaders })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/' || url.pathname === '') {
      return jsonResponse({ ok: true, service: 'devnotes-update', repo: env.GITHUB_REPO })
    }

    /*
     * 诊断端点：直接报告 Token 对 GitHub 是否可读，不暴露 Token 本身。
     * 更新坏掉时先敲这个，就能区分「中转站挂了」和「Token 权限/过期」。
     */
    if (url.pathname === '/healthz') {
      const tokenConfigured = Boolean(env.GITHUB_TOKEN)
      if (!tokenConfigured) {
        return jsonResponse({ ok: false, token: 'missing' }, 500)
      }
      try {
        const res = await githubFetch(env, `${GITHUB_API}/repos/${env.GITHUB_REPO}/releases/latest`, 'application/vnd.github+json')
        if (!res.ok) {
          return jsonResponse({ ok: false, token: 'unusable', error: await describeGithubError(res) }, 502)
        }
        const data = (await res.json()) as { tag_name?: string; draft?: boolean }
        return jsonResponse({ ok: true, token: 'ok', latest: data.draft ? null : data.tag_name ?? null })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return jsonResponse({ ok: false, token: 'ok', error: `连不上 GitHub：${message}` }, 502)
      }
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, If-Range',
        },
      })
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed\n', { status: 405 })
    }

    const fileName = decodeURIComponent(url.pathname.replace(/^\//, ''))
    if (!fileName || fileName.includes('/') || !ALLOWED_FILE.test(fileName)) {
      return notFound('只提供更新清单与安装包')
    }

    /*
     * 只报「有没有」、不报具体值：Deploy 之后 Secret 生效有短暂延迟，
     * 这时靠这个端点就能区分「没配」还是「配了但还不能用」，比翻 dashboard 快。
     */
    if (!env.GITHUB_TOKEN) {
      return jsonResponse({ ok: false, error: 'GITHUB_TOKEN 未配置', hasToken: false }, 500)
    }

    try {
      return await handleAsset(request, env, fileName, tagFromFileName(fileName))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return jsonResponse({ ok: false, error: message, hasToken: true }, 502)
    }
  },
}
