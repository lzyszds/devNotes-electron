/*
 * Deskflow 子系统统一入口：IPC 注册 + 状态/日志推送桥。
 *
 * 与 electron/proxy/index.ts 保持一致：main.ts 只引入 installDeskflowIpc 与 shutdownDeskflow，
 * 不把十几条 handler 直接堆进 main.ts。
 */
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type Store from 'electron-store'
import { buildDeskflowSettingsIni, buildServerTopologyConf, sanitizeScreenName } from './configBuilder'
import * as core from './core'
import * as clipboardSync from './clipboardSync'
import * as lanDeploy from './lanDeploy'
import type { DeskflowConfig, DeskflowDeployTarget, DeskflowPushEvent } from './types'

export * from './types'

export async function shutdownDeskflow(): Promise<void> {
  await lanDeploy.stopDeployServer()
  await core.shutdownDeskflow()
}

const STORE_KEY = 'deskflow:config'
const PUSH_CHANNEL = 'deskflow:push'

function loadConfig(store: Store): DeskflowConfig {
  const saved = store.get(STORE_KEY) as Partial<DeskflowConfig> | undefined
  const base = core.defaultDeskflowConfig()
  if (!saved || typeof saved !== 'object') return base
  return {
    ...base,
    ...saved,
    computerName: sanitizeScreenName(saved.computerName || base.computerName),
    port: Number(saved.port) || base.port,
    peers: Array.isArray(saved.peers) ? saved.peers : [],
    autoStartOnBoot: Boolean(saved.autoStartOnBoot),
  }
}

function saveConfig(store: Store, patch: Partial<DeskflowConfig>): DeskflowConfig {
  const prev = loadConfig(store)
  const next: DeskflowConfig = {
    ...prev,
    ...patch,
    computerName: sanitizeScreenName(patch.computerName ?? prev.computerName),
    port: Math.min(65535, Math.max(1024, Math.round(Number(patch.port ?? prev.port) || 24800))),
    peers: Array.isArray(patch.peers) ? patch.peers : prev.peers,
    autoStartOnBoot: patch.autoStartOnBoot ?? prev.autoStartOnBoot,
  }
  store.set(STORE_KEY, next)
  core.setCurrentConfig(next)
  clipboardSync.updateClipboardSyncConfig(next)
  return next
}

/**
 * 应用启动后按持久化开关自动拉起共享核心。
 *
 * 只认开关，不看上次退出时是否正在共享 —— 关机前手动停掉再开机自动恢复是常见预期。
 * 启动失败只落 lastError / 日志，不抛异常，避免拖垮主进程初始化。
 */
export function autoStartDeskflowIfEnabled(store: Store): void {
  const cfg = loadConfig(store)
  core.setCurrentConfig(cfg)
  // 若本机已安装系统常驻服务，应用启动后直接接管其状态与剪贴板补充通道，不重复拉起子进程
  core.ensureSystemServiceMonitor()
  const st = core.getRuntimeState(cfg)
  if (cfg.role === 'client' && st.service.installed) {
    return
  }
  if (!cfg.autoStartOnBoot) return
  void core.startCore(cfg).catch((err) => {
    console.error(`[deskflow] 开机自动启动共享失败：${err instanceof Error ? err.message : String(err)}`)
  })
}

export function installDeskflowIpc(
  store: Store,
  options: {
    getMainWindow: () => BrowserWindow | null
    /** 开启开机自动启动时回调，用于联动注册应用登录项 */
    onAutoStartRequested?: () => void
  },
): void {
  const initialConfig = loadConfig(store)
  core.setCurrentConfig(initialConfig)

  const broadcast = (event: DeskflowPushEvent) => {
    const win = options.getMainWindow()
    if (!win || win.isDestroyed()) return
    win.webContents.send(PUSH_CHANNEL, event)
  }

  core.subscribeState((state) => broadcast({ type: 'state', state }))
  core.subscribeLog((entry) => broadcast({ type: 'log', entry }))
  lanDeploy.setDeployConfigGetter(() => loadConfig(store))
  lanDeploy.subscribeDeployState((deploy) => broadcast({ type: 'deploy', deploy }))

  ipcMain.handle('deskflow:get-config', () => loadConfig(store))

  ipcMain.handle('deskflow:save-config', (_e, patch: Partial<DeskflowConfig>) => {
    const prev = loadConfig(store)
    const next = saveConfig(store, patch || {})
    if (next.autoStartOnBoot && !prev.autoStartOnBoot) {
      options.onAutoStartRequested?.()
    }
    broadcast({ type: 'state', state: core.getRuntimeState(next) })
    return next
  })

  ipcMain.handle('deskflow:get-state', () => {
    const cfg = loadConfig(store)
    core.setCurrentConfig(cfg)
    core.ensureSystemServiceMonitor()
    return core.getRuntimeState(cfg)
  })

  ipcMain.handle('deskflow:install-core', async (_e, force = false) => {
    return core.installCore(Boolean(force))
  })

  ipcMain.handle('deskflow:select-core-binary', async () => {
    const win = options.getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined as any, {
      title: '选择 deskflow-core 可执行文件',
      properties: ['openFile'],
      filters: process.platform === 'win32'
        ? [{ name: '可执行文件', extensions: ['exe'] }]
        : undefined,
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true as const }
    const next = saveConfig(store, { customBinaryPath: result.filePaths[0] })
    broadcast({ type: 'state', state: core.getRuntimeState(next) })
    return { canceled: false as const, path: result.filePaths[0] }
  })

  ipcMain.handle('deskflow:start', async () => {
    const cfg = loadConfig(store)
    return core.startCore(cfg)
  })

  ipcMain.handle('deskflow:stop', async () => {
    await core.stopCore({ includeSystemService: true })
    return { ok: true }
  })

  ipcMain.handle('deskflow:restart', async () => {
    const cfg = loadConfig(store)
    const st = core.getRuntimeState(cfg)
    if (cfg.role === 'client' && st.service.installed) {
      return core.installOrSyncSystemService(cfg)
    }
    await core.stopCore()
    return core.startCore(cfg)
  })

  /* 本机子机系统常驻服务（支持锁屏/登录界面与更新不断联） */
  ipcMain.handle('deskflow:service-install', async () => {
    const cfg = loadConfig(store)
    return core.installOrSyncSystemService(cfg)
  })

  ipcMain.handle('deskflow:service-uninstall', async () => {
    return core.uninstallLocalSystemService()
  })

  ipcMain.handle('deskflow:service-refresh', () => {
    const cfg = loadConfig(store)
    core.setCurrentConfig(cfg)
    return core.refreshSystemServiceState()
  })

  ipcMain.handle('deskflow:get-logs', () => core.getLogs())

  ipcMain.handle('deskflow:clear-logs', () => {
    core.clearLogs()
    return { ok: true }
  })

  ipcMain.handle('deskflow:preview-conf', () => {
    const cfg = loadConfig(store)
    const ini = buildDeskflowSettingsIni(cfg, {
      serverTopologyConfPath: core.serverTopologyConfPath(),
      tlsCertPath: core.tlsCertPath(),
    })
    const topo = buildServerTopologyConf(cfg)
    return `# === Deskflow.conf ===\n${ini.trimEnd()}\n\n# === deskflow-server.conf ===\n${topo.trimEnd()}\n`
  })

  ipcMain.handle('deskflow:open-permission', async (_e, kind: 'accessibility' | 'input-monitoring') => {
    await core.openPermissionSettings(kind)
    return { ok: true }
  })

  ipcMain.handle('deskflow:scan-peers', () => {
    core.triggerDiscoveryScan()
    return core.getRuntimeState(loadConfig(store))
  })

  ipcMain.handle('deskflow:stop-discovery', () => {
    core.stopDiscovery()
    return { ok: true }
  })

  ipcMain.handle('deskflow:dismiss-pending-client', (_e, name: string) => {
    core.dismissPendingClient(String(name || ''))
    return { ok: true }
  })

  /* 子机局域网一键部署（主机缓存安装包 + 本地 HTTP 分发） */
  ipcMain.handle('deskflow:deploy-state', () => lanDeploy.getDeployState())

  ipcMain.handle('deskflow:deploy-cache-pkg', (_e, target: DeskflowDeployTarget, force = false) => {
    return lanDeploy.cacheDeployPackage(target, Boolean(force))
  })

  ipcMain.handle('deskflow:deploy-start-server', () => lanDeploy.startDeployServer())

  ipcMain.handle('deskflow:deploy-stop-server', async () => {
    await lanDeploy.stopDeployServer()
    return { ok: true }
  })
}
