/*
 * 键鼠共享子系统统一入口：IPC 注册 + 状态/日志/通知推送桥。
 *
 * 兼容策略（按重构方案第 5 节）：
 * - 新版对等协议全部走 coordinator / discovery / peerLink；
 * - 旧版 IPC 通道（service-install / service-refresh / deploy-* / dismiss-pending-client）保留一个版本，
 *   返回「已弃用」提示避免旧渲染代码报错，下个版本删除；service-uninstall 保留用于一键卸载旧服务。
 */
import { dialog, ipcMain, Notification, shell, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import type Store from 'electron-store'
import * as coordinator from './coordinator'
import * as core from './core'
import * as discovery from './discovery'
import type {
  DeskflowConfig,
  DeskflowPairedDevice,
  DeskflowPushEvent,
} from './types'

export * from './types'
export { DEFAULT_TOGGLE_SHORTCUT } from './coordinator'

export async function shutdownDeskflow(): Promise<void> {
  await coordinator.shutdownCoordinator()
}

export async function toggleDeskflowHost(): Promise<{ ok: boolean; error?: string }> {
  const res = await coordinator.toggleHost()
  return { ok: res.ok, error: res.error }
}

const PUSH_CHANNEL = 'deskflow:push'

/** 应用启动后初始化发现与控制通道（不再等用户打开键鼠共享页面） */
export function autoStartDeskflowIfEnabled(_store: Store): void {
  // initCoordinator 已在 installDeskflowIpc 中随主进程启动，这里保留空实现以兼容 main.ts 调用点
}

export function installDeskflowIpc(
  store: Store,
  options: {
    getMainWindow: () => BrowserWindow | null
    /** 开启开机自动启动时回调，用于联动注册应用登录项 */
    onAutoStartRequested?: () => void
  },
): void {
  const broadcast = (event: DeskflowPushEvent) => {
    const win = options.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(PUSH_CHANNEL, event)
    }
    // 窗口未聚焦或收进托盘时，配对请求与抢占通知也通过系统通知提醒用户
    if (event.type === 'notice' && (!win || win.isDestroyed() || !win.isFocused())) {
      try {
        if (Notification.isSupported()) {
          new Notification({ title: 'devNotes 键鼠共享', body: event.message }).show()
        }
      } catch {
        /* ignore */
      }
    }
  }

  coordinator.subscribeEvents(broadcast)
  coordinator.initCoordinator(store)

  /* ---------------- 新版对等模型 IPC ---------------- */

  ipcMain.handle('deskflow:get-config', () => coordinator.loadConfig())

  ipcMain.handle('deskflow:save-config', (_e, patch: Partial<DeskflowConfig>) => {
    const prev = coordinator.loadConfig()
    const next = coordinator.saveConfig(patch || {})
    if (next.autoStartOnBoot && !prev.autoStartOnBoot) {
      options.onAutoStartRequested?.()
    }
    return next
  })

  ipcMain.handle('deskflow:get-state', () => coordinator.getRuntimeState())

  ipcMain.handle('deskflow:install-core', async (_e, force = false) => {
    return core.installCore(Boolean(force), async (license, file) => {
      let detail = '安装包附带 GNU GPL 第 2 版许可协议。请选择是否同意并继续安装。'
      while (true) {
        const win = options.getMainWindow()
        if (!win || win.isDestroyed()) return false
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          message: 'Deskflow 软件许可协议',
          detail,
          buttons: ['同意并安装', '查看协议', '取消'],
          defaultId: 2,
          cancelId: 2,
        })
        if (response !== 1) return response === 0
        writeFileSync(file, license, 'utf8')
        const error = await shell.openPath(file)
        if (error) detail = `无法打开许可协议：${error}`
      }
    })
  })

  ipcMain.handle('deskflow:select-core-binary', async () => {
    const win = options.getMainWindow()
    if (!win || win.isDestroyed()) return { canceled: true as const }
    const mac = process.platform === 'darwin'
    const result = await dialog.showOpenDialog(win, {
      title: mac ? '选择 Deskflow.app 或 deskflow-core' : '选择 deskflow-core 可执行文件',
      message: mac ? '选择已安装的 Deskflow.app，或直接选择 deskflow-core。' : undefined,
      defaultPath: mac ? '/Applications' : undefined,
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Deskflow 核心', extensions: ['exe'] }] : undefined,
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true as const }
    const binary = core.validateSelectedCore(result.filePaths[0])
    coordinator.saveConfig({ customBinaryPath: binary })
    core.setLastCoreError('')
    return { canceled: false as const, path: binary }
  })

  ipcMain.handle('deskflow:claim-host', () => coordinator.claimHost())
  ipcMain.handle('deskflow:release-host', () => coordinator.releaseHost())
  ipcMain.handle('deskflow:toggle-host', () => coordinator.toggleHost())

  ipcMain.handle('deskflow:pair-peer', (_e, peerId: string) =>
    coordinator.pairDiscoveredPeer(String(peerId || '')),
  )

  ipcMain.handle('deskflow:pair-by-ip', (_e, ip: string) =>
    coordinator.pairByIp(String(ip || '')),
  )

  ipcMain.handle('deskflow:respond-pair', (_e, requestId: string, accept: boolean) =>
    coordinator.respondPairRequest(String(requestId || ''), Boolean(accept)),
  )

  ipcMain.handle(
    'deskflow:update-paired-device',
    (
      _e,
      deviceId: string,
      patch: Partial<Pick<DeskflowPairedDevice, 'direction' | 'modifierPreset' | 'modifierMap'>>,
    ) => coordinator.updatePairedDevice(String(deviceId || ''), patch || {}),
  )

  ipcMain.handle('deskflow:unpair-device', (_e, deviceId: string) =>
    coordinator.unpairDevice(String(deviceId || '')),
  )

  ipcMain.handle('deskflow:dismiss-legacy-pending', (_e, name: string) =>
    coordinator.dismissLegacyPending(String(name || '')),
  )

  ipcMain.handle('deskflow:scan-peers', () => {
    discovery.triggerDiscoveryScan()
    // 同步触发 /24 子网 TCP 24801 兜底探测，绕过禁 UDP 广播 / 禁 mDNS 的办公网路由器
    void discovery.scanSubnetTcp()
    return coordinator.getRuntimeState()
  })

  ipcMain.handle('deskflow:setup-firewall', () => coordinator.setupWindowsFirewall())

  ipcMain.handle('deskflow:uninstall-legacy-service', () => coordinator.uninstallLegacyService())

  ipcMain.handle('deskflow:get-logs', () => core.getLogs())

  ipcMain.handle('deskflow:clear-logs', () => {
    core.clearLogs()
    return { ok: true }
  })

  ipcMain.handle('deskflow:preview-conf', () => coordinator.previewConf())

  ipcMain.handle('deskflow:open-permission', async (_e, kind: 'accessibility' | 'input-monitoring') => {
    await core.openPermissionSettings(kind)
    return { ok: true }
  })

  /* ---------------- 兼容期保留的旧版 IPC（下个版本移除） ---------------- */

  const deprecatedResp = () => ({ ok: false, deprecated: true, error: '该接口已弃用，请使用新版对等键鼠共享' })

  ipcMain.handle('deskflow:start', () => coordinator.claimHost())
  ipcMain.handle('deskflow:stop', () => coordinator.releaseHost())
  ipcMain.handle('deskflow:restart', async () => {
    await coordinator.releaseHost()
    return coordinator.claimHost()
  })
  ipcMain.handle('deskflow:stop-discovery', () => ({ ok: true, deprecated: true }))
  ipcMain.handle('deskflow:dismiss-pending-client', deprecatedResp)
  ipcMain.handle('deskflow:service-install', deprecatedResp)
  ipcMain.handle('deskflow:service-uninstall', () => coordinator.uninstallLegacyService())
  ipcMain.handle('deskflow:service-refresh', () => coordinator.getRuntimeState())
  ipcMain.handle('deskflow:deploy-state', deprecatedResp)
  ipcMain.handle('deskflow:deploy-cache-pkg', deprecatedResp)
  ipcMain.handle('deskflow:deploy-start-server', deprecatedResp)
  ipcMain.handle('deskflow:deploy-stop-server', deprecatedResp)
}
