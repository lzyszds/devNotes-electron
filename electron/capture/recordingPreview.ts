import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, screen, shell, type Rectangle, type WebContents } from 'electron'
import {
  clearCaptureRecordingMedia,
  getCaptureRecordingMedia,
  setCaptureRecordingMedia,
  type RecordingMediaFormat,
} from './protocol'

export interface OpenRecordingPreviewPayload {
  data: ArrayBuffer
  format: RecordingMediaFormat
  width: number
  height: number
  durationMs: number
  displayBounds?: Rectangle
}

export interface RawGifFrameTransfer {
  rgba: ArrayBuffer
  delayMs: number
}

export interface OpenRecordingPreviewGifJobPayload {
  width: number
  height: number
  durationMs: number
  frames: RawGifFrameTransfer[]
  displayBounds?: Rectangle
}

export interface RecordingPreviewMeta {
  id: string
  mediaUrl: string | null
  format: RecordingMediaFormat
  width: number
  height: number
  durationMs: number
  sizeBytes: number
  pendingGifEncoding?: boolean
  frameCount?: number
  appTheme: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
}

export interface RecordingPreviewDeps {
  getAppTheme: () => 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
  onRequestRerecord: () => void
}

interface PendingGifJob {
  id: string
  width: number
  height: number
  frames: Array<{ rgba: Uint8Array; delayMs: number }>
}

let previewWindow: BrowserWindow | null = null
let currentMeta: RecordingPreviewMeta | null = null
let currentCopiedFilePath: string | null = null
let pendingGifJob: PendingGifJob | null = null

const RECORDING_CLIPBOARD_TTL_MS = 24 * 60 * 60 * 1000

function buildRecordingFilename(ext: RecordingMediaFormat): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `录屏-${stamp}.${ext}`
}

async function pruneOldClipboardRecordings(dir: string): Promise<void> {
  try {
    const entries = await fs.promises.readdir(dir)
    const now = Date.now()
    await Promise.all(
      entries.map(async (name) => {
        const fullPath = path.join(dir, name)
        const stat = await fs.promises.stat(fullPath).catch(() => null)
        if (stat && stat.isFile() && now - stat.mtimeMs > RECORDING_CLIPBOARD_TTL_MS) {
          await fs.promises.unlink(fullPath).catch(() => undefined)
        }
      }),
    )
  } catch {
    /* 清理失败不影响复制流程 */
  }
}

/*
 * 将本地视频 / GIF 文件写入系统文件剪贴板（NSFilenamesPboardType / CF_HDROP），
 * 方便用户在微信、飞书、访达、资源管理器等应用里直接 Cmd+V / Ctrl+V 粘贴发送。
 */
function writeFileToSystemClipboard(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform === 'darwin') {
      execFile(
        '/usr/bin/osascript',
        [
          '-e',
          'on run argv',
          '-e',
          'set the clipboard to (POSIX file (item 1 of argv))',
          '-e',
          'end run',
          filePath,
        ],
        { timeout: 10_000 },
        (error) => {
          if (error) reject(error)
          else resolve()
        },
      )
      return
    }
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-Command',
          'param($p) Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; [void]$c.Add($p); [System.Windows.Forms.Clipboard]::SetFileDropList($c)',
          filePath,
        ],
        { timeout: 10_000, windowsHide: true },
        (error) => {
          if (error) reject(error)
          else resolve()
        },
      )
      return
    }
    reject(new Error('当前系统暂不支持复制视频文件到剪贴板'))
  })
}

/*
 * 创建并展示独立录屏预览与保存窗口的公共内核：
 * 使用普通桌面窗口层级（不设置 screen-saver 置顶），确保系统保存文件对话框
 * 可以作为父窗 sheet / 模态框完整显示在最上方，且不阻塞用户操作其他应用。
 */
function spawnPreviewWindow(meta: RecordingPreviewMeta, displayBounds?: Rectangle): void {
  const id = meta.id
  currentMeta = meta

  const targetDisplay = displayBounds
    ? screen.getDisplayNearestPoint({
        x: Math.round(displayBounds.x + displayBounds.width / 2),
        y: Math.round(displayBounds.y + displayBounds.height / 2),
      })
    : screen.getPrimaryDisplay()

  const workArea = targetDisplay.workArea
  const winW = Math.min(820, Math.max(560, Math.round(workArea.width * 0.62)))
  const winH = Math.min(620, Math.max(460, Math.round(workArea.height * 0.68)))
  const x = Math.round(workArea.x + (workArea.width - winW) / 2)
  const y = Math.round(workArea.y + (workArea.height - winH) / 2)

  const win = new BrowserWindow({
    x,
    y,
    width: winW,
    height: winH,
    minWidth: 520,
    minHeight: 420,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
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

  previewWindow = win

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    win.show()
    win.focus()
  })

  win.webContents.on('did-finish-load', () => {
    if (win.isDestroyed() || currentMeta?.id !== id) return
    win.webContents.send('recording-preview:data', currentMeta)
  })

  win.on('closed', () => {
    if (previewWindow === win) {
      previewWindow = null
    }
    if (currentMeta?.id === id) {
      currentMeta = null
      currentCopiedFilePath = null
      if (pendingGifJob?.id === id) pendingGifJob = null
      clearCaptureRecordingMedia(id)
    }
  })

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  if (devServerUrl) {
    void win.loadURL(`${devServerUrl}?recordingPreview=1&noSplash=1`)
  } else {
    void win.loadFile(path.join(__dirname, '../dist/index.html'), {
      search: 'recordingPreview=1&noSplash=1',
    })
  }
}

export function openRecordingPreviewWindow(
  payload: OpenRecordingPreviewPayload,
  deps: RecordingPreviewDeps,
): void {
  const buffer = Buffer.from(payload.data)
  if (buffer.length === 0) return

  closeRecordingPreviewWindow()

  const id = randomUUID()
  const mediaUrl = setCaptureRecordingMedia(id, buffer, payload.format)
  const meta: RecordingPreviewMeta = {
    id,
    mediaUrl,
    format: payload.format,
    width: Math.max(1, Math.round(payload.width)),
    height: Math.max(1, Math.round(payload.height)),
    durationMs: Math.max(0, Math.round(payload.durationMs)),
    sizeBytes: buffer.length,
    appTheme: deps.getAppTheme(),
  }
  spawnPreviewWindow(meta, payload.displayBounds)
}

/*
 * GIF 延迟编码模式：录制停止后先关闭全屏录制窗并立即打开预览小窗，
 * 原始帧暂存主进程，由预览小窗启动后领走并在独立窗口内异步编码与汇报进度。
 */
export function openRecordingPreviewGifJobWindow(
  payload: OpenRecordingPreviewGifJobPayload,
  deps: RecordingPreviewDeps,
): void {
  if (!payload.frames.length) return

  closeRecordingPreviewWindow()

  const id = randomUUID()
  pendingGifJob = {
    id,
    width: Math.max(1, Math.round(payload.width)),
    height: Math.max(1, Math.round(payload.height)),
    frames: payload.frames.map((frame) => ({
      rgba: new Uint8Array(Buffer.from(frame.rgba)),
      delayMs: frame.delayMs,
    })),
  }

  const meta: RecordingPreviewMeta = {
    id,
    mediaUrl: null,
    format: 'gif',
    width: pendingGifJob.width,
    height: pendingGifJob.height,
    durationMs: Math.max(0, Math.round(payload.durationMs)),
    sizeBytes: 0,
    pendingGifEncoding: true,
    frameCount: payload.frames.length,
    appTheme: deps.getAppTheme(),
  }
  spawnPreviewWindow(meta, payload.displayBounds)
}

export function takeRecordingPreviewGifJob(
  sender: WebContents,
  id: string,
): { width: number; height: number; frames: Array<{ rgba: Uint8Array; delayMs: number }> } | null {
  if (!isRecordingPreviewSender(sender) || !pendingGifJob || pendingGifJob.id !== id) return null
  const job = pendingGifJob
  // 领走后立即释放主进程暂存的原始 RGBA 帧内存，避免双份占用
  pendingGifJob = null
  return {
    width: job.width,
    height: job.height,
    frames: job.frames,
  }
}

export function commitRecordingPreviewMedia(
  sender: WebContents,
  payload: { id: string; data: ArrayBuffer; format: RecordingMediaFormat },
): RecordingPreviewMeta | null {
  if (!isRecordingPreviewSender(sender) || !currentMeta || currentMeta.id !== payload.id) return null
  const buffer = Buffer.from(payload.data)
  if (buffer.length === 0) return null
  const mediaUrl = setCaptureRecordingMedia(payload.id, buffer, payload.format)
  currentMeta = {
    ...currentMeta,
    mediaUrl,
    sizeBytes: buffer.length,
    pendingGifEncoding: false,
  }
  return currentMeta
}

export function isRecordingPreviewSender(sender: WebContents): boolean {
  return Boolean(previewWindow && !previewWindow.isDestroyed() && previewWindow.webContents === sender)
}

export function sendRecordingPreviewMeta(sender: WebContents): void {
  if (!isRecordingPreviewSender(sender) || !currentMeta) return
  sender.send('recording-preview:data', currentMeta)
}

export async function saveRecordingPreviewFile(
  sender: WebContents,
): Promise<{ path: string; name: string } | null> {
  if (!isRecordingPreviewSender(sender) || !previewWindow || !currentMeta) return null
  const media = getCaptureRecordingMedia(currentMeta.id)
  if (!media) return null

  const ext = media.format
  const filterMap: Record<RecordingMediaFormat, { name: string; extensions: string[] }> = {
    mp4: { name: 'MP4 视频', extensions: ['mp4'] },
    webm: { name: 'WebM 视频', extensions: ['webm'] },
    gif: { name: 'GIF 动图', extensions: ['gif'] },
  }
  const defaultPath = buildRecordingFilename(ext)

  // 传入 previewWindow 作为父窗口，使系统保存对话框以 sheet / 模态框显示在预览窗正上方
  const result = await dialog.showSaveDialog(previewWindow, {
    title: ext === 'gif' ? '保存 GIF 动图' : '保存录屏视频',
    defaultPath,
    filters: [filterMap[ext]],
  })
  if (result.canceled || !result.filePath) return null
  await fs.promises.writeFile(result.filePath, media.buffer)
  return { path: result.filePath, name: path.basename(result.filePath) }
}

export async function copyRecordingPreviewToClipboard(
  sender: WebContents,
): Promise<{ path: string; name: string } | null> {
  if (!isRecordingPreviewSender(sender) || !currentMeta) return null
  const media = getCaptureRecordingMedia(currentMeta.id)
  if (!media) return null

  const cacheDir = path.join(app.getPath('temp'), 'devnotes-recordings')
  await fs.promises.mkdir(cacheDir, { recursive: true })
  void pruneOldClipboardRecordings(cacheDir)

  let targetPath = currentCopiedFilePath
  if (!targetPath || !fs.existsSync(targetPath)) {
    targetPath = path.join(cacheDir, buildRecordingFilename(media.format))
    await fs.promises.writeFile(targetPath, media.buffer)
    currentCopiedFilePath = targetPath
  }

  await writeFileToSystemClipboard(targetPath)
  return { path: targetPath, name: path.basename(targetPath) }
}

export function revealRecordingPreviewFile(sender: WebContents, filePath: string): void {
  if (!isRecordingPreviewSender(sender) || !filePath) return
  shell.showItemInFolder(filePath)
}

export function closeRecordingPreviewWindow(): void {
  const win = previewWindow
  previewWindow = null
  if (win && !win.isDestroyed()) {
    win.destroy()
  }
  if (currentMeta) {
    clearCaptureRecordingMedia(currentMeta.id)
    currentMeta = null
    currentCopiedFilePath = null
  }
  pendingGifJob = null
}
