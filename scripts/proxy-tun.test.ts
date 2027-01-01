import { expect, test } from 'bun:test'
import type Store from 'electron-store'
import { createTunManager, isTunSupportedPlatform } from '../electron/proxy/tun'
import { buildProxyTrayItems } from '../electron/proxy/tray'
import { activeProfile, DEFAULT_TUN } from '../electron/proxy/store'

function setup(running: boolean, enabled = false) {
  const data = new Map<string, unknown>([
    ['proxy-profiles', [{ id: 'main', tun: { ...DEFAULT_TUN, enabled } }]],
  ])
  const store = {
    get: (key: string) => structuredClone(data.get(key)),
    set: (key: string, value: unknown) => data.set(key, value),
  } as unknown as Store
  const calls: string[] = []
  const hooks = {
    isRunning: () => running,
    isBusy: () => false,
    async prepareTun() { calls.push('prepare') },
    async reloadCore() { calls.push('reload') },
    async restoreCore() { calls.push('restore') },
  }
  return { tun: createTunManager(store, hooks), profile: () => activeProfile(store)!, hooks, calls }
}

test.skipIf(!isTunSupportedPlatform())('停机时预选和取消 TUN 只写配置，托盘按偏好切换', async () => {
  const { tun, calls, profile } = setup(false)
  await tun.setTunEnabled(true)
  expect(profile().tun.enabled).toBe(true)
  let next: boolean | undefined
  const items = buildProxyTrayItems({ deps: {
    getRuntimeState: () => ({ running: false, tunActive: false }),
    getConfigSummary: () => ({ profiles: [profile()], activeProfileId: 'main' }),
    setTunEnabled: (on: boolean) => { next = on },
  } } as Parameters<typeof buildProxyTrayItems>[0])
  const item = items.find((item) => item.label === '增强模式')!
  expect(item.checked).toBe(true)
  ;(item.click as () => void)()
  expect(next).toBe(false)
  await tun.setTunEnabled(next!)
  expect(profile().tun.enabled).toBe(false)
  expect(calls).toEqual([])
})

test.skipIf(!isTunSupportedPlatform())('运行时只为开启 TUN 做授权准备，每次有效切换重载一次', async () => {
  const { tun, profile, calls } = setup(true)
  await tun.setTunEnabled(true)
  await tun.setTunEnabled(true)
  expect(profile().tun.enabled).toBe(true)
  await tun.setTunEnabled(false)
  expect(profile().tun.enabled).toBe(false)
  expect(calls).toEqual(['prepare', 'reload', 'reload'])
})

test('代理正在启停时拒绝切换，不覆盖偏好', async () => {
  const { tun, profile, hooks, calls } = setup(false, true)
  hooks.isBusy = () => true
  await expect(tun.setTunEnabled(false)).rejects.toThrow('代理正在切换')
  expect(profile().tun.enabled).toBe(true)
  expect(calls).toEqual([])
})

test('关闭 TUN 失败回滚，不改动原有配置', async () => {
  const { tun, profile, hooks } = setup(true, true)
  hooks.reloadCore = async () => { throw new Error('配置校验失败') }
  await expect(tun.setTunEnabled(false)).rejects.toThrow('配置校验失败')
  expect(profile().tun).toEqual({ ...DEFAULT_TUN, enabled: true })
})

test('运行中换进程失败时先回滚 TUN 再恢复原服务', async () => {
  const { tun, profile, hooks, calls } = setup(true, true)
  hooks.reloadCore = async () => {
    hooks.isRunning = () => false
    throw new Error('换进程失败')
  }
  hooks.restoreCore = async () => { calls.push(`restore:${profile().tun.enabled}`) }
  await expect(tun.setTunEnabled(false)).rejects.toThrow('换进程失败')
  expect(calls).toEqual(['restore:true'])
})

test.skipIf(!isTunSupportedPlatform())('授权期间代理已停止时不再重载', async () => {
  const { tun, profile, hooks, calls } = setup(true)
  hooks.prepareTun = async () => { hooks.isRunning = () => false }
  await expect(tun.setTunEnabled(true)).rejects.toThrow('代理状态已改变')
  expect(calls).toEqual([])
  expect(profile().tun.enabled).toBe(false)
})
