/*
 * 移动端局域网互传客户端（直连电脑端 devNotes 的局域网互传 HTTP 服务）。
 *
 * 工作方式：
 * 1. 电脑端打开「局域网互传」后会显示局域网地址（http://<电脑IP>:<端口>）和二维码；
 * 2. 手机端输入该地址，或点「扫一扫连接」打开实时取景器扫描电脑屏幕二维码（优先使用系统原生 BarcodeDetector，
 *    自动回退 jsQR；也可从相册选二维码图片）；
 * 3. 在 Capacitor 移动端使用 CapacitorHttp 原生请求绕开 WebView 限制，结合 allowMixedContent + usesCleartextTraffic
 *    实现直连局域网 http 服务、实时查看电脑内容与上传手机图片/文件。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CapacitorHttp } from '@capacitor/core'
import jsQR from 'jsqr'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pencil,
  QrCode,
  RefreshCw,
  Send,
  Unplug,
  Upload,
} from 'lucide-react'
import { platform } from '../../platform'
import {
  BreathingEmptyState,
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  SpringSegmented,
  Textarea,
  ToolBadge,
  ToolCard,
  ToolNotice,
  ToolShell,
  ToolTag,
} from '../ui'
import { useToast } from '../ui/Toast'

const STORAGE_URL_KEY = 'mobile-lan-transfer-url'
const STORAGE_NAME_KEY = 'mobile-lan-device-name'
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

interface RemoteOutboxItem {
  kind: 'file' | 'text'
  id: string
  name?: string
  size?: number
  text?: string
  addedAt: number
  edited?: boolean
}

interface RemoteInboxItem {
  kind: 'file' | 'text'
  id: string
  name?: string
  size?: number
  mime?: string
  text?: string
  receivedAt: number
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLImageElement | ImageBitmap | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>
}

function createQrDetector(): BarcodeDetectorLike | null {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
      .BarcodeDetector
    return Ctor ? new Ctor({ formats: ['qr_code'] }) : null
  } catch {
    return null
  }
}

/**
 * 本机型号：电脑端靠 UA 认机型，但 WebView 的 UA 里就带着型号，直接取它当默认名，
 * 省得再引一个原生设备信息插件。认不出来时退到通用名。
 */
function detectDeviceModel(): string {
  const ua = navigator.userAgent || ''
  const android = /Android [\d.]+; ([^;)]+)/i.exec(ua)?.[1]
  if (android) return android.replace(/\s*Build.*$/i, '').replace(/\s*wv$/i, '').trim()
  if (/iPad/i.test(ua)) return 'iPad'
  if (/iPhone/i.test(ua)) return 'iPhone'
  return '我的手机'
}

function normalizeLanBaseUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
    if (url.username || url.password) return ''
    return url.origin
  } catch {
    return ''
  }
}

function formatSize(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

/** 统一 JSON 请求：移动端走 CapacitorHttp 原生网络栈（不触发混合内容拦截），Web 调试走 fetch */
async function lanRequestJson<T>(
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  }
  if (platform.kind === 'mobile') {
    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: options.body,
      connectTimeout: options.timeoutMs ?? 6000,
      readTimeout: options.timeoutMs ?? 6000,
    })
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`)
    }
    if (typeof res.data === 'string') {
      return JSON.parse(res.data) as T
    }
    return res.data as T
  }

  const res = await fetch(url, {
    method,
    cache: 'no-store',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

/** 从相册图片中解码二维码（优先原生 BarcodeDetector，回退 jsQR 反色+正常双向识别） */
async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片加载失败'))
      el.src = objectUrl
    })

    const detector = createQrDetector()
    if (detector) {
      try {
        const list = await detector.detect(img)
        const hit = list.find((item) => item.rawValue?.trim())?.rawValue?.trim()
        if (hit) return hit
      } catch {
        /* 原生识别异常时回退到 jsQR */
      }
    }

    const maxSide = 1400
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
    const w = Math.max(1, Math.round(img.width * scale))
    const h = Math.max(1, Math.round(img.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, w, h)
    const imageData = ctx.getImageData(0, 0, w, h)
    const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' })
    return code?.data?.trim() || null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export default function MobileLanTransferTool() {
  const { showToast } = useToast()
  const [savedUrl, setSavedUrl] = useState('')
  const [urlDraft, setUrlDraft] = useState('')
  const [deviceName, setDeviceName] = useState(detectDeviceModel)
  const [nameOpen, setNameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [tab, setTab] = useState<'from-pc' | 'to-pc'>('from-pc')
  const [outbox, setOutbox] = useState<RemoteOutboxItem[]>([])
  const [inbox, setInbox] = useState<RemoteInboxItem[]>([])
  const [textDraft, setTextDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)

  // 扫一扫取景器状态
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerError, setScannerError] = useState('')
  const [cameraReady, setCameraReady] = useState(false)

  // 轮询与发送都读这份引用：设备名改了不必重建定时器，下一次请求自然带上新名字
  const deviceNameRef = useRef(detectDeviceModel())
  const albumInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const scanTimerRef = useRef<number | null>(null)
  const scanBusyRef = useRef(false)
  const scanHandledRef = useRef(false)

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current)
      scanTimerRef.current = null
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraReady(false)
  }, [])

  /** 电脑端设备列表显示的名字；非 ASCII 不能直接进请求头，落地页那边也是先编码再发 */
  const deviceHeaders = useCallback((): Record<string, string> => {
    const name = deviceNameRef.current.trim()
    return name ? { 'X-Lan-Device': encodeURIComponent(name) } : {}
  }, [])

  const fetchRemoteState = useCallback(async (baseUrl: string, silent = true): Promise<boolean> => {
    const url = normalizeLanBaseUrl(baseUrl)
    if (!url) return false
    try {
      const data = await lanRequestJson<{
        outbox?: RemoteOutboxItem[]
        inbox?: RemoteInboxItem[]
      }>(`${url}/state`, { headers: deviceHeaders() })
      setOutbox(Array.isArray(data.outbox) ? data.outbox : [])
      setInbox(Array.isArray(data.inbox) ? data.inbox : [])
      setConnected(true)
      setErrorMsg('')
      return true
    } catch (err) {
      setConnected(false)
      if (!silent) {
        const msg = err instanceof Error ? err.message : '无法连接电脑'
        setErrorMsg(`连接失败：${msg}。请确认手机与电脑在同一 Wi-Fi，且电脑端已开启「局域网互传」。`)
      }
      return false
    }
  }, [deviceHeaders])

  // 启动时自动恢复上次连接的电脑地址
  useEffect(() => {
    let alive = true
    void platform.store.get<string>(STORAGE_URL_KEY).then((stored) => {
      if (!alive || !stored) return
      const url = normalizeLanBaseUrl(stored)
      if (!url) return
      setSavedUrl(url)
      setUrlDraft(url)
      if (url !== stored) void platform.store.set(STORAGE_URL_KEY, url)
      void fetchRemoteState(url, true)
    })
    void platform.store.get<string>(STORAGE_NAME_KEY).then((stored) => {
      if (!alive) return
      const name = stored?.trim() || detectDeviceModel()
      deviceNameRef.current = name
      setDeviceName(name)
    })
    return () => {
      alive = false
    }
  }, [fetchRemoteState])

  // 已配置电脑地址时，每 2.5 秒刷新电脑端最新内容
  useEffect(() => {
    if (!savedUrl) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchRemoteState(savedUrl, true)
      }
    }, 2500)
    return () => window.clearInterval(timer)
  }, [savedUrl, fetchRemoteState])

  const handleConnect = useCallback(
    async (rawUrl?: string) => {
      const target = rawUrl !== undefined ? rawUrl : urlDraft
      const normalized = normalizeLanBaseUrl(target)
      if (!normalized) {
        showToast('请输入电脑端显示的 IP 和端口', 'error')
        return
      }
      setConnecting(true)
      setErrorMsg('')
      try {
        const ok = await fetchRemoteState(normalized, false)
        if (ok) {
          setSavedUrl(normalized)
          setUrlDraft(normalized)
          await platform.store.set(STORAGE_URL_KEY, normalized)
          showToast('已连接到电脑局域网互传', 'success')
        }
      } finally {
        setConnecting(false)
      }
    },
    [fetchRemoteState, showToast, urlDraft],
  )

  // 打开扫一扫弹窗时拉起实时相机并周期识码
  useEffect(() => {
    if (!scannerOpen) {
      stopCamera()
      return
    }
    let cancelled = false
    scanHandledRef.current = false
    setScannerError('')
    setCameraReady(false)

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError('当前系统环境不支持实时摄像头预览，请点击下方「从相册选图」或直接粘贴链接。')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop()
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        setCameraReady(true)

        const detector = createQrDetector()
        scanTimerRef.current = window.setInterval(() => {
          if (cancelled || scanBusyRef.current || scanHandledRef.current) return
          const el = videoRef.current
          if (!el || el.readyState < 2 || !el.videoWidth || !el.videoHeight) return

          scanBusyRef.current = true
          void (async () => {
            try {
              let found: string | null = null
              if (detector) {
                try {
                  const codes = await detector.detect(el)
                  found = codes.find((c) => c.rawValue?.trim())?.rawValue?.trim() ?? null
                } catch {
                  /* 回退 jsQR */
                }
              }
              if (!found) {
                const maxSide = 720
                const scale = Math.min(1, maxSide / Math.max(el.videoWidth, el.videoHeight))
                const w = Math.max(1, Math.round(el.videoWidth * scale))
                const h = Math.max(1, Math.round(el.videoHeight * scale))
                let canvas = canvasRef.current
                if (!canvas) {
                  canvas = document.createElement('canvas')
                  canvasRef.current = canvas
                }
                canvas.width = w
                canvas.height = h
                const ctx = canvas.getContext('2d', { willReadFrequently: true })
                if (ctx) {
                  ctx.drawImage(el, 0, 0, w, h)
                  const imgData = ctx.getImageData(0, 0, w, h)
                  const res = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' })
                  found = res?.data?.trim() || null
                }
              }

              if (found && !scanHandledRef.current) {
                scanHandledRef.current = true
                stopCamera()
                setScannerOpen(false)
                setUrlDraft(found)
                void handleConnect(found)
              }
            } finally {
              scanBusyRef.current = false
            }
          })()
        }, 180)
      } catch (err) {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : '无法打开摄像头'
        setScannerError(`无法启动摄像头（${msg}）。请检查相机权限，或点下方「从相册选图」。`)
      }
    }

    void startScanner()
    return () => {
      cancelled = true
      stopCamera()
    }
  }, [scannerOpen, stopCamera, handleConnect])

  const openNameDialog = () => {
    setNameDraft(deviceName)
    setNameOpen(true)
  }

  const saveDeviceName = async () => {
    // 留空就退回手机型号：电脑端总能认出这台设备，而不是显示一个空名字
    const next = nameDraft.trim() || detectDeviceModel()
    deviceNameRef.current = next
    setDeviceName(next)
    setNameOpen(false)
    await platform.store.set(STORAGE_NAME_KEY, next)
    showToast('本机名称已更新', 'success')
  }

  const handleDisconnect = async () => {
    setSavedUrl('')
    setConnected(false)
    setOutbox([])
    setInbox([])
    setErrorMsg('')
    await platform.store.delete(STORAGE_URL_KEY)
    showToast('已断开电脑连接', 'info')
  }

  const handleAlbumQrFile = async (file: File | undefined) => {
    if (!file) return
    const decoded = await decodeQrFromImageFile(file)
    if (!decoded) {
      showToast('未识别到有效二维码，请直接用扫一扫对准屏幕或手动粘贴链接', 'error')
      return
    }
    stopCamera()
    setScannerOpen(false)
    setUrlDraft(decoded)
    await handleConnect(decoded)
  }

  const handleSendText = async () => {
    const content = textDraft.trim()
    if (!content || !savedUrl || sending) return
    setSending(true)
    try {
      await lanRequestJson(`${savedUrl}/text`, {
        method: 'POST',
        body: { text: content },
        headers: deviceHeaders(),
      })
      setTextDraft('')
      showToast('已发送到电脑', 'success')
      await fetchRemoteState(savedUrl, true)
    } catch (err) {
      showToast(err instanceof Error ? `发送失败：${err.message}` : '发送失败', 'error')
    } finally {
      setSending(false)
    }
  }

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files?.length || !savedUrl || uploading) return
    setUploading(true)
    try {
      let okCount = 0
      for (const file of Array.from(files)) {
        const res = await fetch(`${savedUrl}/upload`, {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'X-Filename': encodeURIComponent(file.name),
            ...deviceHeaders(),
          },
          body: file,
        })
        if (res.ok) okCount++
      }
      if (okCount > 0) {
        showToast(`已上传 ${okCount} 个文件到电脑`, 'success')
        await fetchRemoteState(savedUrl, true)
      } else {
        showToast('上传失败，请检查与电脑的局域网连接', 'error')
      }
    } catch (err) {
      showToast(err instanceof Error ? `上传失败：${err.message}` : '上传失败', 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleDownloadFromPc = async (id: string) => {
    if (!savedUrl) return
    const downloadUrl = `${savedUrl}/download/${id}`
    await platform.shell.openExternal(downloadUrl)
  }

  return (
    <ToolShell
      icon={ArrowUpFromLine}
      title="局域网互传"
      /* 移动端壳层顶栏已有「局域网互传」标题，隐藏 ToolShell 通用标题条避免上下叠双层顶栏 */
      showHeader={false}
      scroll={false}
    >
      {/* 隐藏的文件选择（上传到电脑）与相册二维码选图 */}
      <input
        ref={albumInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void handleAlbumQrFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => void handleUploadFiles(e.target.files)}
      />

      {!savedUrl || !connected ? (
        <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 sm:p-4">
          <ToolCard fill={false}>
            <div className="flex flex-col gap-3 p-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Link2 className="h-4 w-4 text-cobalt" />
                  <span>连接电脑端局域网互传</span>
                </div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  在电脑端打开「局域网互传」，输入电脑的 IP 和端口，或扫描二维码连接。
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <Input
                  value={urlDraft}
                  placeholder="192.168.1.100:48620"
                  onChange={(e) => setUrlDraft(e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleConnect()}
                    disabled={connecting || !urlDraft.trim()}
                  >
                    {connecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {connecting ? '连接中…' : '立即连接'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setScannerOpen(true)}
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    扫一扫连接
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-[11px] border border-line-soft bg-wash/60 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-ink-muted">本机名称（电脑端设备列表里显示）</p>
                  <p className="truncate text-[13px] font-medium text-ink">{deviceName}</p>
                </div>
                <Button size="xs" variant="outline" className="shrink-0" onClick={openNameDialog}>
                  <Pencil className="h-3.5 w-3.5" />
                  修改
                </Button>
              </div>
            </div>
          </ToolCard>

          {errorMsg && <ToolNotice tone="error">{errorMsg}</ToolNotice>}
        </div>
      ) : (
        <div className="flex h-full flex-col overflow-hidden">
          {/* 顶部方向切换 + 连接状态与操作 */}
          <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
            <SpringSegmented
              value={tab}
              onChange={(v) => setTab(v as 'from-pc' | 'to-pc')}
              options={[
                { value: 'from-pc', label: `电脑发来 (${outbox.length})` },
                { value: 'to-pc', label: `发往电脑 (${inbox.length})` },
              ]}
            />
            <div className="flex shrink-0 items-center gap-1">
              <ToolBadge tone="emerald" pulse>
                已连
              </ToolBadge>
              <Button
                size="xs"
                variant="ghost"
                onClick={openNameDialog}
                aria-label="修改本机名称"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void fetchRemoteState(savedUrl, false)}
                aria-label="刷新电脑内容"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                className="text-danger hover:text-danger"
                onClick={() => void handleDisconnect()}
                aria-label="断开连接"
              >
                <Unplug className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* 列表区 */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {tab === 'from-pc' ? (
              outbox.length === 0 ? (
                <div className="py-10">
                  <BreathingEmptyState
                    icon={ArrowDownToLine}
                    title="电脑暂未发送内容"
                    hint="在电脑端「局域网互传」发文字、图片或文件，这里会实时自动显示。"
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {outbox.map((item) => {
                    const isImg = item.kind === 'file' && IMAGE_EXT_RE.test(item.name || '')
                    const downloadUrl = `${savedUrl}/download/${item.id}`
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2 rounded-[14px] border border-line-soft bg-sheet/92 p-3"
                      >
                        {item.kind === 'text' ? (
                          <>
                            <div className="whitespace-pre-wrap break-all text-xs leading-relaxed text-ink">
                              {item.text}
                            </div>
                            <div className="flex items-center justify-between border-t border-line-soft pt-2 text-[11px] text-ink-muted">
                              <span>{formatTime(item.addedAt)}</span>
                              <CopyButton value={item.text || ''} toast="已复制到手机剪贴板" />
                            </div>
                          </>
                        ) : (
                          <>
                            {isImg && (
                              <img
                                src={downloadUrl}
                                alt={item.name}
                                className="max-h-56 w-full rounded-[9px] bg-wash object-contain"
                                loading="lazy"
                              />
                            )}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                {isImg ? (
                                  <ImageIcon className="h-4 w-4 shrink-0 text-cobalt" />
                                ) : (
                                  <FileText className="h-4 w-4 shrink-0 text-cobalt" />
                                )}
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium text-ink">
                                    {item.name}
                                  </div>
                                  <div className="text-[11px] text-ink-muted">
                                    {formatSize(item.size)} · {formatTime(item.addedAt)}
                                  </div>
                                </div>
                              </div>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => void handleDownloadFromPc(item.id)}
                              >
                                <ArrowDownToLine className="h-3.5 w-3.5" />
                                下载
                              </Button>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            ) : inbox.length === 0 ? (
              <div className="py-10">
                <BreathingEmptyState
                  icon={ArrowUpFromLine}
                  title="还没有发给电脑的内容"
                  hint="在下方输入文字或选手机图片/文件，即可秒传到电脑。"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {inbox.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-1.5 rounded-[14px] border border-line-soft bg-sheet/92 p-3"
                  >
                    {item.kind === 'text' ? (
                      <div className="whitespace-pre-wrap break-all text-xs leading-relaxed text-ink">
                        {item.text}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-xs font-medium text-ink">
                        <FileText className="h-4 w-4 shrink-0 text-cobalt" />
                        <span className="truncate">{item.name}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                      <span>{formatTime(item.receivedAt)}</span>
                      <ToolTag tone="emerald">
                        {item.kind === 'file' ? formatSize(item.size) : '已传至电脑'}
                      </ToolTag>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 底部发送栏（发文字 + 传图片/文件到电脑） */}
          <div className="flex-shrink-0 border-t border-line-soft bg-glass-strong p-2.5">
            <div className="flex items-end gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                aria-label="选择图片或文件上传"
                className="shrink-0"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
              </Button>
              <Textarea
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder="发文字给电脑…"
                rows={1}
                className="min-h-[36px] max-h-24 flex-1 resize-none py-2 text-xs"
              />
              <Button
                size="sm"
                disabled={sending || !textDraft.trim()}
                onClick={() => void handleSendText()}
                className="shrink-0"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 本机名称：默认是手机型号，改完立刻随下一次请求告诉电脑端 */}
      <Dialog open={nameOpen} onOpenChange={setNameOpen}>
        <DialogContent className="max-w-sm">
          <DialogTitle>本机名称</DialogTitle>
          <div className="mt-2 flex flex-col gap-3">
            <p className="text-xs leading-relaxed text-ink-muted">
              电脑端的设备列表会显示这个名字。留空则恢复为手机型号。
            </p>
            <Input
              value={nameDraft}
              maxLength={40}
              placeholder={detectDeviceModel()}
              aria-label="本机名称"
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                // 中文输入法用回车上屏候选词，这一下不能当成保存
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                void saveDeviceName()
              }}
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setNameOpen(false)}>
                取消
              </Button>
              <Button size="sm" onClick={() => void saveDeviceName()}>
                保存
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 扫一扫实时取景弹窗 */}
      <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
        <DialogContent className="max-w-sm">
          <DialogTitle>扫描电脑端二维码</DialogTitle>
          <div className="mt-2 flex flex-col gap-3">
            <div className="relative aspect-square w-full overflow-hidden rounded-[14px] border border-line-soft bg-ink">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
              {/* 中心扫码对准框 */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-48 w-48 rounded-[14px] border-2 border-cobalt shadow-[0_0_0_9999px_rgba(17,21,28,0.45)]" />
              </div>
              {!cameraReady && !scannerError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-ink/80 text-xs text-white">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>正在打开后置摄像头…</span>
                </div>
              )}
              {scannerError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-sheet p-4 text-center text-xs text-ink-muted">
                  <Camera className="h-6 w-6 text-faint" />
                  <span>{scannerError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => albumInputRef.current?.click()}
              >
                <ImageIcon className="h-3.5 w-3.5" />
                从相册选图
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setScannerOpen(false)}>
                取消
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </ToolShell>
  )
}
