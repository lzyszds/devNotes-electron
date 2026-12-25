import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { captureMacRegion, releaseMacNativeResult } from '../electron/macRegionCapture.ts'

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1])

function fakeLaunch(behavior) {
  const calls = []
  const launch = (exe, args, options) => {
    calls.push({ exe, args, options })
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => child.emit('close', 2)
    setTimeout(() => {
      const output = options?.env?.DEVNOTES_CAPTURE_OUTPUT
      if (behavior === 'error') {
        child.emit('error', new Error('spawn ENOENT'))
        return
      }
      if (behavior === 'ok' && output) writeFileSync(output, PNG)
      if (behavior === 'not-png' && output) writeFileSync(output, 'not png')
      if (behavior === 'fail-with-stderr') child.stderr.emit('data', Buffer.from('未能读取桌面画面'))
      const code = behavior === 'ok' || behavior === 'not-png' ? 0 : behavior === 'cancel' ? 2 : 1
      child.emit('close', code)
    }, 0)
    return child
  }
  return { launch, calls }
}

test('原生框选成功后读取结果并清理临时目录', async () => {
  const { launch, calls } = fakeLaunch('ok')
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', launch)
  assert.equal(outcome.status, 'ok')
  assert.deepEqual(outcome.result.image, PNG)
  assert.equal(existsSync(outcome.result.directory), true)
  assert.equal(calls[0].args[0], '--output')
  assert.match(calls[0].args[1], /selection\.png$/)
  assert.equal(calls[0].args[2], '--radius')
  assert.equal(calls[0].args[4], '--shadow')
  assert.equal(calls[0].options.env.DEVNOTES_CAPTURE_RADIUS, '0')
  assert.equal(calls[0].options.env.DEVNOTES_CAPTURE_SHADOW, '0')
  await releaseMacNativeResult(outcome.result)
  assert.equal(existsSync(outcome.result.directory), false)
})

test('圆角和阴影选项传给原生助手', async () => {
  const { launch, calls } = fakeLaunch('ok')
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', launch, { cornerRadius: 12, shadow: true })
  assert.equal(outcome.status, 'ok')
  assert.equal(calls[0].args[3], '12')
  assert.equal(calls[0].args[5], '1')
  assert.equal(calls[0].options.env.DEVNOTES_CAPTURE_RADIUS, '12')
  assert.equal(calls[0].options.env.DEVNOTES_CAPTURE_SHADOW, '1')
  await releaseMacNativeResult(outcome.result)
})

test('Esc 取消返回 cancelled，不留下临时目录', async () => {
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', fakeLaunch('cancel').launch)
  assert.deepEqual(outcome, { status: 'cancelled' })
})

test('助手失败返回 failed 并带上 stderr 原因', async () => {
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', fakeLaunch('fail-with-stderr').launch)
  assert.equal(outcome.status, 'failed')
  assert.match(outcome.reason, /未能读取桌面画面/)
})

test('写出的不是 PNG：返回 failed 而不是把坏图交给主进程', async () => {
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', fakeLaunch('not-png').launch)
  assert.equal(outcome.status, 'failed')
  assert.match(outcome.reason, /不是 PNG/)
})

test('启动失败返回 failed，不抛错', async () => {
  const outcome = await captureMacRegion(undefined, '/tmp/devnotes-capture', fakeLaunch('error').launch)
  assert.equal(outcome.status, 'failed')
})

test('中止后的旧结果不交付', async () => {
  const controller = new AbortController()
  const running = captureMacRegion(controller.signal, '/tmp/devnotes-capture', fakeLaunch('ok').launch)
  controller.abort()
  const outcome = await running
  assert.equal(outcome.status, 'failed')
})

test('没有助手路径时返回 failed', async () => {
  assert.equal((await captureMacRegion(undefined, null)).status, 'failed')
})

test('提前中止不会启动系统截图', async () => {
  const controller = new AbortController()
  controller.abort()
  const outcome = await captureMacRegion(controller.signal, '/tmp/devnotes-capture', () => assert.fail('should not launch'))
  assert.equal(outcome.status, 'failed')
})
