import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../electron/clipboardHistory.ts', import.meta.url), 'utf8')
const code = stripTypeScriptTypes(source).replace(/^import .*$/gm, '').replace(/^export /gm, '')

function watch(changeCount) {
  let tick
  const entries = []
  const clipboard = { readText: async () => '', read: async () => [] }
  const nativeImage = { createFromBuffer: (png) => ({ isEmpty: () => false, toPNG: () => png }) }
  const context = { Buffer, clipboard, nativeImage, createHash, fileURLToPath, setInterval(cb) { tick = cb } }
  const start = vm.runInNewContext(code + '\nstartClipboardWatch', context)
  start((entry, png) => entries.push({ entry, png }), 700, changeCount)
  return { clipboard, entries, tick: async () => { tick(); await new Promise(setImmediate) } }
}

test('未变更的大图只读取一次，PNG 直接交给落盘流程', async () => {
  let revision = 0
  const { clipboard, tick, entries } = watch(() => revision)
  let reads = 0
  clipboard.read = async () => {
    reads++
    return [{ types: ['image/png'], getType: async () => new Blob(['png-data']) }]
  }
  await tick()
  await tick()
  assert.equal(reads, 1)
  assert.equal(entries[0].png.toString(), 'png-data')
  assert.equal(entries[0].entry.imageDataUrl, undefined)
  revision++
  await tick()
  assert.equal(reads, 2)
  assert.equal(entries.length, 1)
})

test('读取失败时重试，变更后不丢新内容，长文本按完整字符截断', async () => {
  let revision = 0
  const { clipboard, tick, entries } = watch(() => revision)
  clipboard.readText = async () => { throw new Error('busy') }
  await tick()
  clipboard.readText = async () => '文'.repeat(20000)
  await tick()
  assert.equal(entries[0].entry.text, '文'.repeat(3333))
  assert.equal(entries[0].entry.truncated, true)
  clipboard.readText = async () => 'next'
  revision++
  await tick()
  assert.equal(entries[1].entry.text, 'next')
})

test('无原生计数器时仍按原周期采集并去重', async () => {
  const { clipboard, tick, entries } = watch()
  clipboard.readText = async () => 'first'
  await tick()
  await tick()
  clipboard.readText = async () => 'second'
  await tick()
  assert.deepEqual(entries.map(({ entry }) => entry.text), ['first', 'second'])
})
