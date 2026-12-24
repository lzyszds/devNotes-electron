import { randomUUID } from 'node:crypto'
import { BrowserWindow, dialog, screen, systemPreferences, type WebContents } from 'electron'
import path from 'node:path'
import { grabPrimaryDisplay } from './grab'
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
  DisplayShot,
} from './types'

export interface CaptureSessionDeps {
  getMainWindow: () => BrowserWindow | null
  ensureMainWindow: () => BrowserWindow | null
}

interface ActiveSession {
  id: string
  destination: CaptureDestination
  phase: CapturePhase
  shot: DisplayShot
  window: BrowserWindow
  loadTimer: ReturnType<typeof setTimeout>
}

const OVERLAY_LOAD_TIMEOUT_MS = 10_000

export class CaptureSessionController {
  private active: ActiveSession | null = null
  private opening = false
  private quitting = false

  constructor(private readonly deps: CaptureSessionDeps) {}

  setQuitting(value: boolean): void {
    this.quitting = value
    if (value) this.cancel('应用退出')
  }

  getWindow(): BrowserWindow | null {
    const window = this.active?.window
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
      const shot = await grabPrimaryDisplay()
      const display = screen.getPrimaryDisplay()
      const sessionId = randomUUID()
      const window = this.createWindow(display.bounds)
      const loadTimer = setTimeout(() => {
        this.fail(new Error('截图界面加载超时，请重试'))
      }, OVERLAY_LOAD_TIMEOUT_MS)
      this.active = {
        id: sessionId,
        destination,
        phase: 'preparing',
        shot,
        window,
        loadTimer,
      }
      setCaptureProtocolSession(sessionId, [shot])
      this.attachWindowListeners(window, sessionId)
      this.loadOverlay(window)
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
    active.window.show()
    active.window.focus()
    active.window.setAlwaysOnTop(true, 'screen-saver', 1)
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
    sender.send('capture:session', {
      sessionId: active.id,
      displayId: active.shot.displayId,
      bounds: active.shot.bounds,
      imageWidth: active.shot.imageWidth,
      imageHeight: active.shot.imageHeight,
      shotUrl: `data:image/png;base64,${active.shot.png.toString('base64')}`,
    } satisfies CaptureOverlaySession)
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

  private teardown(active: ActiveSession): void {
    clearTimeout(active.loadTimer)
    clearCaptureProtocolSession(active.id)
    if (this.active?.id === active.id) this.active = null
    if (!active.window.isDestroyed()) {
      active.window.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
      active.window.hide()
      active.window.close()
    }
  }

  private fail(error: Error): void {
    const active = this.active
    if (!active) return
    active.phase = 'failed'
    this.teardown(active)
    if (!this.quitting) {
      void dialog.showMessageBox({
        type: 'error',
        message: '截图界面加载失败',
        detail: error.message,
      })
    }
  }

  private createWindow(bounds: Electron.Rectangle): BrowserWindow {
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      backgroundColor: '#10131d',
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
    window.setAlwaysOnTop(true, 'screen-saver', 1)
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
    return window
  }

  private attachWindowListeners(window: BrowserWindow, sessionId: string): void {
    window.on('closed', () => {
      if (this.active?.id === sessionId) this.cancel('遮罩窗口关闭', sessionId)
    })
    window.webContents.on('render-process-gone', () => {
      if (this.active?.id === sessionId) this.fail(new Error('截图渲染进程已退出'))
    })
    window.webContents.once('did-finish-load', () => {
      const active = this.active
      if (!active || active.id !== sessionId || window.isDestroyed()) return
      const payload: CaptureOverlaySession = {
        sessionId,
        displayId: active.shot.displayId,
        bounds: active.shot.bounds,
        imageWidth: active.shot.imageWidth,
        imageHeight: active.shot.imageHeight,
        shotUrl: `${CAPTURE_PROTOCOL_SCHEME}://${sessionId}/${active.shot.displayId}.png`,
      }
      window.webContents.send('capture:session', payload)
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
