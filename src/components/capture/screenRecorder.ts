/*
 * 屏幕选区录制引擎：统一支持「视频（MP4 / WebM）」与「GIF 动图」两种格式。
 * - 视频模式：desktopCapturer 屏幕流 → 离屏 Canvas 按选区精准裁剪 → MediaRecorder 实时编码，
 *   优先选用 Chromium 原生 MP4 (H.264)，不支持时自动回退 WebM (VP9 / VP8)。
 * - GIF 模式：同源屏幕流 → 离屏缩放 Canvas 按设定帧率采样帧 → 停止后异步分片走纯 TS GifEncoder 编码，
 *   录制阶段零掉帧，编码阶段平滑汇报进度。
 */
import type { Selection } from './geometry'
import { GifEncoder } from './gifEncoder'

export type RecordFormat = 'video' | 'gif'
export type RecordQuality = '480p' | '720p' | 'original'
export type OutputMediaFormat = 'mp4' | 'webm' | 'gif'

export interface RecordingResult {
  blob: Blob
  url: string
  format: OutputMediaFormat
  width: number
  height: number
  durationMs: number
  sizeBytes: number
  frameCount?: number
}

export interface RawGifFramePayload {
  rgba: ArrayBuffer
  delayMs: number
}

export interface RawGifCapture {
  width: number
  height: number
  durationMs: number
  frames: RawGifFramePayload[]
}

export interface StartRecordingOptions {
  sourceId: string
  displayBounds: { x: number; y: number; width: number; height: number }
  selection: Selection
  format: RecordFormat
  quality: RecordQuality
  fps: number
  onEncodingProgress?: (progress: number) => void
  onAutoStop?: (reason: string) => void
}

interface CapturedGifFrame {
  rgba: Uint8ClampedArray
  delayMs: number
}

const GIF_MAX_DURATION_MS = 60_000

const QUALITY_BOUNDS: Record<RecordQuality, { longEdge: number; shortEdge: number; maxBitrate: number; minBitrate: number } | null> = {
  '480p': { longEdge: 854, shortEdge: 480, minBitrate: 1_500_000, maxBitrate: 4_000_000 },
  '720p': { longEdge: 1280, shortEdge: 720, minBitrate: 3_000_000, maxBitrate: 8_000_000 },
  original: null,
}
const VIDEO_MIME_CANDIDATES: Array<{ mime: string; format: 'mp4' | 'webm' }> = [
  { mime: 'video/mp4;codecs=avc1.42E01E', format: 'mp4' },
  { mime: 'video/mp4;codecs=avc1', format: 'mp4' },
  { mime: 'video/mp4', format: 'mp4' },
  { mime: 'video/webm;codecs=vp9', format: 'webm' },
  { mime: 'video/webm;codecs=vp8', format: 'webm' },
  { mime: 'video/webm', format: 'webm' },
]

function pickVideoMime(): { mime: string; format: 'mp4' | 'webm' } {
  for (const item of VIDEO_MIME_CANDIDATES) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(item.mime)) {
      return item
    }
  }
  return { mime: 'video/webm', format: 'webm' }
}

function makeEven(n: number): number {
  const rounded = Math.max(2, Math.round(n))
  return rounded % 2 === 0 ? rounded : rounded - 1
}

export class ScreenRegionRecorder {
  private stream: MediaStream | null = null
  private videoEl: HTMLVideoElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private outputFormat: OutputMediaFormat = 'mp4'

  private format: RecordFormat = 'video'
  private quality: RecordQuality = '720p'
  private fps = 30
  private cropX = 0
  private cropY = 0
  private cropW = 2
  private cropH = 2
  private outW = 2
  private outH = 2

  private drawRafId: number | null = null
  private gifTimerId: ReturnType<typeof setInterval> | null = null
  private gifFrames: CapturedGifFrame[] = []
  private lastGifFrameAt = 0
  private lastGifFrameMerged = false

  private startedAt = 0
  private pausedAt = 0
  private accumulatedPauseMs = 0
  private paused = false
  private stopped = false

  private onEncodingProgress?: (progress: number) => void
  private onAutoStop?: (reason: string) => void

  async start(options: StartRecordingOptions): Promise<void> {
    this.format = options.format
    this.quality = options.quality
    this.fps = options.fps
    this.onEncodingProgress = options.onEncodingProgress
    this.onAutoStop = options.onAutoStop
    this.stopped = false
    this.paused = false
    this.accumulatedPauseMs = 0
    this.chunks = []
    this.gifFrames = []

    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const maxW = Math.round(options.displayBounds.width * dpr)
    const maxH = Math.round(options.displayBounds.height * dpr)

    // Electron desktopCapturer 约束格式需使用 mandatory 字段
    const constraints = {
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: options.sourceId,
          minWidth: 320,
          maxWidth: Math.max(1920, maxW),
          minHeight: 240,
          maxHeight: Math.max(1080, maxH),
          maxFrameRate: Math.max(30, options.fps),
        },
      },
    } as unknown as MediaStreamConstraints

    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    this.stream = stream

    const video = document.createElement('video')
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    this.videoEl = video

    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup()
        resolve()
      }
      const onError = () => {
        cleanup()
        reject(new Error('屏幕视频流初始化失败'))
      }
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onLoaded)
        video.removeEventListener('error', onError)
      }
      video.addEventListener('loadedmetadata', onLoaded)
      video.addEventListener('error', onError)
      void video.play().catch(onError)
    })

    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      this.dispose()
      throw new Error('无法获取有效的屏幕画面尺寸')
    }

    const scaleX = video.videoWidth / Math.max(1, options.displayBounds.width)
    const scaleY = video.videoHeight / Math.max(1, options.displayBounds.height)

    this.cropX = Math.max(0, Math.round(options.selection.x * scaleX))
    this.cropY = Math.max(0, Math.round(options.selection.y * scaleY))
    this.cropW = Math.min(video.videoWidth - this.cropX, Math.max(2, Math.round(options.selection.w * scaleX)))
    this.cropH = Math.min(video.videoHeight - this.cropY, Math.max(2, Math.round(options.selection.h * scaleY)))

    const bounds = QUALITY_BOUNDS[options.quality]
    if (bounds) {
      const longSide = Math.max(this.cropW, this.cropH)
      const shortSide = Math.min(this.cropW, this.cropH)
      // 只做等比缩小不放大，横屏与竖屏均按对应长短边上限钳制
      const scale = Math.min(1, bounds.longEdge / longSide, bounds.shortEdge / shortSide)
      this.outW = makeEven(this.cropW * scale)
      this.outH = makeEven(this.cropH * scale)
    } else {
      // 原图模式保留完整物理像素分辨率（仅对齐偶数满足编码器要求）
      this.outW = makeEven(this.cropW)
      this.outH = makeEven(this.cropH)
    }
    if (options.format === 'gif') {
      this.outputFormat = 'gif'
    }

    const canvas = document.createElement('canvas')
    canvas.width = this.outW
    canvas.height = this.outH
    const ctx = canvas.getContext('2d', { willReadFrequently: options.format === 'gif' })
    if (!ctx) {
      this.dispose()
      throw new Error('无法创建录制画布')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    this.canvas = canvas
    this.ctx = ctx

    // 先绘制首帧，避免 MediaRecorder 开头出现黑帧
    this.drawCurrentFrame()
    this.startedAt = performance.now()

    if (options.format === 'video') {
      this.startVideoRecorder()
    } else {
      this.startGifSampler()
    }
  }

  private drawCurrentFrame(): void {
    if (!this.ctx || !this.videoEl || this.videoEl.readyState < 2) return
    this.ctx.drawImage(
      this.videoEl,
      this.cropX,
      this.cropY,
      this.cropW,
      this.cropH,
      0,
      0,
      this.outW,
      this.outH,
    )
  }

  private startVideoRecorder(): void {
    if (!this.canvas) return
    const { mime, format } = pickVideoMime()
    this.outputFormat = format

    const stream = this.canvas.captureStream(this.fps)
    // 按画面像素面积与清晰度档位动态估算码率
    const pixels = this.outW * this.outH
    const bounds = QUALITY_BOUNDS[this.quality]
    const minBitrate = bounds?.minBitrate ?? 5_000_000
    const maxBitrate = bounds?.maxBitrate ?? 16_000_000
    const bitrate = Math.min(maxBitrate, Math.max(minBitrate, Math.round(pixels * this.fps * 0.18)))

    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: bitrate,
      })
    } catch {
      recorder = new MediaRecorder(stream)
    }
    this.recorder = recorder
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data)
      }
    }
    recorder.start(250)

    const tick = () => {
      if (this.stopped) return
      if (!this.paused) {
        this.drawCurrentFrame()
      }
      this.drawRafId = requestAnimationFrame(tick)
    }
    this.drawRafId = requestAnimationFrame(tick)
  }

  private startGifSampler(): void {
    const intervalMs = Math.max(40, Math.round(1000 / Math.max(1, this.fps)))
    this.lastGifFrameAt = performance.now()
    this.lastGifFrameMerged = false

    const captureOne = () => {
      if (this.stopped || this.paused || !this.ctx) return
      const now = performance.now()
      const elapsed = this.getElapsedMs()
      if (elapsed >= GIF_MAX_DURATION_MS) {
        this.onAutoStop?.('已达到 GIF 最长 60 秒录制限制，自动结束')
        return
      }
      this.drawCurrentFrame()
      const imgData = this.ctx.getImageData(0, 0, this.outW, this.outH)
      const data = imgData.data
      const deltaMs = this.gifFrames.length === 0 ? intervalMs : Math.max(20, now - this.lastGifFrameAt)

      // 若当前帧与上一帧画面几乎完全静止，把本次间隔累加进上一帧的展示时长，省体积又提速
      if (this.gifFrames.length > 0) {
        const prev = this.gifFrames[this.gifFrames.length - 1]
        const prevRgba = prev.rgba
        let identical = true
        for (let i = 0; i < data.length; i += 64) {
          if (
            Math.abs(data[i] - prevRgba[i]) > 2
            || Math.abs(data[i + 1] - prevRgba[i + 1]) > 2
            || Math.abs(data[i + 2] - prevRgba[i + 2]) > 2
          ) {
            identical = false
            break
          }
        }
        const baseDelay = this.lastGifFrameMerged ? prev.delayMs : 0
        prev.delayMs = Math.min(60_000, baseDelay + deltaMs)
        if (identical) {
          this.lastGifFrameMerged = true
          this.lastGifFrameAt = now
          return
        }
      }

      this.gifFrames.push({
        rgba: new Uint8ClampedArray(data),
        delayMs: intervalMs,
      })
      this.lastGifFrameMerged = false
      this.lastGifFrameAt = now
    }

    // 立即采首帧，随后按固定帧率定时采样
    captureOne()
    this.gifTimerId = setInterval(captureOne, intervalMs)
  }

  pause(): void {
    if (this.stopped || this.paused) return
    this.paused = true
    this.pausedAt = performance.now()
    if (this.recorder && this.recorder.state === 'recording') {
      try {
        this.recorder.pause()
      } catch {
        /* 部分编码器不支持 pause 时靠停止重绘 canvas 兜底 */
      }
    }
  }

  resume(): void {
    if (this.stopped || !this.paused) return
    this.accumulatedPauseMs += performance.now() - this.pausedAt
    this.paused = false
    this.lastGifFrameAt = performance.now()
    if (this.recorder && this.recorder.state === 'paused') {
      try {
        this.recorder.resume()
      } catch {
        /* 忽略不支持 resume 的实现差异 */
      }
    }
  }

  getElapsedMs(): number {
    if (this.startedAt === 0) return 0
    const now = this.paused ? this.pausedAt : performance.now()
    return Math.max(0, Math.round(now - this.startedAt - this.accumulatedPauseMs))
  }

  getFrameCount(): number {
    return this.gifFrames.length
  }

  /*
   * 立即停止 GIF 采样并释放屏幕流，把原始 RGBA 帧原样交出，
   * 让耗时的 GIF 编码移交到独立预览小窗口里执行，不阻塞全屏录制遮罩。
   */
  stopRawGif(): RawGifCapture {
    if (this.stopped) {
      throw new Error('录制已结束')
    }
    const durationMs = Math.max(100, this.getElapsedMs())
    this.stopped = true

    if (this.drawRafId !== null) {
      cancelAnimationFrame(this.drawRafId)
      this.drawRafId = null
    }
    if (this.gifTimerId !== null) {
      clearInterval(this.gifTimerId)
      this.gifTimerId = null
    }

    const frames = this.gifFrames
    this.gifFrames = []
    this.releaseMedia()

    if (frames.length === 0) {
      throw new Error('未采集到任何 GIF 画面帧')
    }

    return {
      width: this.outW,
      height: this.outH,
      durationMs,
      frames: frames.map((frame) => ({
        rgba: frame.rgba.buffer as ArrayBuffer,
        delayMs: frame.delayMs,
      })),
    }
  }

  async stop(): Promise<RecordingResult> {
    if (this.stopped) {
      throw new Error('录制已结束')
    }
    const durationMs = Math.max(100, this.getElapsedMs())
    this.stopped = true

    if (this.drawRafId !== null) {
      cancelAnimationFrame(this.drawRafId)
      this.drawRafId = null
    }
    if (this.gifTimerId !== null) {
      clearInterval(this.gifTimerId)
      this.gifTimerId = null
    }

    if (this.format === 'video') {
      const blob = await this.finishVideoBlob()
      this.releaseMedia()
      return {
        blob,
        url: URL.createObjectURL(blob),
        format: this.outputFormat,
        width: this.outW,
        height: this.outH,
        durationMs,
        sizeBytes: blob.size,
      }
    }

    // GIF 模式：先释放屏幕流（立即熄灭系统录屏指示灯），再异步分片编码
    const frames = this.gifFrames
    this.gifFrames = []
    this.releaseMedia()

    if (frames.length === 0) {
      throw new Error('未采集到任何 GIF 画面帧')
    }

    const encoder = new GifEncoder(this.outW, this.outH)
    for (let i = 0; i < frames.length; i += 1) {
      encoder.addFrame(frames[i].rgba, frames[i].delayMs)
      if (i % 2 === 1 || i === frames.length - 1) {
        this.onEncodingProgress?.((i + 1) / frames.length)
        // 每编码 2 帧让出一次主线程，确保编码进度条与取消按钮保持响应
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
    }

    const bytes = encoder.finish()
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'image/gif' })
    return {
      blob,
      url: URL.createObjectURL(blob),
      format: 'gif',
      width: this.outW,
      height: this.outH,
      durationMs,
      sizeBytes: blob.size,
      frameCount: frames.length,
    }
  }

  private finishVideoBlob(): Promise<Blob> {
    const recorder = this.recorder
    if (!recorder || recorder.state === 'inactive') {
      const type = this.outputFormat === 'mp4' ? 'video/mp4' : 'video/webm'
      return Promise.resolve(new Blob(this.chunks, { type }))
    }
    return new Promise<Blob>((resolve) => {
      const finalize = () => {
        const type = recorder.mimeType || (this.outputFormat === 'mp4' ? 'video/mp4' : 'video/webm')
        resolve(new Blob(this.chunks, { type }))
      }
      recorder.onstop = finalize
      try {
        recorder.stop()
      } catch {
        finalize()
      }
    })
  }

  private releaseMedia(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop()
        } catch {
          /* ignore */
        }
      }
      this.stream = null
    }
    if (this.videoEl) {
      this.videoEl.pause()
      this.videoEl.srcObject = null
      this.videoEl = null
    }
    this.recorder = null
    this.canvas = null
    this.ctx = null
  }

  dispose(): void {
    this.stopped = true
    if (this.drawRafId !== null) {
      cancelAnimationFrame(this.drawRafId)
      this.drawRafId = null
    }
    if (this.gifTimerId !== null) {
      clearInterval(this.gifTimerId)
      this.gifTimerId = null
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop()
      } catch {
        /* ignore */
      }
    }
    this.chunks = []
    this.gifFrames = []
    this.releaseMedia()
  }
}
