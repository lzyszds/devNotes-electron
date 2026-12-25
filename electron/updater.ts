import { app, autoUpdater as squirrelUpdater, BrowserWindow, ipcMain, Notification } from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { autoUpdater } from 'electron-updater'
import log from 'electron-log'

/** 推给渲染进程的更新状态，与 preload.ts 里的类型保持一致 */
export type UpdateStatus =
  | { state: 'checking'; checkedAt: number }
  | { state: 'available'; version: string; checkedAt: number }
  | { state: 'not-available'; checkedAt: number }
  | {
      state: 'downloading'
      version: string
      percent: number
      checkedAt: number
      bytesPerSecond?: number
      transferred?: number
      total?: number
    }
  | { state: 'downloaded'; version: string; checkedAt: number }
  | { state: 'error'; message: string; checkedAt: number }
  | { state: 'dev-mode'; message: string }

/** 内存中缓存最新的更新状态，方便新打开的窗口/设置面板立即读取 */
let currentUpdateStatus: UpdateStatus | null = null
let availableVersion: string | null = null
let inFlightCheck: Promise<void> | null = null

/** 同 main.ts：保持 Notification 引用，防止 macOS 上被 GC 而不弹出 */
const activeNotifications = new Set<Notification>()
function releaseNotification(n: Notification) {
  activeNotifications.delete(n)
}

function now() {
  return Date.now()
}

function checkForUpdatesOnce(): Promise<void> {
  if (inFlightCheck) return inFlightCheck

  if (!app.isPackaged) return Promise.resolve()
  const updateConfigPath = path.join(process.resourcesPath, 'app-update.yml')
  if (!existsSync(updateConfigPath)) {
    broadcast({
      state: 'error',
      message: '当前安装包缺少自动更新配置，请安装正式发布版；本地测试包不会检查更新。',
      checkedAt: now(),
    })
    return Promise.resolve()
  }
  broadcast({ state: 'checking', checkedAt: now() })
  inFlightCheck = autoUpdater
    .checkForUpdates()
    .then(() => undefined)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : '连接更新服务器失败'
      log.warn('[updater] 检查更新失败:', error)
      broadcast({ state: 'error', message, checkedAt: now() })
    })
    .finally(() => {
      inFlightCheck = null
    })

  return inFlightCheck
}

function broadcast(status: UpdateStatus) {
  currentUpdateStatus = status
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) win.webContents.send('update:status', status)
  })
}

/**
 * 更新就绪时发一条系统原生通知。
 *
 * 应用内横幅只在用户盯着本应用时可见，toast 更是几秒即逝 —— 用户切在
 * 别的窗口干活时两条都收不到。系统通知走操作系统的通知中心，常驻可回看；
 * 点击把主窗口拉到前台，配合应用内横幅完成安装。
 */
function notifyUpdateReady(version: string) {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title: 'devNotes 新版本已就绪',
    body: `v${version} 已在后台下载完成，点击返回应用即可一键安装`,
    silent: false,
  })
  activeNotifications.add(notification)
  notification.on('close', () => releaseNotification(notification))
  notification.on('failed', (_event, error) => {
    releaseNotification(notification)
    console.warn('[updater notification] 系统通知弹出失败：', error)
  })
  notification.on('click', () => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })
  notification.show()
}

export async function triggerManualUpdateCheck(): Promise<UpdateStatus | { state: 'started' }> {
  if (!app.isPackaged) {
    const devStatus: UpdateStatus = {
      state: 'dev-mode',
      message: '当前处于开发调试环境，自动更新及差量下载将在生产打包后生效。',
    }
    broadcast(devStatus)
    return devStatus
  }

  await checkForUpdatesOnce()
  // 检查结论由事件推送；IPC 只回执检查已发起，不暴露 updater 的复杂对象。
  return { state: 'started' as const }
}

/**
 * 初始化自动更新。
 *
 * 核心设计：
 * 1. 应用源码仓库是私有的，任何匿名请求 GitHub Release 都会 404，
 *    所以更新清单与安装包改由 Cloudflare Worker（cloudflare/update-worker）中转，
 *    服务端用只读 Token 换取私有 Release 资源，源码本身仍然不公开；
 * 2. 启用 Blockmap 差量更新（Differential Update），更新时仅下载发生差异的数据分块；
 * 3. 记录 electron-log 日志便于排查更新链路；
 * 4. 暴露 update-get-status IPC，避免渲染层组件迟挂载时漏掉已就绪的下载状态。
 */
export function setupAutoUpdater(options: { beforeInstall?: () => Promise<void> } = {}) {
  // 配置日志
  autoUpdater.logger = log

  /*
   * 中转站地址只写到 origin：electron-updater 会在基址后自行拼 latest-mac.yml / latest.yml，
   * 带路径时清单地址会被拼错，最终表现为「检查更新失败」。
   * 不配置时走 electron-builder.publish 默认的 GitHub provider（公开仓库场景）。
   */
  const feedUrl = (process.env.DEVNOTES_UPDATE_FEED || '').trim()
  if (feedUrl) {
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url: new URL(feedUrl).origin })
    } catch {
      log.warn('[updater] DEVNOTES_UPDATE_FEED 不是合法地址，回退到默认更新源:', feedUrl)
    }
  }

  // 确保启用差量更新下载（基于 blockmap 只拉取变动块，极大减少流量与下载耗时）
  autoUpdater.disableDifferentialDownload = false
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true

  // 读取当前缓存的更新状态
  ipcMain.handle('update-get-status', () => currentUpdateStatus)

  // 手动触发检查更新
  ipcMain.handle('update-check', async () => triggerManualUpdateCheck())

  // 立即重启并安装新版本
  let installing = false
  ipcMain.handle('update-install', () => {
    if (!app.isPackaged || installing) return
    installing = true
    void (async () => {
      /*
       * 先把代理收干净再交给 Squirrel：它关完窗口就会让 ShipIt 接手退出，
       * 到那时再停代理可能来不及，TUN 内核会以 root 身份留在后台占着端口。
       */
      try {
        await options.beforeInstall?.()
      } catch (error) {
        log.warn('[updater] 安装前清理失败:', error)
      }
      autoUpdater.quitAndInstall()
    })()
  })

  if (!app.isPackaged) return

  /*
   * Squirrel.Mac 的 quitAndInstall() 是「关掉所有窗口，全部关完才让 ShipIt 装更新并重启」，
   * 而且它不发 before-quit（Electron 文档要求在 before-quit-for-update 里做收尾）。
   * 主窗口的 close 被我们改成了「收进托盘」（quitting 为 false 时），于是窗口永远关不完：
   * 点了「立即重启安装」窗口消失、更新却不来，应用继续在后台跑。
   * 这里补一次 app.quit()：quitting 置真，窗口真正关闭，Squirrel 才能继续；
   * 代理与笔记的收尾照常走 before-quit 那条链路（见 main.ts）。
   */
  squirrelUpdater.on('before-quit-for-update', () => {
    app.quit()
  })

  // 事件监听绑定
  autoUpdater.on('checking-for-update', () => broadcast({ state: 'checking', checkedAt: now() }))

  autoUpdater.on('update-available', (info) => {
    availableVersion = info.version
    broadcast({ state: 'available', version: info.version, checkedAt: now() })
  })

  autoUpdater.on('update-not-available', () => {
    availableVersion = null
    broadcast({ state: 'not-available', checkedAt: now() })
  })

  /*
   * 下载进度节流到 1s：download-progress 每秒可能触发十几次，每次都往所有
   * 窗口广播 + 渲染层重渲，而百分比肉眼在 1s 粒度下已经完全够用。
   * 首帧与 100% 必须放行，否则进度条开头发滞、结尾停在 99%。
   */
  let lastDownloadBroadcast = 0
  autoUpdater.on('download-progress', (progress) => {
    const rounded = Math.round(progress.percent)
    const timestamp = now()
    if (rounded < 100 && timestamp - lastDownloadBroadcast < 1000) return
    lastDownloadBroadcast = timestamp
    broadcast({
      state: 'downloading',
      version: availableVersion ?? app.getVersion(),
      checkedAt: now(),
      percent: rounded,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    broadcast({ state: 'downloaded', version: info.version, checkedAt: now() })
    notifyUpdateReady(info.version)
  })

  autoUpdater.on('error', (error) => {
    log.warn('[updater] 更新过程异常:', error)
    broadcast({ state: 'error', message: error.message || '更新过程发生异常', checkedAt: now() })
  })

  // 启动 3 秒后执行一次后台静默检查
  setTimeout(() => {
    void checkForUpdatesOnce()
  }, 3000)

  /*
   * 周期性静默复查。
   *
   * 启动那一次检查的结果会缓存整个会话 —— 如果新版本发布晚于本次启动，
   * 用户会一直看着过期的「已是最新版本」，除非自己想起来手动点检查。
   * 每 4 小时复查一次，长开的应用半天内也能收到新版提醒。
   */
  const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
  setInterval(() => {
    void checkForUpdatesOnce()
  }, RECHECK_INTERVAL_MS)
}
