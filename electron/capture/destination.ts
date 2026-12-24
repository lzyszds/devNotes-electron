import { BrowserWindow } from 'electron'
import { copyImageToClipboard } from '../pasteToApp'
import { mainLog } from '../debugLog'
import type { CaptureDestination } from './types'

let pendingCapture: string | null = null
let captureListenerReady = false

export interface CaptureDestinationDeps {
  getMainWindow: () => BrowserWindow | null
  ensureMainWindow: () => BrowserWindow | null
}

function toDataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString('base64')}`
}

function raiseMainWindow(mainWindow: BrowserWindow): void {
  mainWindow.setAlwaysOnTop(true, 'screen-saver')
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  mainWindow.setAlwaysOnTop(false)
}

export async function deliverCapture(
  png: Buffer,
  destination: CaptureDestination,
  deps: CaptureDestinationDeps,
): Promise<void> {
  if (destination === 'screenshot') {
    const ok = await copyImageToClipboard(toDataUrl(png))
    if (!ok) throw new Error('截图写入剪贴板失败')
    return
  }

  let mainWindow = deps.getMainWindow()
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingCapture = toDataUrl(png)
    mainWindow = deps.ensureMainWindow()
  } else {
    raiseMainWindow(mainWindow)
  }
  if (!mainWindow || mainWindow.isDestroyed()) return

  const dataUrl = pendingCapture ?? toDataUrl(png)
  if (captureListenerReady) {
    pendingCapture = null
    mainLog('[capture] 推送识别请求（渲染层已就绪），字节数', Math.round(dataUrl.length / 1024), 'KB')
    mainWindow.webContents.send('capture:ocr-request', dataUrl)
  } else {
    pendingCapture = dataUrl
    mainLog('[capture] 渲染层未就绪，暂存待补推，字节数', Math.round(dataUrl.length / 1024), 'KB')
  }
}

export function cancelCaptureDelivery(deps: CaptureDestinationDeps): void {
  pendingCapture = null
  const mainWindow = deps.getMainWindow()
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('capture:cancelled')
}

export function markCaptureRendererLoading(): void {
  captureListenerReady = false
}

export function markCaptureRendererReady(mainWindow: BrowserWindow): void {
  captureListenerReady = true
  const dataUrl = pendingCapture
  pendingCapture = null
  if (!dataUrl || mainWindow.isDestroyed()) return
  mainLog('[capture] 渲染层已就绪，补推暂存截图，字节数', Math.round(dataUrl.length / 1024), 'KB')
  mainWindow.webContents.send('capture:ocr-request', dataUrl)
}
