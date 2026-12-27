import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { desktopCapturer, screen, type Display } from 'electron'
import type { DisplayShot } from './types'

const MAC_SCREENCAPTURE_TIMEOUT_MS = 10_000

/*
 * 直接从 PNG IHDR 头读取像素宽高，避免在主进程再把整张 Retina PNG 解码一遍。
 * PNG 头部布局固定：8 字节签名 + 4 字节块长 + 4 字节 "IHDR" + 4 字节宽 + 4 字节高（大端序）。
 */
function readPngDimensions(png: Buffer): { width: number; height: number } | null {
  if (png.length < 24 || png.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

function runMacScreencapture(display: Display, isPrimary: boolean, outputPath: string): Promise<void> {
  const { x, y, width, height } = display.bounds
  const args = isPrimary
    ? ['-x', '-m', '-t', 'png', outputPath]
    : ['-x', `-R${Math.round(x)},${Math.round(y)},${Math.round(width)},${Math.round(height)}`, '-t', 'png', outputPath]
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/sbin/screencapture',
      args,
      { timeout: MAC_SCREENCAPTURE_TIMEOUT_MS },
      (error) => {
        if (error) reject(error)
        else resolve()
      },
    )
  })
}

/*
 * macOS 优先走系统自带的 screencapture 静默抓屏：
 * Electron 的 desktopCapturer 在新版 macOS 上会丢失窗口与悬浮通知卡片的原生投影阴影，
 * 而 screencapture 直接截取 WindowServer 合成帧，能完整保留窗口阴影、Retina 清晰度与色彩。
 */
async function grabWithMacScreencapture(display: Display, isPrimary: boolean): Promise<DisplayShot> {
  const dir = await mkdtemp(path.join(tmpdir(), 'devnotes-grab-'))
  const file = path.join(dir, 'display.png')
  try {
    await runMacScreencapture(display, isPrimary, file)
    const png = await readFile(file)
    if (png.length === 0) throw new Error('系统抓屏返回空文件')
    const scale = display.scaleFactor || 1
    const dims = readPngDimensions(png)
    return {
      displayId: String(display.id),
      bounds: display.bounds,
      imageWidth: dims?.width ?? Math.round(display.size.width * scale),
      imageHeight: dims?.height ?? Math.round(display.size.height * scale),
      png,
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function grabWithDesktopCapturer(display: Display): Promise<DisplayShot> {
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  })
  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('没有可截取的屏幕')
  const size = source.thumbnail.getSize()
  const png = source.thumbnail.toPNG()
  if (png.length === 0) throw new Error('截图为空')
  return {
    displayId: String(display.id),
    bounds: display.bounds,
    imageWidth: size.width,
    imageHeight: size.height,
    png,
  }
}

async function grabDisplay(display: Display): Promise<DisplayShot> {
  const isPrimary = display.id === screen.getPrimaryDisplay().id
  if (process.platform === 'darwin') {
    try {
      return await grabWithMacScreencapture(display, isPrimary)
    } catch {
      /* screencapture 异常时回退到 desktopCapturer，保证截图功能仍可用 */
    }
  }
  return grabWithDesktopCapturer(display)
}

export async function grabDisplayAtCursor(): Promise<DisplayShot> {
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  return grabDisplay(display)
}

export async function grabPrimaryDisplay(): Promise<DisplayShot> {
  return grabDisplay(screen.getPrimaryDisplay())
}

export async function grabDisplayById(displayId: string): Promise<DisplayShot> {
  const matched = screen.getAllDisplays().find((item) => String(item.id) === String(displayId))
  return grabDisplay(matched ?? screen.getPrimaryDisplay())
}

/*
 * 根据显示器 ID 查询对应的 desktopCapturer 屏幕源 ID，供渲染层通过
 * getUserMedia(chromeMediaSource: 'desktop') 启动高帧率视频 / GIF 录屏。
 * thumbnailSize 设为 1×1 避免主进程生成无用的整屏缩略图，加快启动速度。
 */
export async function getDesktopSourceIdForDisplay(displayId: string): Promise<string | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 },
  })
  if (sources.length === 0) return null
  const matched = sources.find((item) => item.display_id === String(displayId)) ?? sources[0]
  return matched?.id ?? null
}

/*
 * 局部矩形抓帧：供长截图连续采样选区内容。
 * macOS 直接走 screencapture -R 仅截取选区矩形，单帧仅几十毫秒且完整保留阴影与 Retina 分辨率；
 * 其他平台回退 desktopCapturer 整屏抓取后裁剪。
 */
export async function grabScreenRect(rect: Electron.Rectangle): Promise<{
  width: number
  height: number
  png: Buffer
}> {
  const rx = Math.round(rect.x)
  const ry = Math.round(rect.y)
  const rw = Math.max(8, Math.round(rect.width))
  const rh = Math.max(8, Math.round(rect.height))

  if (process.platform === 'darwin') {
    const dir = await mkdtemp(path.join(tmpdir(), 'devnotes-scroll-'))
    const file = path.join(dir, 'frame.png')
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          '/usr/sbin/screencapture',
          ['-x', `-R${rx},${ry},${rw},${rh}`, '-t', 'png', file],
          { timeout: MAC_SCREENCAPTURE_TIMEOUT_MS },
          (error) => {
            if (error) reject(error)
            else resolve()
          },
        )
      })
      const png = await readFile(file)
      if (png.length === 0) throw new Error('长截图单帧为空')
      const dims = readPngDimensions(png)
      return {
        width: dims?.width ?? rw,
        height: dims?.height ?? rh,
        png,
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  const display = screen.getDisplayNearestPoint({ x: rx, y: ry })
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  })
  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('没有可截取的屏幕')
  const cropped = source.thumbnail.crop({
    x: Math.max(0, Math.round((rx - display.bounds.x) * scale)),
    y: Math.max(0, Math.round((ry - display.bounds.y) * scale)),
    width: Math.max(1, Math.round(rw * scale)),
    height: Math.max(1, Math.round(rh * scale)),
  })
  const size = cropped.getSize()
  return {
    width: size.width,
    height: size.height,
    png: cropped.toPNG(),
  }
}
