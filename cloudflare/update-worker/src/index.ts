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

/** 从安装包文件名解析出发布 tag：devNotes-2.3.4.dmg → v2.3.4 */
function tagFromFileName(fileName: string): string | null {
  const match = /-(\d+\.\d+\.\d+(?:-[\w.]+)?)\.(?:dmg|zip|exe|blockmap|7z)$/i.exec(fileName)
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
let assetsCache: { tag: string; assets: CachedAsset[]; at: number } | null = null

async function resolveAssets(env: Env, tag: string): Promise<CachedAsset[]> {
  if (assetsCache && assetsCache.tag === tag && Date.now() - assetsCache.at < LATEST_TAG_TTL_MS) {
    return assetsCache.assets
  }
  const res = await githubFetch(env, `${GITHUB_API}/repos/${env.GITHUB_REPO}/releases/tags/${tag}`, 'application/vnd.github+json')
  if (!res.ok) {
    throw new Error(await describeGithubError(res))
  }
  const data = (await res.json()) as { assets?: CachedAsset[] }
  const assets = (data.assets ?? []).filter(
    (a) => typeof a?.id === 'number' && typeof a?.name === 'string',
  )
  assetsCache = { tag, assets, at: Date.now() }
  return assets
}

async function handleAsset(request: Request, env: Env, fileName: string, tag: string | null) {
  const targetTag = tag ?? (await resolveLatestTag(env))
  if (!targetTag) return notFound('未找到可用的发布版本')

  // 在 Release 资产里按文件名找到对应资产 id（清单与安装包都走这里）
  const assets = await resolveAssets(env, targetTag)
  const asset = assets.find((a) => a.name === fileName)
  if (!asset) return notFound(`资源不存在：${fileName}@${targetTag}`)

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
  if (range) headers.Range = range
  const ifRange = request.headers.get('If-Range')
  if (ifRange) headers['If-Range'] = ifRange

  let res = await fetch(assetUrl, { headers, redirect: 'manual' })

  // 302：按 Location 重新发起同样的请求，保留 Range，才能拿到 206 而不是整包
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('Location')
    if (!location) return notFound('下载地址缺失')
    res = await fetch(location, { headers: { 'User-Agent': 'devnotes-update-worker', ...(range ? { Range: range } : {}) } })
  }

  // 资源缺失（版本还没发布）照旧 404；鉴权/限流这类要如实报出来，否则线上只能靠猜
  if (!res.ok) {
    if (res.status === 404) return notFound(`资源不存在：${fileName}@${targetTag}`)
    return jsonResponse({ ok: false, error: await describeGithubError(res), file: fileName, tag: targetTag }, 502)
  }

  /*
   * 缓存策略：两份清单用途不同，跟随 installer 的是 latest.yml / latest-mac.yml，
   * 带版本号的安装包 / blockmap 永不变化，可以长缓存。
   * 清单短缓存 60 秒，避免用户卡在旧清单上迟迟看不到新版本。
   */
  const isManifest = /^latest(-mac)?(-[\w-]+)?\.ya?ml$/i.test(fileName)
  const cacheControl = isManifest ? 'public, max-age=60' : 'public, max-age=31536000, immutable'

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
