import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createTrayMenuCapture } from '../electron/capture/trayMenu.ts'

function setup(isDown) {
  const calls = []
  const menu = new EventEmitter()
  const capture = createTrayMenuCapture({
    setContextMenu: (next) => calls.push(next),
    isDestroyed: () => false,
    closeContextMenu: () => {
      calls.push('close')
      menu.emit('menu-will-close')
    },
  }, isDown)
  capture.install(menu)
  return { calls, menu, capture }
}

test('普通截图不关菜单，菜单截图先抓底图再释放鼠标，只应用最新一次托盘刷新', async () => {
  const { calls, menu, capture } = setup()
  await capture.capture(async () => calls.push('normal'))
  menu.emit('menu-will-show')
  const replacement = new EventEmitter()
  capture.install(new EventEmitter())
  capture.install(replacement)
  const shot = capture.capture(async () => {
    await Promise.resolve()
    calls.push('frame')
  })
  await capture.capture(() => assert.fail('重复触发'))
  await shot
  assert.deepEqual(calls, [menu, 'normal', 'frame', 'close', replacement])
})

test('抓取期间手动关闭再打开同一菜单，不误关新菜单', async () => {
  const { calls, menu, capture } = setup()
  menu.emit('menu-will-show')
  await capture.capture(async () => {
    menu.emit('menu-will-close')
    menu.emit('menu-will-show')
  })
  assert.deepEqual(calls, [menu])
})

test('截图失败后释放菜单，允许下次截图', async () => {
  const { calls, menu, capture } = setup()
  menu.emit('menu-will-show')
  await assert.rejects(capture.capture(async () => { throw new Error('grab failed') }), /grab failed/)
  await capture.capture(async () => calls.push('retry'))
  assert.deepEqual(calls, [menu, 'close', 'retry'])
})

test('菜单内只响应已配置的截图组合键，按住不重复，关闭或暂停后不再检查', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let held = 7
  let checks = 0
  const { menu, calls, capture } = setup((key, flags) => {
    checks++
    return key === held && flags === (key === 7 ? 0xa0000 : 0x120000)
  })
  const bindings = [
    { accelerator: 'Alt+Shift+X', action: () => calls.push('screenshot') },
    { accelerator: 'Command+Shift+4', action: () => calls.push('translate') },
  ]
  capture.setShortcuts(bindings)
  t.mock.timers.tick(50)
  assert.equal(checks, 0)
  menu.emit('menu-will-show')
  t.mock.timers.tick(50)
  held = -1
  t.mock.timers.tick(25)
  held = 7
  t.mock.timers.tick(100)
  held = 21
  t.mock.timers.tick(100)
  assert.deepEqual(calls, [menu, 'screenshot', 'translate'])
  capture.setShortcuts([])
  const paused = checks
  t.mock.timers.tick(50)
  assert.equal(checks, paused)
  capture.setShortcuts(bindings)
  menu.emit('menu-will-close')
  const closed = checks
  t.mock.timers.tick(50)
  assert.equal(checks, closed)
})
