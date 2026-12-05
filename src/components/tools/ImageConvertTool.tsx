import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Copy,
  Download,
  FileImage,
  FileWarning,
  Image as ImageIcon,
  Link2,
  Link2Off,
  Loader2,
  MoveHorizontal,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  CountUp,
  ToolNotice,
  ToolShell,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'
import { ICO_SIZES, canvasToIco } from '../../utils/icoEncoder'
import { blobToDataUrl, bundleZip, downloadBlob, type BundleEntry } from '../../utils/zipBundle'
import { copyText } from '../../utils/clipboard'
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

/** 带物理滑动指示块的分段切换 */
function SlidingSeg<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (next: T) => void
}) {
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null)

  const measure = useCallback(() => {
    const el = btnRefs.current[value]
    if (!el) return
    setIndicator({ left: el.offsetLeft - 3, width: el.offsetWidth })
  }, [value])

  useLayoutEffect(() => {
    measure()
  }, [measure, options])

  useEffect(() => {
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure])

  return (
    <div className="relative inline-flex p-[3px] rounded-[9px] bg-[#F2F2EE] dark:bg-[#252523] border border-[#EFEFEA] dark:border-[#242422] select-none">
      {indicator && (
        <span
          className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-[6.5px] bg-white dark:bg-[#171716] shadow-[0_1px_3px_rgba(24,24,23,0.08)] transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el
            }}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`relative z-[1] h-[26px] px-3 rounded-[6.5px] text-[12px] whitespace-nowrap transition-colors ${
              active
                ? 'font-semibold text-[#181817] dark:text-[#EFEFEC]'
                : 'font-medium text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC]'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/** 轻量链接式开发快捷复制按钮（Base64 / DataURL / CSS） */
function DevCopyLink({
  label,
  getText,
  disabled,
}: {
  label: string
  /** 可以是同步取值，也可以是按需异步生成（大字符串改成点了才算） */
  getText: () => string | Promise<string>
  disabled: boolean
}) {
  const { showToast } = useToast()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const handleCopy = async () => {
    const text = await getText()
    if (!text) {
      showToast('编码还在生成，稍等一下再试', 'error')
      return
    }
    if (!(await copyText(text))) {
      showToast('复制失败', 'error')
      return
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    setCopied(true)
    timerRef.current = window.setTimeout(() => {
      setCopied(false)
      timerRef.current = null
    }, 1300)
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      disabled={disabled}
      className={`text-[11.5px] transition-colors disabled:opacity-35 disabled:pointer-events-none ${
        copied
          ? 'text-[#15803D] dark:text-emerald-400 font-medium'
          : 'text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC] hover:underline'
      }`}
    >
      {copied ? '已复制 ✓' : label}
    </button>
  )
}

/** 多倍图导出的倍率。1x/2x 覆盖普通与视网膜屏，3x 给部分安卓 */
const MULTI_SCALES = [1, 2, 3] as const

/*
 * 图片格式转换 + 尺寸工作台（对标腾讯鲁班）。
 *
 * 编解码全走浏览器自带的 canvas（Chromium 原生支持 PNG / JPEG / WebP），
 * 不引第三方 wasm、也不上传到任何服务端 —— 纯本地，离线也能用。
 * 以后要加 AVIF、BMP 这类格式，只需在 FORMATS 里补一行；canvas 编不了的
 * 再单独接 wasm 编码器，其余逻辑不用动。
 *
 * 尺寸有两条入口，都改同一份「输出尺寸」状态：宽高像素输入框与预设按钮
 * （外加一条等比滑杆，它算完也写回同一份状态）。所以尺寸不能拆开存 ——
 * 想改这里的同步逻辑，先看清楚下面尺寸状态那一节的注释。
 */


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
  /** SVG 是矢量的，放大导出不会糊 —— 预览区据此换文案 */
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
  const [dragging, setDragging] = useState(false)
  const [comparePct, setComparePct] = useState(50)
  const draggingCompareRef = useRef(false)
  const compareBoxRef = useRef<HTMLDivElement>(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [copiedImg, setCopiedImg] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const { showToast } = useToast()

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

  useEffect(() => {
    if (!lightboxOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxOpen])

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
        // SVG 没有固有像素尺寸时 naturalWidth 会是 0，退回一个默认画布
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
        // 换图时尺寸回到「原图」，否则会拿上一张的尺寸去套新图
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

  /* ---------------- 尺寸状态 ----------------
   * 输出尺寸以 width / height 两个像素数为准（不是百分比）。两条入口最终都落到
   * 这里：输入框给的是单边像素、预设按钮算完也是像素。所以「原图」在这里没有
   * 专属状态，回到原图只是把这两个数写回源图尺寸。下面从 width / height 反推
   * 一份百分比，只用于显示与那条等比滑杆。 */
  const targetWidth = source ? Math.max(1, Math.round(width || source.width)) : 0
  const targetHeight = source ? Math.max(1, Math.round(height || source.height)) : 0

  const setSize = (nextW: number, nextH: number) => {
    setWidth(Math.max(1, Math.round(nextW)))
    setHeight(Math.max(1, Math.round(nextH)))
  }

  /** 单边输入：锁比例时另一边跟着等比走 */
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

  /** 按滑块百分比缩放，基准是原图尺寸 */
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
    // 「≤ 某长边」的预设只缩不放，比它还小的图保持原样
    const isShrinking = fitted.width < origin.width || fitted.height < origin.height
    if (preset.over && !isShrinking) return setSize(origin.width, origin.height)
    setSize(fitted.width, fitted.height)
  }

  /** 当前尺寸命中了哪个预设（用于高亮） */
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
    // activePreset 只用来看谁该高亮，两个数变化本身不改变高亮结果，
    // 所以刻意不放进依赖，免得拖滑杆时白白重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  /* ---------------- 转换：尺寸 / 画质 / 格式一变就重算 ---------------- */
  useEffect(() => {
    if (!source) {
      setResult(null)
      return
    }
    let cancelled = false
    // 防抖：拖滑杆时会连发多次，等停稳再算，省得每帧都跑一遍编码
    const delay = 160
    const timer = window.setTimeout(async () => {
      setConverting(true)
      try {
        const img = await loadImage(source.url)
        const width = Math.max(1, Math.round(targetWidth))
        const height = Math.max(1, Math.round(targetHeight))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('当前环境拿不到画布')
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        // JPEG 没有透明通道，先铺底色，否则透明区域会变成黑块
        if (!activeFormat.alpha) {
          ctx.fillStyle = bgColor
          ctx.fillRect(0, 0, width, height)
        }
        ctx.drawImage(img, 0, 0, width, height)

        const wantedKb = Number(targetKb)
        let blob: Blob
        let usedQuality = quality
        if (activeFormat.lossy && wantedKb > 0) {
          // 指定目标体积：画质和尺寸都让位给体积，压缩后尺寸可能小于上面填的值
          const hit = await encodeUnderTarget(canvas, activeFormat.mime, wantedKb * 1024, quality)
          blob = hit.blob
          usedQuality = hit.quality
        } else {
          blob = await canvasToBlob(canvas, activeFormat.mime, activeFormat.lossy ? quality / 100 : undefined)
        }

        if (cancelled) return
        // 压缩目标还会把画布再缩过，所以结果尺寸以画布实际尺寸为准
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
      // 剪贴板只认 PNG，把结果再画一遍转成 PNG 写进去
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

  /** 源图的去扩展名文件名，导出时复用 */
  const baseName = source ? source.file.name.replace(/\.[^.]+$/, '') || 'image' : 'image'

  /* ---------------- 多倍图导出 ---------------- */

  /** 把源图按倍率重绘成 PNG。矢量源放到多大都不糊，位图源放大会失真 */
  const renderSizedPng = async (scale: number) => {
    if (!source) throw new Error('没有源图')
    const img = await loadImage(source.url)
    const width = Math.max(1, Math.round(source.width * scale))
    const height = Math.max(1, Math.round(source.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前环境拿不到画布')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    // 多倍图一律出 PNG：透明要保住，且这类资源通常给 retina 用
    if (!activeFormat.alpha) {
      ctx.fillStyle = bgColor
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(img, 0, 0, width, height)
    return { blob: await canvasToBlob(canvas, 'image/png'), width, height }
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

  /* ---------------- 内联用：DataURL ---------------- */

  /*
   * Base64 / DataURL / CSS 三份字符串都是几十 KB 级的大串，而绝大多数用户只会
   * 点其中一两个。结果一变就预先算好并常驻，等于每转一张图就白背三份。改为
   * 第一次真正点复制时才生成并缓存，result 一变（或换了格式）缓存作废。
   */
  const dataUrlCache = useRef<{ key: string; dataUrl: string } | null>(null)
  const resultKey = useMemo(
    () => (result ? `${result.blob.size}:${result.blob.type}` : ''),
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

  // 正数是变小，负数是变大
  const savedRatio = source && result ? Math.round((1 - result.size / source.size) * 100) : null

  const updateCompareFromClientX = (clientX: number) => {
    const box = compareBoxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.min(96, Math.max(4, ((clientX - rect.left) / rect.width) * 100))
    setComparePct(pct)
  }

  const handleCopyImg = async () => {
    await copyImage()
    setCopiedImg(true)
    window.setTimeout(() => setCopiedImg(false), 1300)
  }

  return (
    <ToolShell icon={FileImage} title="图片转换" scroll={false} showHeader={false}>
      <div
        className="flex flex-col flex-1 min-h-0 bg-white dark:bg-[#171716] overflow-hidden"
        onDragOver={(event) => {
          if (mode !== "single") return
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node)) return
          setDragging(false)
        }}
        onDrop={(event) => {
          if (mode !== "single") return
          event.preventDefault()
          setDragging(false)
          const file = event.dataTransfer.files?.[0]
          if (file) void applyFile(file)
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void applyFile(file)
            event.target.value = ""
          }}
        />

        {/* 1. 顶部极简行：滑动分段单张/批量 + 文件信息 + 换图/复制/清除 */}
        <header className="h-[50px] px-5 md:px-6 border-b border-[#EFEFEA] dark:border-[#242422] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <SlidingSeg value={mode} options={MODE_OPTIONS} onChange={setMode} />
            {mode === "single" && source && (
              <span className="hidden sm:inline font-mono text-[12px] text-[#64635F] dark:text-[#A1A09A] truncate">
                {source.file.name} · {source.width} × {source.height}
              </span>
            )}
          </div>

          {mode === "single" && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="h-8 px-3 rounded-lg bg-white dark:bg-[#252523] border border-[#E5E5DF] dark:border-[#2D2D2A] text-[12px] font-medium text-[#181817] dark:text-[#EFEFEC] hover:bg-[#F8F8F6] dark:hover:bg-[#2E2E2B] inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(24,24,23,0.04)] transition-all active:scale-95"
              >
                <Upload size={13} />
                <span>{source ? "换一张图 / ⌘V" : "选择图片 / ⌘V"}</span>
              </button>

              {source && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyImg()}
                    disabled={!result}
                    className={`h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(24,24,23,0.04)] transition-all active:scale-95 disabled:opacity-40 ${
                      copiedImg
                        ? "bg-[#ECFDF5] border-[#BBF7D0] text-[#15803D] dark:bg-emerald-950/50 dark:border-emerald-800/40 dark:text-emerald-400"
                        : "bg-white dark:bg-[#252523] border-[#E5E5DF] dark:border-[#2D2D2A] text-[#181817] dark:text-[#EFEFEC] hover:bg-[#F8F8F6] dark:hover:bg-[#2E2E2B]"
                    }`}
                  >
                    {copiedImg ? <Check size={13} strokeWidth={2.5} /> : <Copy size={13} />}
                    <span>{copiedImg ? "已复制" : "复制图片"}</span>
                  </button>

                  <Tooltip content="重置参数">
                    <button
                      type="button"
                      onClick={resetParams}
                      className="h-8 w-8 rounded-lg border border-[#E5E5DF] dark:border-[#2D2D2A] bg-white dark:bg-[#252523] text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC] hover:bg-[#F8F8F6] inline-flex items-center justify-center transition-colors active:scale-95"
                    >
                      <RefreshCw size={13.5} />
                    </button>
                  </Tooltip>

                  <Tooltip content="移除当前图片">
                    <button
                      type="button"
                      onClick={clearSource}
                      className="h-8 w-8 rounded-lg border border-[#E5E5DF] dark:border-[#2D2D2A] bg-white dark:bg-[#252523] text-[#64635F] dark:text-[#A1A09A] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center transition-colors active:scale-95"
                    >
                      <Trash2 size={13.5} />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>
          )}
        </header>

        {mode === "batch" ? (
          <div className="flex-1 min-h-0 flex flex-col gap-3.5 p-4">
            <ImageBatchPanel />
          </div>
        ) : (
          <>
            {error && (
              <div className="px-6 pt-3 shrink-0">
                <ToolNotice tone="error" icon={FileWarning}>
                  {error}
                </ToolNotice>
              </div>
            )}

            {/* 2. 中央纯净大展台：有图时支持左右滑动对比原图与压缩后，双击放大纯图 Lightbox */}
            <div
              className="relative flex-1 min-h-0 flex items-center justify-center p-5 md:p-8 overflow-hidden bg-[#F8F8F6] dark:bg-[#1E1E1C]"
              style={{
                backgroundImage: "radial-gradient(rgba(147,146,141,0.28) 1px, transparent 1px)",
                backgroundSize: "20px 20px",
              }}
            >
              {dragging && (
                <div className="pointer-events-none absolute inset-4 z-30 rounded-2xl border-2 border-dashed border-[#181817]/40 dark:border-white/40 bg-white/80 dark:bg-[#171716]/80 backdrop-blur-xs flex flex-col items-center justify-center gap-2">
                  <Upload size={26} className="text-[#181817] dark:text-[#EFEFEC]" />
                  <p className="text-[14px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
                    松手导入图片
                  </p>
                </div>
              )}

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
                    } catch {}
                  }}
                  onDoubleClick={() => setLightboxOpen(true)}
                  title="左右拖动对比原图与压缩后，双击放大预览"
                  className="relative max-w-full max-h-full rounded-xl overflow-hidden bg-white dark:bg-[#171716] shadow-[0_14px_38px_rgba(24,24,23,0.1)] ring-1 ring-[#E5E5DF] dark:ring-[#2D2D2A] cursor-ew-resize select-none"
                  style={{
                    aspectRatio: `${source.width} / ${source.height}`,
                    height: "min(100%, 440px)",
                  }}
                >
                  {/* 底层（右侧）：转换后效果 */}
                  <img
                    src={result?.url ?? source.url}
                    alt="转换后预览"
                    draggable={false}
                    className="block w-full h-full object-contain pointer-events-none select-none"
                  />
                  <span className="pointer-events-none absolute top-3 right-3 px-2.5 py-[3px] rounded-full bg-[#181817]/55 backdrop-blur-md text-white font-mono text-[11px] font-medium inline-flex items-center gap-1.5">
                    {converting && <Loader2 size={11} className="animate-spin" />}
                    <span>
                      {activeFormat.label}
                      {activeFormat.lossy ? ` ${result?.quality ?? quality}%` : ""}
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
                    <span className="absolute top-3 left-3 px-2.5 py-[3px] rounded-full bg-[#181817]/55 backdrop-blur-md text-white font-mono text-[11px] font-medium">
                      原图 · {formatBytes(source.size)}
                    </span>
                  </div>

                  {/* 中央滑动标线与圆形手柄 */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.28)] -translate-x-1/2 z-10"
                    style={{ left: `${comparePct}%` }}
                  >
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[30px] h-[30px] rounded-full bg-white/95 text-[#181817] shadow-[0_3px_12px_rgba(0,0,0,0.22)] flex items-center justify-center">
                      <MoveHorizontal size={14} />
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="w-full max-w-[460px] py-14 px-8 rounded-2xl border border-dashed border-[#D6D6CE] dark:border-[#353532] bg-white/80 dark:bg-[#171716]/70 hover:border-[#181817]/45 dark:hover:border-white/40 hover:bg-white dark:hover:bg-[#171716] flex flex-col items-center justify-center gap-3 text-center transition-all cursor-pointer"
                >
                  <span className="h-12 w-12 rounded-2xl bg-[#F2F2EE] dark:bg-[#252523] flex items-center justify-center text-[#64635F] dark:text-[#A1A09A]">
                    <ImageIcon size={22} />
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
                      拖入图片、点击选择或 ⌘V 直接粘贴
                    </p>
                    <p className="mt-1 text-[12px] text-[#93928D]">
                      支持 PNG / JPEG / WebP / SVG · 纯本地 Canvas 实时转换
                    </p>
                  </div>
                </button>
              )}
            </div>

            {/* 3. 底部扎实贴底的三栏水平参数台（兼顾侧栏展开时的较窄工作区宽度，绝不重叠折行） */}
            <div className="border-t border-[#E5E5DF] dark:border-[#2D2D2A] bg-white dark:bg-[#171716] px-5 py-4 grid grid-cols-1 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.1fr)_minmax(0,1.15fr)] gap-5 items-start shrink-0">
              {/* 左栏：输出格式与画质 */}
              <div className="flex flex-col gap-2.5 min-w-0">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#64635F] dark:text-[#A1A09A]">
                  <span>输出格式与画质</span>
                  <span className="font-mono text-[12.5px] text-[#181817] dark:text-[#EFEFEC] tabular-nums">
                    {activeFormat.lossy ? `${quality}%` : "无损"}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  <SlidingSeg value={format} options={formatOptions} onChange={setFormat} />
                  {!activeFormat.alpha && (
                    <label
                      className="inline-flex items-center gap-1.5 h-8 px-2 rounded-lg border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F8F8F6] dark:bg-[#1E1E1C] cursor-pointer text-[11px] text-[#64635F]"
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

                <input
                  type="range"
                  min={10}
                  max={100}
                  value={quality}
                  disabled={!activeFormat.lossy}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full h-1.5 rounded-full accent-[#181817] dark:accent-[#EFEFEC] cursor-pointer disabled:opacity-35"
                />
              </div>

              {/* 中栏：输出尺寸与体积上限 */}
              <div className="flex flex-col gap-2.5 min-w-0 lg:border-l lg:border-[#EFEFEA] lg:dark:border-[#242422] lg:pl-5">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#64635F] dark:text-[#A1A09A]">
                  <span>输出尺寸</span>
                  <button
                    type="button"
                    onClick={() => setLockRatio(!lockRatio)}
                    className="inline-flex items-center gap-1 font-normal text-[11px] text-[#64635F] hover:text-[#181817] dark:hover:text-[#EFEFEC]"
                  >
                    {lockRatio ? <Link2 size={12} /> : <Link2Off size={12} />}
                    <span>{lockRatio ? "等比锁定" : "自由比例"}</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {SIZE_PRESETS.slice(0, 6).map((preset) => {
                    const active = activePreset === preset.label
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={!source}
                        onClick={() => applyPreset(preset)}
                        className={`h-[27px] px-2.5 rounded-[7px] text-[11.5px] font-medium transition-all active:scale-95 disabled:opacity-40 ${
                          active
                            ? "bg-[#181817] text-white dark:bg-[#EFEFEC] dark:text-[#171716]"
                            : "bg-[#F2F2EE] dark:bg-[#252523] text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    disabled={!source}
                    value={targetWidth || ""}
                    onChange={(e) => changeWidth(Number(e.target.value))}
                    placeholder="宽"
                    className="w-[78px] h-[29px] px-2 rounded-[7px] border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F8F8F6] dark:bg-[#1E1E1C] font-mono text-[12px] text-[#181817] dark:text-[#EFEFEC] outline-none focus:border-[#181817] dark:focus:border-[#EFEFEC] disabled:opacity-40"
                  />
                  <span className="text-[#93928D] text-[12px]">×</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!source}
                    value={targetHeight || ""}
                    onChange={(e) => changeHeight(Number(e.target.value))}
                    placeholder="高"
                    className="w-[78px] h-[29px] px-2 rounded-[7px] border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F8F8F6] dark:bg-[#1E1E1C] font-mono text-[12px] text-[#181817] dark:text-[#EFEFEC] outline-none focus:border-[#181817] dark:focus:border-[#EFEFEC] disabled:opacity-40"
                  />
                  {activeFormat.lossy && (
                    <input
                      type="number"
                      min={1}
                      disabled={!source}
                      value={targetKb}
                      onChange={(e) => setTargetKb(e.target.value)}
                      placeholder="上限 KB"
                      title="指定目标体积上限（KB），自动压缩至该体积以下"
                      className="ml-auto w-[92px] h-[29px] px-2 rounded-[7px] border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F8F8F6] dark:bg-[#1E1E1C] font-mono text-[12px] text-[#181817] dark:text-[#EFEFEC] outline-none focus:border-[#181817] dark:focus:border-[#EFEFEC] disabled:opacity-40"
                    />
                  )}
                </div>
              </div>

              {/* 右栏：压缩结果与主下载 + 开发快捷导出 */}
              <div className="flex flex-col gap-2.5 min-w-0 lg:border-l lg:border-[#EFEFEA] lg:dark:border-[#242422] lg:pl-5">
                <div className="flex items-center justify-between text-[11.5px] font-semibold text-[#64635F] dark:text-[#A1A09A]">
                  <span>压缩结果</span>
                  {result && (
                    <span className="font-mono text-[11px] font-normal text-[#93928D]">
                      {result.width} × {result.height}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[18px] font-bold tracking-tight leading-none whitespace-nowrap text-[#181817] dark:text-[#EFEFEC]">
                        {result ? <CountUp value={result.size} format={formatBytes} /> : "—"}
                      </span>
                      {savedRatio !== null && (
                        <span
                          className={`font-mono text-[11px] font-semibold px-1.5 py-[1px] rounded-md border whitespace-nowrap ${
                            savedRatio >= 0
                              ? "bg-[#ECFDF5] border-[#BBF7D0] text-[#15803D] dark:bg-emerald-950/50 dark:border-emerald-800/40 dark:text-emerald-400"
                              : "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/40 dark:text-amber-300"
                          }`}
                        >
                          {savedRatio >= 0 ? `-${savedRatio}%` : `+${Math.abs(savedRatio)}%`}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#93928D] whitespace-nowrap">
                      {source ? `原图 ${formatBytes(source.size)}` : "等待导入图片"}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={download}
                    disabled={!result}
                    className="h-8 px-3.5 rounded-[8px] bg-gradient-to-b from-[#272725] to-[#171716] dark:from-white dark:to-[#E7E7E3] text-white dark:text-[#171716] text-[12px] font-medium inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(24,24,23,0.16)] transition-transform active:scale-95 disabled:opacity-35 disabled:pointer-events-none shrink-0 whitespace-nowrap"
                  >
                    <Download size={13.5} />
                    <span>下载 {activeFormat.label}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <DevCopyLink label="Base64" getText={() => getEncoded('base64')} disabled={!result} />
                  <DevCopyLink label="DataURL" getText={() => getEncoded('dataUrl')} disabled={!result} />
                  <DevCopyLink label="CSS" getText={() => getEncoded('css')} disabled={!result} />
                  <button
                    type="button"
                    onClick={exportMultiScale}
                    disabled={!source || busy}
                    className="text-[11.5px] text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC] hover:underline disabled:opacity-35 disabled:pointer-events-none"
                  >
                    多倍图 ZIP
                  </button>
                  <button
                    type="button"
                    onClick={exportIco}
                    disabled={!source || busy}
                    className="text-[11.5px] text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC] hover:underline disabled:opacity-35 disabled:pointer-events-none"
                  >
                    Favicon (.ico)
                  </button>
                  <button
                    type="button"
                    onClick={exportTouchIcon}
                    disabled={!source || busy}
                    className="text-[11.5px] text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC] hover:underline disabled:opacity-35 disabled:pointer-events-none"
                  >
                    触屏图标
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* 极简纯图 Lightbox：走 Portal 挂到 body 全屏居中 */}
        {lightboxOpen &&
          (result?.url || source?.url) &&
          createPortal(
            <div
              onClick={() => setLightboxOpen(false)}
              className="fixed inset-0 z-[90] flex items-center justify-center bg-[#121211]/75 backdrop-blur-md p-8 cursor-zoom-out animate-in fade-in-0 duration-150"
            >
              <img
                src={result?.url ?? source?.url}
                alt="大图预览"
                onClick={(e) => e.stopPropagation()}
                className="max-w-[90vw] max-h-[84vh] rounded-xl shadow-[0_28px_72px_rgba(0,0,0,0.45)] cursor-default animate-in zoom-in-95 duration-200"
              />
            </div>,
            document.body,
          )}
      </div>
    </ToolShell>
  )
}
