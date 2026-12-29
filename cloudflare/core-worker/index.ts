import { coreAssets } from '../../electron/coreAssets'

export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
    }
    const name = /^\/cores\/([\w.-]+)$/.exec(new URL(request.url).pathname)?.[1]
    if (!name || !Object.hasOwn(coreAssets, name)) return new Response(null, { status: 404 })
    const { size, sha256 } = coreAssets[name]
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Content-Length': String(size),
      'Cache-Control': 'public, max-age=31536000, immutable, no-transform',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${sha256}"`,
    }
    if (request.method === 'HEAD') return new Response(null, { headers })
    const parts = await Promise.all([0, 1].map(i => env.ASSETS.fetch(new URL(`/${sha256}.${i}`, request.url))))
    if (parts.some(part => part.status !== 200 || !part.body)) return new Response(null, { status: 502 })
    // 原生流顺序拼接，避免把整个安装包读进单个 Worker 实例的内存。
    const { readable, writable } = new FixedLengthStream(size)
    ctx.waitUntil(parts[0].body!.pipeTo(writable, { preventClose: true })
      .then(() => parts[1].body!.pipeTo(writable)))
    return new Response(readable, { headers })
  },
}
