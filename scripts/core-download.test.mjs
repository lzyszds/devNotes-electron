import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { downloadReleaseAsset } from '../electron/coreDownload.ts'

const bytes = Buffer.from('test archive')
const asset = { name: 'test.zip', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }

function destination(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'deskflow-download-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, asset.name)
}

test('没有 Content-Length 也按收到的字节更新进度', async (t) => {
  const file = destination(t)
  const progress = []
  let finish
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 6))
      finish = () => {
        controller.enqueue(bytes.subarray(6))
        controller.close()
      }
    },
  })
  await downloadReleaseAsset(asset, file, async () => new Response(stream), (pct) => {
    progress.push(pct)
    if (pct > 0 && pct < 85) finish()
  }, assert.fail)
  assert.deepEqual(progress, [0, 42, 85])
  assert.deepEqual(readFileSync(file), bytes)
})

test('断流后取消请求并清除半包，只重试自有下载域名', async (t) => {
  const file = destination(t)
  const timeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => timeout(fn, ms === 15000 ? 50 : ms, ...args))
  const attempts = []
  const warnings = []
  await downloadReleaseAsset(asset, file, async (url, { signal }) => {
    attempts.push({ url, signal })
    if (attempts.length === 1) {
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, 2)) } }))
    }
    assert.equal(existsSync(file), false)
    return new Response(bytes)
  }, () => {}, (message) => warnings.push(message))
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].url, 'https://update.lzyszds.cn/cores/test.zip')
  assert.equal(attempts[0].url, attempts[1].url)
  assert.equal(attempts[0].signal.aborted, true)
  assert.match(warnings[0], /未收到数据/)
  assert.deepEqual(readFileSync(file), bytes)
})

test('错误页、截断和等长损坏包都不能进入安装，重试失败后清理文件', async (t) => {
  const file = destination(t)
  for (const [reply, reason] of [
    [() => new Response(null, { status: 503 }), /503/],
    [() => new Response('html', { headers: { 'Content-Type': 'text/html' } }), /网页/],
    [() => new Response(bytes.subarray(0, 3)), /不完整/],
    [() => new Response(Buffer.alloc(bytes.length)), /校验失败/],
  ]) {
    const warnings = []
    await assert.rejects(downloadReleaseAsset(asset, file, async () => reply(), () => {}, (msg) => warnings.push(msg)), reason)
    assert.equal(warnings.length, 2)
    assert.equal(existsSync(file), false)
  }
})
