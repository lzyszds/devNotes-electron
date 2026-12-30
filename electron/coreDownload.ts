import { createHash } from 'node:crypto'
import { createWriteStream, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

export const CORE_BASE_URL = 'https://update.lzyszds.cn/cores/'

export async function downloadReleaseAsset(
  asset: { name: string; size: number; sha256: string },
  destination: string,
  fetchAsset: (url: string, init: RequestInit) => Promise<Response>,
  onProgress: (pct: number, stage: string) => void,
  onFailure: (message: string) => void,
): Promise<void> {
  if (!asset.sha256 || !asset.size) throw new Error(`当前内核包尚未提供：${asset.name}`)
  const url = CORE_BASE_URL + asset.name
  const source = new URL(url).hostname
  let lastError = ''
  for (let attempt = 1; attempt <= 2; attempt++) {
    onProgress(0, `${attempt === 1 ? '正在连接' : '正在重试'} ${source}…`)
    const controller = new AbortController()
    const { signal } = controller
    const idle = setTimeout(() => controller.abort(new Error('15 秒未收到数据')), 15_000)
    const deadline = setTimeout(() => controller.abort(new Error('下载超时')), 300_000)
    try {
      const response = await fetchAsset(url, { signal, credentials: 'omit', cache: 'no-store', redirect: 'error' })
      if (response.status !== 200 || !response.body) throw new Error(`HTTP ${response.status}`)
      if (response.headers.get('content-type')?.includes('text/html')) throw new Error('下载源返回了网页')
      const hash = createHash('sha256')
      let received = 0
      let lastProgress = 0
      const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>)
      await pipeline(body, async function* (chunks) {
        for await (const chunk of chunks) {
          idle.refresh()
          received += chunk.length
          if (received > asset.size) throw new Error('安装包超过预期大小')
          hash.update(chunk)
          const now = Date.now()
          if (now - lastProgress >= 200 || received === asset.size) {
            lastProgress = now
            onProgress(Math.floor(received / asset.size * 85), `${source} · ${(received / 1048576).toFixed(1)} / ${(asset.size / 1048576).toFixed(1)} MB`)
          }
          yield chunk
        }
      }, createWriteStream(destination), { signal })
      if (received !== asset.size) throw new Error('安装包下载不完整')
      if (hash.digest('hex') !== asset.sha256) throw new Error('安装包 SHA-256 校验失败')
      return
    } catch (err) {
      const reason = signal.aborted ? signal.reason : err
      controller.abort()
      rmSync(destination, { force: true })
      lastError = `${source}：${reason instanceof Error ? reason.message : String(reason)}`
      onFailure(lastError)
    } finally {
      clearTimeout(idle)
      clearTimeout(deadline)
    }
  }
  throw new Error(`${asset.name} 下载失败，请检查网络。${lastError}`)
}
