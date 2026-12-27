import { randomUUID } from 'node:crypto'
import { BrowserWindow, dialog, screen, systemPreferences, type WebContents } from 'electron'
import path from 'node:path'
import { grabDisplayAtCursor, grabDisplayById } from './grab'
import {
  CAPTURE_PROTOCOL_SCHEME,
  clearCaptureProtocolSession,
  setCaptureProtocolSession,
} from './protocol'
import { deliverCapture, cancelCaptureDelivery, type CaptureDestinationDeps } from './destination'
import type {
  CaptureDestination,
  CaptureOverlaySession,
  CapturePhase,
  CaptureWindowRect,
  DisplayShot,
} from './types'

export interface CaptureSessionDeps {
  getMainWindow: () => BrowserWindow | null
  ensureMainWindow: () => BrowserWindow | null
  /* macOS 下给截图窗附加 nonactivatingPanel，使截图出现与按键交互不激活主应用、不切菜单栏 */
  applyNonActivating?: (handle: Buffer) => void
  /* macOS 下关闭系统原生窗口弹出/淡出动画（NSWindowAnimationBehaviorNone），实现零动画无感落屏 */
  disableWindowAnimation?: (handle: Buffer) => void
  /* macOS 下以 alpha=0 + 穿透鼠标提前解除隐藏态挂起，让底图先画进 IOSurface 再显屏 */
  prepareNonActivatingPanel?: (handle: Buffer) => void
  /* macOS 下绕过 Electron show()/focus() 的 activateIgnoringOtherApps，防止前台应用瞬间失焦闪阴影 */
  showNonActivatingPanel?: (handle: Buffer) => void
  /* macOS 下枚举当前屏幕可见窗口（Z 序），供框选前自动吸附窗口外框 */
  listVisibleWindows?: () => CaptureWindowRect[]
  /* 读取当前主应用皮肤（glass / macaron / tiangong-*），确保常驻预热的截图窗每次唤起都能实时同步最新主题 */
  getAppTheme?: () => 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
  /* 读取/保存「截图时隐藏当前应用主窗口」开关偏好 */
  getHideMainWindow?: () => boolean
  setHideMainWindow?: (enabled: boolean) => void
}

interface ActiveSession {
  id: string
  destination: CaptureDestination
  phase: CapturePhase
  shot: DisplayShot
  shotRev: number
  windows: CaptureWindowRect[]
  window: BrowserWindow
  loadTimer: ReturnType<typeof setTimeout>
  mainWindowHiddenByCapture: boolean
}

const OVERLAY_LOAD_TIMEOUT_MS = 10_000
const HIDE_MAIN_SETTLE_MS = 90

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class CaptureSessionController {
  private active: ActiveSession | null = null
  private overlayWindow: BrowserWindow | null = null
  private overlayLoaded = false
  private opening = false
  private togglingHideMain = false
  private quitting = false

  constructor(private readonly deps: CaptureSessionDeps) {}

  /*
   * 启动后在后台预热一个隐藏的截图遮罩窗口，避免每次按快捷键时现场新建 BrowserWindow
   * 并重新加载 React（可省去约 250~400ms 的冷启动延迟，达到 QQNT 级秒开手感）。
   */
  warmUp(): void {
    if (this.quitting) return
    if (process.platform !== 'darwin' && process.platform !== 'win32') return
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) return
    const display = screen.getPrimaryDisplay()
    this.ensureOverlayWindow(display.bounds)
  }

  setQuitting(value: boolean): void {
    this.quitting = value
    if (value) {
      this.cancel('应用退出')
      this.destroyOverlayWindow()
    }
  }

  getWindow(): BrowserWindow | null {
    const window = this.active?.window ?? this.overlayWindow
    return window && !window.isDestroyed() ? window : null
  }

  async open(destination: CaptureDestination): Promise<void> {
    if (this.opening || this.active || this.quitting) return
    this.opening = true
    try {
      if (process.platform !== 'darwin' && process.platform !== 'win32') {
        throw new Error('截图仅支持 macOS 和 Windows')
      }
      if (!await this.ensureScreenPermission()) return
      let mainWindowHiddenByCapture = false
      if (this.deps.getHideMainWindow?.()) {
        const mainWin = this.deps.getMainWindow()
        if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible()) {
          mainWin.hide()
          mainWindowHiddenByCapture = true
          // 给 WindowServer / DWM 一帧时间将主窗口从合成帧移除，避免截进底图
          await waitMs(HIDE_MAIN_SETTLE_MS)
        }
      }
      const shot = await grabDisplayAtCursor()
      const windows = this.collectDisplayWindows(shot.bounds)
      const sessionId = randomUUID()
      const window = this.ensureOverlayWindow(shot.bounds)
      window.setBounds(shot.bounds, false)
      const loadTimer = setTimeout(() => {
        this.fail(new Error('截图界面加载超时，请重试'))
      }, OVERLAY_LOAD_TIMEOUT_MS)
      this.active = {
        id: sessionId,
        destination,
        phase: 'preparing',
        shot,
        shotRev: 0,
        windows,
        window,
        loadTimer,
        mainWindowHiddenByCapture,
      }
      setCaptureProtocolSession(sessionId, [shot])
      if (process.platform === 'darwin' && this.deps.prepareNonActivatingPanel) {
        try {
          this.deps.prepareNonActivatingPanel(window.getNativeWindowHandle())
        } catch {
          /* 原生预备方法不可用时静默跳过 */
        }
      }
      if (this.overlayLoaded) {
        window.webContents.send('capture:session', this.buildOverlayPayload(this.active))
      }
    } catch (error) {
      if (!this.quitting) {
        await dialog.showMessageBox({
          type: 'error',
          message: '截图失败',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
    } finally {
      this.opening = false
    }
  }

  markReady(sender: WebContents, sessionId: string): void {
    const active = this.active
    if (!active || active.id !== sessionId || active.window.webContents !== sender) return
    if (active.phase !== 'preparing') return
    active.phase = 'selecting'
    clearTimeout(active.loadTimer)
    if (active.window.isDestroyed()) return
    // alwaysOnTop / visibleOnAllWorkspaces / nonactivating / 无动画已在建窗时一次性设好；
    // macOS 优先走原生 orderFrontRegardless + makeKeyWindow，避免 Electron show()/focus()
    // 激活主应用导致当前活跃窗口阴影闪一下。
    if (process.platform === 'darwin' && this.deps.showNonActivatingPanel) {
      try {
        this.deps.showNonActivatingPanel(active.window.getNativeWindowHandle())
        return
      } catch {
        /* 原生方法不可用时退回 Electron 标准展示路径 */
      }
    }
    active.window.show()
    active.window.focus()
    active.window.moveTop()
  }

  async commit(sender: WebContents, sessionId: string, payload: ArrayBuffer, destination?: CaptureDestination): Promise<void> {
    const active = this.active
    if (!active || active.id !== sessionId || active.window.webContents !== sender) return
    if (active.phase !== 'selecting') return
    active.phase = 'delivering'
    const png = Buffer.from(payload)
    this.teardown(active)
    try {
      await deliverCapture(png, destination ?? active.destination, this.destinationDeps())
    } catch (error) {
      if (!this.quitting) {
        await dialog.showMessageBox({
          type: 'error',
          message: '截图交付失败',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  getSessionId(): string | null {
    return this.active?.id ?? null
  }

  sendSession(sender: WebContents): void {
    const active = this.active
    if (!active || active.window.webContents !== sender || active.window.isDestroyed()) return
    // 统一走自定义协议 URL，避免与 did-finish-load 的协议地址不一致导致渲染层重复解码底图
    sender.send('capture:session', this.buildOverlayPayload(active))
  }

  /*
   * 截图界面内实时切换「隐藏当前应用主窗口」：
   * 持久化偏好，并原地隐藏/恢复主窗口后开启内容保护无闪烁重抓当前屏幕底图，
   * 让用户无需退出重截即可立刻看到干净的底层画面。
   */
  async setHideMainWindow(sender: WebContents, enabled: boolean): Promise<boolean> {
    const next = Boolean(enabled)
    this.deps.setHideMainWindow?.(next)

    const active = this.active
    if (!active || active.window.webContents !== sender || active.window.isDestroyed()) {
      return next
    }
    if (active.phase !== 'selecting' || this.togglingHideMain) {
      return next
    }

    this.togglingHideMain = true
    try {
      const mainWin = this.deps.getMainWindow()
      let changedVisibility = false

      if (next) {
        if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible()) {
          mainWin.hide()
          active.mainWindowHiddenByCapture = true
          changedVisibility = true
        }
      } else if (active.mainWindowHiddenByCapture) {
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.showInactive()
          changedVisibility = true
        }
        active.mainWindowHiddenByCapture = false
      }

      if (changedVisibility) {
        // 开启内容保护使覆盖层在系统抓帧中隐身，原地重抓底图不引起整屏闪烁
        active.window.setContentProtection(true)
        try {
          await waitMs(HIDE_MAIN_SETTLE_MS)
          if (this.active?.id !== active.id || active.window.isDestroyed()) return next
          const nextShot = await grabDisplayById(active.shot.displayId)
          if (this.active?.id !== active.id || active.window.isDestroyed()) return next
          active.shot = nextShot
          active.shotRev += 1
          active.windows = this.collectDisplayWindows(nextShot.bounds)
          setCaptureProtocolSession(active.id, [nextShot])
        } finally {
          if (!active.window.isDestroyed()) {
            active.window.setContentProtection(false)
          }
        }
      }

      if (this.active?.id === active.id && !active.window.isDestroyed()) {
        active.window.webContents.send('capture:session', this.buildOverlayPayload(active))
      }
      return next
    } finally {
      this.togglingHideMain = false
    }
  }

  private collectDisplayWindows(bounds: Electron.Rectangle): CaptureWindowRect[] {
    if (process.platform !== 'darwin' || !this.deps.listVisibleWindows) return []
    try {
      const raw = this.deps.listVisibleWindows()
      const clipped: CaptureWindowRect[] = []
      for (const item of raw) {
        const left = Math.max(0, item.x - bounds.x)
        const top = Math.max(0, item.y - bounds.y)
        const right = Math.min(bounds.width, item.x + item.width - bounds.x)
        const bottom = Math.min(bounds.height, item.y + item.height - bounds.y)
        const width = right - left
        const height = bottom - top
        if (width >= 24 && height >= 24) {
          clipped.push({
            x: Math.round(left),
            y: Math.round(top),
            width: Math.round(width),
            height: Math.round(height),
            title: item.title || '',
          })
        }
      }
      return clipped
    } catch {
      return []
    }
  }

  private buildOverlayPayload(active: ActiveSession): CaptureOverlaySession {
    const revSuffix = active.shotRev > 0 ? `?r=${active.shotRev}` : ''
    return {
      sessionId: active.id,
      displayId: active.shot.displayId,
      bounds: active.shot.bounds,
      imageWidth: active.shot.imageWidth,
      imageHeight: active.shot.imageHeight,
      shotUrl: `${CAPTURE_PROTOCOL_SCHEME}://${active.id}/${active.shot.displayId}.png${revSuffix}`,
      windows: active.windows,
      appTheme: this.deps.getAppTheme?.() ?? 'glass',
      hideMainWindow: Boolean(this.deps.getHideMainWindow?.()),
    }
  }

  cancel(reason = '用户取消', sessionId?: string): void {
    const active = this.active
    if (!active || (sessionId && active.id !== sessionId)) return
    active.phase = 'cancelled'
    this.teardown(active)
    cancelCaptureDelivery(this.destinationDeps())
  }

  private destinationDeps(): CaptureDestinationDeps {
    return {
      getMainWindow: this.deps.getMainWindow,
      ensureMainWindow: this.deps.ensureMainWindow,
    }
  }

  private teardown(active: ActiveSession, destroy = false): void {
    clearTimeout(active.loadTimer)
    clearCaptureProtocolSession(active.id)
    const shouldRestoreMain = active.mainWindowHiddenByCapture && !this.quitting
    active.mainWindowHiddenByCapture = false
    if (this.active?.id === active.id) this.active = null
    if (!active.window.isDestroyed()) {
      if (destroy || this.quitting) {
        this.destroyOverlayWindow()
      } else {
        /*
         * 隐藏并复位渲染层状态，保留常驻窗口供下次秒开：
         * 不在 hide 时来回切换 setVisibleOnAllWorkspaces，避免 macOS 整屏重合成闪烁；
         * 发送 null 会让 CaptureOverlay 立即卸载旧底图释放显存，下次只换底图即可显示。
         */
        active.window.setIgnoreMouseEvents(false)
        active.window.setContentProtection(false)
        active.window.setOpacity(0)
        active.window.hide()
        active.window.webContents.send('capture:session', null)
      }
    }
    if (shouldRestoreMain) {
      const mainWin = this.deps.getMainWindow()
      if (mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) {
        mainWin.showInactive()
      }
    }
  }

  private destroyOverlayWindow(): void {
    const window = this.overlayWindow
    this.overlayWindow = null
    this.overlayLoaded = false
    if (window && !window.isDestroyed()) {
      window.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
      window.hide()
      window.destroy()
    }
  }

  private fail(error: Error): void {
    const active = this.active
    if (!active) return
    active.phase = 'failed'
    this.teardown(active, true)
    if (!this.quitting) {
      void dialog.showMessageBox({
        type: 'error',
        message: '截图界面加载失败',
        detail: error.message,
      })
    }
  }

  private ensureOverlayWindow(bounds: Electron.Rectangle): BrowserWindow {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow
    }
    const useNonActivatingPanel = process.platform === 'darwin' && Boolean(this.deps.applyNonActivating)
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      ...(useNonActivatingPanel ? { type: 'panel' as const } : {}),
      /*
       * 必须启用 transparent，避免 macOS 将覆盖整块显示器的不透明窗口切入/切出
       * 全屏 direct-scanout 路径导致显示器和关闭瞬间整屏闪烁。
       */
      transparent: true,
      paintWhenInitiallyHidden: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      roundedCorners: false,
      acceptFirstMouse: true,
      autoHideMenuBar: true,
      useContentSize: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    })
    // nonactivatingPanel 与无动画属性必须在 show 之前绑定，避免唤起时抢焦点或播放系统缩放弹出动画
    if (process.platform === 'darwin') {
      const handle = window.getNativeWindowHandle()
      if (useNonActivatingPanel) {
        try {
          this.deps.applyNonActivating?.(handle)
        } catch {
          /* 原生组件不可用时退回普通置顶窗，不阻断截图 */
        }
      }
      try {
        this.deps.disableWindowAnimation?.(handle)
      } catch {
        /* 原生组件不可用时静默降级 */
      }
    }
    window.setAlwaysOnTop(true, 'screen-saver', 1)
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
    this.overlayWindow = window
    this.overlayLoaded = false
    this.attachOverlayWindowListeners(window)
    this.loadOverlay(window)
    return window
  }

  private attachOverlayWindowListeners(window: BrowserWindow): void {
    window.on('closed', () => {
      if (this.overlayWindow === window) {
        this.overlayWindow = null
        this.overlayLoaded = false
      }
      if (this.active?.window === window) this.cancel('遮罩窗口关闭', this.active.id)
    })
    window.webContents.on('render-process-gone', () => {
      if (this.overlayWindow === window) {
        this.overlayWindow = null
        this.overlayLoaded = false
      }
      if (this.active?.window === window) this.fail(new Error('截图渲染进程已退出'))
    })
    window.webContents.on('did-finish-load', () => {
      if (this.overlayWindow !== window || window.isDestroyed()) return
      this.overlayLoaded = true
      const active = this.active
      if (!active || active.window !== window) return
      window.webContents.send('capture:session', this.buildOverlayPayload(active))
    })
  }

  private loadOverlay(window: BrowserWindow): void {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL
    const loading = devServerUrl
      ? window.loadURL(`${devServerUrl}?capture=1`)
      : window.loadFile(path.join(__dirname, '../dist/index.html'), { search: 'capture=1' })
    void loading.catch((error) => this.fail(error instanceof Error ? error : new Error(String(error))) )
  }

  private async ensureScreenPermission(): Promise<boolean> {
    if (process.platform !== 'darwin') return true
    const status = systemPreferences.getMediaAccessStatus('screen')
    if (status === 'granted') return true
    if (status === 'denied' || status === 'restricted') {
      const locked = status === 'restricted'
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: '需要「屏幕录制」权限才能截图取字',
        detail: locked
          ? '当前系统策略限制了屏幕录制权限，无法授权。'
          : '请在系统设置 → 隐私与安全性 → 屏幕录制里勾选 devNotes，然后重试。',
        buttons: locked ? ['知道了'] : ['打开设置', '取消'],
        defaultId: 0,
        cancelId: locked ? 0 : 1,
      })
      if (!locked && response === 0) {
        const { shell } = await import('electron')
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
      }
      return false
    }
    return true
  }
}
