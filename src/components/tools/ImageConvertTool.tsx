import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  FileImage,
  FileWarning,
  Link2,
  Link2Off,
  Loader2,
  MoveHorizontal,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  Button,
  CopyImageButton,
  CopyMorphButton,
  CountUp,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  LiquidDropzone,
  Slider,
  SpringSegmented,
  ToolBadge,
  ToolNotice,
  ToolShell,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'
import { useToolDirty } from '../../utils/toolDirtyBus'
import { ICO_SIZES, canvasToIco } from '../../utils/icoEncoder'
import { blobToDataUrl, bundleZip, downloadBlob, type BundleEntry } from '../../utils/zipBundle'
import {
  FORMATS,
  canvasToBlob,
  encodeUnderTarget,
  fitToLongEdge,
  formatBytes,
  loadImage,
  type FormatValue,
  type Size,
} from '../../utils/imageConvertCore'
import ImageBatchPanel from './ImageBatchPanel'

/** 顶部的单张 / 批量切换 */
const MODE_OPTIONS: { value: 'single' | 'batch'; label: string }[] = [
  { value: 'single', label: '单张' },
  { value: 'batch', label: '批量' },
]

/** 多倍图导出的倍率。1x/2x 覆盖普通与视网膜屏，3x 给部分安卓 */
const MULTI_SCALES = [1, 2, 3] as const

/** 常用尺寸预设。长边取值，手机竖图与横图都能对上；over 为真时只缩小不放大 */
interface SizePreset {
  label: string
  long: number
  over?: boolean
}

const SIZE_PRESETS: SizePreset[] = [
  { label: '原尺寸', long: 0 },
  { label: '80%', long: 0 },
  { label: '1920', long: 1920, over: true },
  { label: '1280', long: 1280, over: true },
  { label: '1080', long: 1080, over: true },
  { label: '750', long: 750, over: true },
  { label: '512', long: 512, over: true },
]

interface SourceImage {
  file: File
  /** 原图的 object URL */
  url: string
  width: number
  height: number
  size: number
  /** SVG 是矢量的，放大导出不会糊 */
  isVector?: boolean
}

interface ResultImage {
  blob: Blob
  url: string
  width: number
  height: number
  size: number
  /** 实际使用的画质，指定目标体积时会被自动降低 */
  quality: number
}

export default function ImageConvertTool() {
  const [source, setSource] = useState<SourceImage | null>(null)
  const [format, setFormat] = useState<FormatValue>('webp')
  const [quality, setQuality] = useState(90)
  const [width, setWidth] = useState(0)
  const [height, setHeight] = useState(0)
  const [lockRatio, setLockRatio] = useState(true)
  const [bgColor, setBgColor] = useState('#ffffff')
  const [targetKb, setTargetKb] = useState('')
  const [result, setResult] = useState<ResultImage | null>(null)
  const [converting, setConverting] = useState(false)
  /** 导出 ICO / 多倍图 / zip 期间为真，用来禁用按钮防重复点击 */
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const [comparePct, setComparePct] = useState(50)
  const draggingCompareRef = useRef(false)
  const compareBoxRef = useRef<HTMLDivElement>(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

  // 载入源图后标记脏状态，避免切页时被回收丢图
  useToolDirty('image-convert', !!source)

  const activeFormat = useMemo(
    () => FORMATS.find((item) => item.value === format) ?? FORMATS[0],
    [format],
  )

  // 当前环境编得动哪些格式（Chromium 三种全支持，个别 WebView 可能缺 WebP）
  const encodable = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    return FORMATS.filter((item) => canvas.toDataURL(item.mime).startsWith(`data:${item.mime}`)).map(
      (item) => item.value,
    )
  }, [])

  const formatOptions = useMemo(
    () =>
      FORMATS.filter((item) => encodable.includes(item.value)).map((item) => ({
        value: item.value,
        label: item.label,
      })),
    [encodable],
  )

  // 选中的格式万一编不了，退回到第一个可用格式
  useEffect(() => {
    if (encodable.length && !encodable.includes(format)) setFormat(encodable[0])
  }, [encodable, format])

  // object URL 用完要还回去：url 变化或组件卸载时释放上一张
  useEffect(() => {
    const url = source?.url
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [source?.url])

  useEffect(() => {
    const url = result?.url
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [result?.url])

  const applyFile = useCallback(
    async (file: File) => {
      // SVG 常常没有 MIME（拖拽进来的尤其如此），按扩展名兜一层
      const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)
      if (!file.type.startsWith('image/') && !isSvg) {
        showToast('只能处理图片文件', 'error')
        return
      }
      const url = URL.createObjectURL(file)
      try {
        const img = await loadImage(url)
        const naturalWidth = img.naturalWidth || 1024
        const naturalHeight = img.naturalHeight || 1024
        setSource({
          file,
          url,
          width: naturalWidth,
          height: naturalHeight,
          size: file.size,
          isVector: isSvg,
        })
        setTargetKb('')
        setWidth(naturalWidth)
        setHeight(naturalHeight)
        setComparePct(50)
        setError('')
      } catch {
        URL.revokeObjectURL(url)
        setError(
          isSvg
            ? '这个 SVG 解析失败：可能引用了外部图片/字体，或文件里没有合法的 SVG 根节点'
            : '这张图解码失败，换一个文件试试',
        )
      }
    },
    [showToast],
  )

  // 支持 Ctrl/⌘ + V 直接粘贴剪贴板里的图
  useEffect(() => {
    if (mode !== 'single') return
    const onPaste = (event: ClipboardEvent) => {
      const item = Array.from(event.clipboardData?.items ?? []).find((entry) =>
        entry.type.startsWith('image/'),
      )
      const file = item?.getAsFile()
      if (!file) return
      event.preventDefault()
      void applyFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [applyFile, mode])

  const targetWidth = source ? Math.max(1, Math.round(width || source.width)) : 0
  const targetHeight = source ? Math.max(1, Math.round(height || source.height)) : 0

  const setSize = (nextW: number, nextH: number) => {
    setWidth(Math.max(1, Math.round(nextW)))
    setHeight(Math.max(1, Math.round(nextH)))
  }

  const changeWidth = (value: number) => {
    if (!source) return
    if (!lockRatio) {
      setWidth(Math.max(1, Math.round(value)))
      return
    }
    const nextW = Math.max(1, Math.round(value))
    setSize(nextW, (nextW * source.height) / source.width)
  }

  const changeHeight = (value: number) => {
    if (!source) return
    if (!lockRatio) {
      setHeight(Math.max(1, Math.round(value)))
      return
    }
    const nextH = Math.max(1, Math.round(value))
    setSize((nextH * source.width) / source.height, nextH)
  }

  const applyScale = (percent: number) => {
    if (!source) return
    setSize((source.width * percent) / 100, (source.height * percent) / 100)
  }

  const applyPreset = (preset: SizePreset) => {
    if (!source) return
    const origin: Size = { width: source.width, height: source.height }
    if (preset.label === '原尺寸') return setSize(origin.width, origin.height)
    if (preset.label === '80%') return applyScale(80)
    const fitted = fitToLongEdge(origin, preset.long)
    const isShrinking = fitted.width < origin.width || fitted.height < origin.height
    if (preset.over && !isShrinking) return setSize(origin.width, origin.height)
    setSize(fitted.width, fitted.height)
  }

  /** 当前尺寸命中了哪个预设（依赖 targetWidth/targetHeight，切预设后高亮才会同步） */
  const activePreset = useMemo(() => {
    if (!source) return ''
    const same = (w: number, h: number) => w === targetWidth && h === targetHeight
    if (same(source.width, source.height)) return '原尺寸'
    if (same(Math.round(source.width * 0.8), Math.round(source.height * 0.8))) return '80%'
    return (
      SIZE_PRESETS.find((preset) => {
        if (!preset.over) return false
        const fitted = fitToLongEdge({ width: source.width, height: source.height }, preset.long)
        const isShrinking = fitted.width < source.width || fitted.height < source.height
        return isShrinking && same(fitted.width, fitted.height)
      })?.label ?? ''
    )
  }, [source, targetWidth, targetHeight])

  /* ---------------- 转换：尺寸 / 画质 / 格式一变就重算 ---------------- */
  useEffect(() => {
    if (!source) {
      setResult(null)
      return
    }
    let cancelled = false
    const delay = 160
    const timer = window.setTimeout(async () => {
      setConverting(true)
      try {
        const img = await loadImage(source.url)
        const w = Math.max(1, Math.round(targetWidth))
        const h = Math.max(1, Math.round(targetHeight))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('当前环境拿不到画布')
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        if (!activeFormat.alpha) {
          ctx.fillStyle = bgColor
          ctx.fillRect(0, 0, w, h)
        }
        ctx.drawImage(img, 0, 0, w, h)

        const wantedKb = Number(targetKb)
        let blob: Blob
        let usedQuality = quality
        if (activeFormat.lossy && wantedKb > 0) {
          const hit = await encodeUnderTarget(canvas, activeFormat.mime, wantedKb * 1024, quality)
          blob = hit.blob
          usedQuality = hit.quality
        } else {
          blob = await canvasToBlob(canvas, activeFormat.mime, activeFormat.lossy ? quality / 100 : undefined)
        }

        if (cancelled) return
        setResult({
          blob,
          url: URL.createObjectURL(blob),
          width: canvas.width,
          height: canvas.height,
          size: blob.size,
          quality: usedQuality,
        })
        setError('')
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '转换失败')
      } finally {
        if (!cancelled) setConverting(false)
      }
    }, delay)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [source, format, quality, targetWidth, targetHeight, bgColor, targetKb, activeFormat])

  const clearSource = () => {
    setSource(null)
    setResult(null)
    setError('')
    if (inputRef.current) inputRef.current.value = ''
  }

  const resetParams = () => {
    setQuality(90)
    setBgColor('#ffffff')
    setTargetKb('')
    if (source) setSize(source.width, source.height)
  }

  const download = () => {
    if (!result || !source) return
    const name = source.file.name.replace(/\.[^.]+$/, '') || 'image'
    const link = document.createElement('a')
    link.href = result.url
    link.download = `${name}.${activeFormat.ext}`
    link.click()
    showToast(`已导出 ${name}.${activeFormat.ext}`)
  }

  const copyImage = async () => {
    if (!result) return
    try {
      const img = await loadImage(result.url)
      const canvas = document.createElement('canvas')
      canvas.width = result.width
      canvas.height = result.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('当前环境拿不到画布')
      ctx.drawImage(img, 0, 0)
      const png = await canvasToBlob(canvas, 'image/png')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      showToast('已复制转换后的图片（PNG）')
    } catch {
      showToast('复制失败', 'error')
    }
  }

  const baseName = source ? source.file.name.replace(/\.[^.]+$/, '') || 'image' : 'image'

  /* ---------------- 多倍图导出 ---------------- */

  /** 把源图按倍率重绘成 PNG：始终保留透明通道，不受当前选中的 JPEG 预览格式影响 */
  const renderSizedPng = async (scale: number) => {
    if (!source) throw new Error('没有源图')
    const img = await loadImage(source.url)
    const w = Math.max(1, Math.round(source.width * scale))
    const h = Math.max(1, Math.round(source.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前环境拿不到画布')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    return { blob: await canvasToBlob(canvas, 'image/png'), width: w, height: h }
  }

  const exportMultiScale = async () => {
    if (!source) return
    setBusy(true)
    try {
      const entries: BundleEntry[] = []
      for (const scale of MULTI_SCALES) {
        const { blob } = await renderSizedPng(scale)
        entries.push({ name: `${baseName}@${scale}x.png`, blob })
      }
      downloadBlob(await bundleZip(entries), `${baseName}@multi.zip`)
      showToast(`已导出 ${MULTI_SCALES.length} 个倍率（zip）`)
    } catch (e) {
      setError('多倍图导出失败：' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /* ---------------- 站点图标 ---------------- */

  const exportIco = async () => {
    if (!source) return
    setBusy(true)
    try {
      const img = await loadImage(source.url)
      const ico = await canvasToIco(img, ICO_SIZES, (canvas) => canvasToBlob(canvas, 'image/png'))
      downloadBlob(ico, 'favicon.ico')
      showToast(`favicon.ico 已导出（${ICO_SIZES.join('/')}）`)
    } catch (e) {
      setError('ICO 导出失败：' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const exportTouchIcon = async () => {
    if (!source) return
    setBusy(true)
    try {
      const img = await loadImage(source.url)
      const size = 180
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('当前环境拿不到画布')
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      // apple-touch-icon 不支持透明，透明区会变黑，所以先铺白底
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, size, size)
      const box = Math.min(source.width, source.height)
      ctx.drawImage(img, (source.width - box) / 2, (source.height - box) / 2, box, box, 0, 0, size, size)
      downloadBlob(await canvasToBlob(canvas, 'image/png'), 'apple-touch-icon.png')
      showToast('apple-touch-icon.png 已导出（180×180）')
    } catch (e) {
      setError('触屏图标导出失败：' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /* ---------------- 内联用：DataURL（按需生成并缓存） ---------------- */
  const dataUrlCache = useRef<{ key: string; dataUrl: string } | null>(null)
  const resultKey = useMemo(
    () => (result ? `${result.blob.size}:${result.blob.type}:${result.width}x${result.height}` : ''),
    [result],
  )
  useEffect(() => {
    dataUrlCache.current = null
  }, [resultKey])

  const getEncoded = useCallback(
    async (kind: 'base64' | 'dataUrl' | 'css'): Promise<string> => {
      if (!result) return ''
      try {
        if (!dataUrlCache.current || dataUrlCache.current.key !== resultKey) {
          const dataUrl = await blobToDataUrl(result.blob)
          dataUrlCache.current = { key: resultKey, dataUrl }
        }
        const { dataUrl } = dataUrlCache.current
        if (kind === 'dataUrl') return dataUrl
        if (kind === 'base64') return dataUrl.slice(dataUrl.indexOf(',') + 1)
        return `background-image: url("${dataUrl}");`
      } catch (e) {
        setError('生成 DataURL 失败：' + (e as Error).message)
        return ''
      }
    },
    [result, resultKey],
  )

  const savedRatio = source && result ? Math.round((1 - result.size / source.size) * 100) : null

  const updateCompareFromClientX = (clientX: number) => {
    const box = compareBoxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.min(96, Math.max(4, ((clientX - rect.left) / rect.width) * 100))
    setComparePct(pct)
  }

  return (
    <ToolShell
      icon={FileImage}
      title="图片转换"
      scroll={false}
      badge={
        mode === 'single' && source ? (
          <ToolBadge tone="brand">
            {source.width} × {source.height}
          </ToolBadge>
        ) : undefined
      }
      actions={
        mode === 'single' ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              <Upload size={13} />
              <span>{source ? '换一张 / ⌘V' : '选择图片 / ⌘V'}</span>
            </Button>
            {source && (
              <>
                <CopyImageButton
                  onClick={() => void copyImage()}
                  disabled={!result}
                  label="复制图片（PNG）"
                />
                <Tooltip content="重置参数">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={resetParams}
                    aria-label="重置参数"
                  >
                    <RefreshCw size={14} />
                  </Button>
                </Tooltip>
                <Tooltip content="移除当前图片">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={clearSource}
                    aria-label="移除当前图片"
                  >
                    <Trash2 size={14} />
                  </Button>
                </Tooltip>
              </>
            )}
          </>
        ) : undefined
      }
      rail={
        <div className="flex items-center justify-between gap-3 w-full">
          <SpringSegmented
            value={mode}
            options={MODE_OPTIONS}
            onChange={setMode}
            motion="liquid"
            size="sm"
            ariaLabel="单张或批量模式"
          />
          {mode === 'single' && source && (
            <span className="hidden sm:inline font-mono text-[11.5px] text-ink-muted truncate">
              {source.file.name} · {formatBytes(source.size)}
            </span>
          )}
        </div>
      }
    >
      <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void applyFile(file)
            event.target.value = ''
          }}
        />

        {mode === 'batch' ? (
          <div className="flex-1 min-h-0 flex flex-col gap-3.5 p-4">
            <ImageBatchPanel />
          </div>
        ) : (
          <>
            {error && (
              <div className="px-5 pt-3 shrink-0">
                <ToolNotice tone="error" icon={FileWarning}>
                  {error}
                </ToolNotice>
              </div>
            )}

            {/* 中央纯净大展台：有图时支持左右滑动对比原图与压缩后，双击放大纯图 Dialog */}
            <div
              className="relative flex-1 min-h-[260px] flex items-center justify-center p-5 md:p-8 overflow-hidden bg-wash"
              style={{
                backgroundImage: 'radial-gradient(rgba(128,128,128,0.22) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            >
              {source ? (
                <div
                  ref={compareBoxRef}
                  onPointerDown={(e) => {
                    draggingCompareRef.current = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    updateCompareFromClientX(e.clientX)
                  }}
                  onPointerMove={(e) => {
                    if (draggingCompareRef.current) updateCompareFromClientX(e.clientX)
                  }}
                  onPointerUp={(e) => {
                    draggingCompareRef.current = false
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId)
                    } catch {
                      // 忽略未捕获状态
                    }
                  }}
                  onDoubleClick={() => setLightboxOpen(true)}
                  title="左右拖动对比原图与压缩后，双击放大预览"
                  className="relative max-w-full max-h-full rounded-[14px] overflow-hidden bg-sheet shadow-tile ring-1 ring-line cursor-ew-resize select-none"
                  style={{
                    aspectRatio: `${source.width} / ${source.height}`,
                    height: 'min(100%, 440px)',
                  }}
                >
                  {/* 底层（右侧）：转换后效果 */}
                  <img
                    src={result?.url ?? source.url}
                    alt="转换后预览"
                    draggable={false}
                    className="block w-full h-full object-contain pointer-events-none select-none"
                  />
                  <span className="pointer-events-none absolute top-3 right-3 px-2.5 py-[3px] rounded-full bg-black/55 backdrop-blur-md text-white font-mono text-[11px] font-medium inline-flex items-center gap-1.5">
                    {converting && <Loader2 size={11} className="animate-spin" />}
                    <span>
                      {activeFormat.label}
                      {activeFormat.lossy ? ` ${result?.quality ?? quality}%` : ''}
                    </span>
                  </span>

                  {/* 顶层（左侧）：原图裁切层 */}
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ clipPath: `inset(0 ${100 - comparePct}% 0 0)` }}
                  >
                    <img
                      src={source.url}
                      alt="原图预览"
                      draggable={false}
                      className="block w-full h-full object-contain select-none"
                    />
                    <span className="absolute top-3 left-3 px-2.5 py-[3px] rounded-full bg-black/55 backdrop-blur-md text-white font-mono text-[11px] font-medium">
                      原图 · {formatBytes(source.size)}
                    </span>
                  </div>

                  {/* 中央滑动标线与圆形手柄 */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.28)] -translate-x-1/2 z-10"
                    style={{ left: `${comparePct}%` }}
                  >
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[30px] h-[30px] rounded-full bg-sheet/95 text-ink shadow-tile flex items-center justify-center">
                      <MoveHorizontal size={14} />
                    </div>
                  </div>
                </div>
              ) : (
                <LiquidDropzone
                  className="max-w-[520px]"
                  title="拖入图片，或点击选择"
                  hint="PNG / JPEG / WEBP / SVG · ⌘V 可直接粘贴"
                  accept="image/*"
                  onFiles={async (files) => {
                    if (files[0]) await applyFile(files[0])
                  }}
                  doneLabel="图片已载入"
                />
              )}
            </div>

            {/* 底部三栏水平参数台 */}
            <div className="border-t border-line bg-sheet/95 px-5 py-3.5 grid grid-cols-1 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.15fr)_minmax(0,1.2fr)] gap-5 items-start shrink-0">
              {/* 左栏：输出格式与画质 */}
              <div className="flex flex-col gap-2.5 min-w-0">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-ink-muted">
                  <span>输出格式与画质</span>
                  <span className="font-mono text-[12px] font-semibold text-ink tabular-nums">
                    {activeFormat.lossy ? `${quality}%` : '无损'}
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <SpringSegmented
                    value={format}
                    options={formatOptions}
                    onChange={setFormat}
                    motion="liquid"
                    size="sm"
                    ariaLabel="输出图片格式"
                  />
                  {!activeFormat.alpha && (
                    <label
                      className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[9px] border border-line bg-wash cursor-pointer text-[11px] text-ink-muted hover:border-line-strong"
                      title="透明区域背景填充色"
                    >
                      <input
                        type="color"
                        value={bgColor}
                        onChange={(e) => setBgColor(e.target.value)}
                        className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                      <span className="font-mono">{bgColor}</span>
                    </label>
                  )}
                </div>

                <div className="pt-1">
                  <Slider
                    min={10}
                    max={100}
                    step={1}
                    value={[quality]}
                    disabled={!activeFormat.lossy}
                    onValueChange={([v]) => setQuality(v)}
                    aria-label="输出画质"
                  />
                </div>
              </div>

              {/* 中栏：输出尺寸与体积上限 */}
              <div className="flex flex-col gap-2.5 min-w-0 lg:border-l lg:border-line-soft lg:pl-5">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-ink-muted">
                  <span>输出尺寸</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setLockRatio(!lockRatio)}
                    className="h-6 px-1.5 text-[11px] font-medium text-ink-muted hover:text-ink"
                  >
                    {lockRatio ? <Link2 size={12} className="text-cobalt" /> : <Link2Off size={12} />}
                    <span>{lockRatio ? '等比锁定' : '自由比例'}</span>
                  </Button>
                </div>

                <div className="grid grid-cols-[1.35fr_repeat(5,minmax(0,1fr))] gap-1">
                  {SIZE_PRESETS.slice(0, 6).map((preset) => {
                    const active = activePreset === preset.label
                    return (
                      <Button
                        key={preset.label}
                        variant={active ? 'default' : 'secondary'}
                        size="xs"
                        disabled={!source}
                        onClick={() => applyPreset(preset)}
                        className="h-[26px] px-1 text-[11px] truncate"
                      >
                        {preset.label}
                      </Button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-1.5 min-w-0">
                  <Input
                    type="number"
                    min={1}
                    disabled={!source}
                    value={targetWidth || ''}
                    onChange={(e) => changeWidth(Number(e.target.value))}
                    placeholder="宽"
                    aria-label="输出宽度"
                    className="h-[30px] min-w-0 flex-1 px-2 font-mono text-[12px]"
                  />
                  <span className="text-ink-muted text-[12px] shrink-0">×</span>
                  <Input
                    type="number"
                    min={1}
                    disabled={!source}
                    value={targetHeight || ''}
                    onChange={(e) => changeHeight(Number(e.target.value))}
                    placeholder="高"
                    aria-label="输出高度"
                    className="h-[30px] min-w-0 flex-1 px-2 font-mono text-[12px]"
                  />
                  {activeFormat.lossy && (
                    <Input
                      type="number"
                      min={1}
                      disabled={!source}
                      value={targetKb}
                      onChange={(e) => setTargetKb(e.target.value)}
                      placeholder="上限 KB"
                      title="指定目标体积上限（KB），自动压缩至该体积以下"
                      aria-label="体积上限 KB"
                      className="h-[30px] min-w-0 flex-[1.15] px-2 font-mono text-[12px]"
                    />
                  )}
                </div>
              </div>

              {/* 右栏：压缩结果与主下载 + 开发快捷导出 */}
              <div className="flex flex-col gap-2.5 min-w-0 lg:border-l lg:border-line-soft lg:pl-5">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-ink-muted">
                  <span>压缩结果</span>
                  {result && (
                    <span className="font-mono text-[11px] font-normal text-ink-muted">
                      {result.width} × {result.height}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[18px] font-bold tracking-tight leading-none whitespace-nowrap text-ink">
                        {result ? <CountUp value={result.size} format={formatBytes} /> : '—'}
                      </span>
                      {savedRatio !== null && (
                        <span
                          className={`font-mono text-[11px] font-semibold px-1.5 py-[1px] rounded-md whitespace-nowrap ${
                            savedRatio >= 0
                              ? 'bg-jade-wash text-jade'
                              : 'bg-ochre-wash text-ochre'
                          }`}
                        >
                          {savedRatio >= 0 ? `-${savedRatio}%` : `+${Math.abs(savedRatio)}%`}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                      {source ? `原图 ${formatBytes(source.size)}` : '等待导入图片'}
                    </div>
                  </div>

                  <Button
                    variant="default"
                    size="sm"
                    onClick={download}
                    disabled={!result}
                    className="shrink-0 whitespace-nowrap"
                  >
                    <Download size={13.5} />
                    <span>下载 {activeFormat.label}</span>
                  </Button>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <CopyMorphButton
                    value={() => getEncoded('base64')}
                    label="Base64"
                    copiedLabel="已复制"
                    mono={false}
                    disabled={!result}
                    className="h-6 justify-center px-1.5 text-[11px]"
                  />
                  <CopyMorphButton
                    value={() => getEncoded('dataUrl')}
                    label="DataURL"
                    copiedLabel="已复制"
                    mono={false}
                    disabled={!result}
                    className="h-6 justify-center px-1.5 text-[11px]"
                  />
                  <CopyMorphButton
                    value={() => getEncoded('css')}
                    label="CSS"
                    copiedLabel="已复制"
                    mono={false}
                    disabled={!result}
                    className="h-6 justify-center px-1.5 text-[11px]"
                  />
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={exportMultiScale}
                    disabled={!source || busy}
                    className="h-6 px-1.5 text-[11px] truncate"
                  >
                    多倍图 ZIP
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={exportIco}
                    disabled={!source || busy}
                    title="导出 Favicon (.ico)"
                    className="h-6 px-1.5 text-[11px] truncate"
                  >
                    Favicon
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={exportTouchIcon}
                    disabled={!source || busy}
                    className="h-6 px-1.5 text-[11px] truncate"
                  >
                    触屏图标
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* 纯图大图预览弹窗：统一走设计系统 Dialog */}
        <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
          <DialogContent className="max-w-[92vw] w-auto p-3 bg-glass-strong border-line">
            <DialogTitle className="sr-only">图片大图预览</DialogTitle>
            {(result?.url || source?.url) && (
              <img
                src={result?.url ?? source?.url}
                alt="大图预览"
                className="max-w-[86vw] max-h-[80vh] rounded-[11px] object-contain block"
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ToolShell>
  )
}
