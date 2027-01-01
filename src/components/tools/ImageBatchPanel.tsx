import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  FileWarning,
  Layers,
  Loader2,
  Package,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import {
  Button,
  InlineConfirm,
  Input,
  LiquidDropzone,
  META,
  Progress,
  SECTION_LABEL,
  Slider,
  SpringSegmented,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolNotice,
  ToolTag,
  type SpringSegmentOption,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import VirtualList from '../ui/VirtualList'
import { useToast } from '../ui/Toast'
import {
  canvasToBlob,
  encodeUnderTarget,
  fitToLongEdge,
  formatBytes,
  listEncodableFormats,
  loadImage,
  type FormatValue,
  type ImageFormat,
  type Size,
} from '../../utils/imageConvertCore'
import { bundleZip, downloadBlob, type BundleEntry } from '../../utils/zipBundle'
import { setToolBusy } from '../../utils/toolTabs'
import { useToolDirty } from '../../utils/toolDirtyBus'

type BatchStatus = 'idle' | 'working' | 'done' | 'error'

interface BatchResult {
  blob: Blob
  width: number
  height: number
  ext: string
}

interface BatchItem {
  id: string
  file: File
  /** 原图的 object URL，用于转换时解码（缩略图不直接用它） */
  url: string
  /** 80px 缩略图的 object URL，避免列表里常驻几十张 4K 完整解码位图 */
  thumbUrl?: string
  width: number
  height: number
  status: BatchStatus
  result?: BatchResult
  error?: string
}

/** 长边上限：'0' 表示保持原尺寸。只缩不放，比上限小的图保持原样 */
const LONG_EDGE_OPTIONS: SpringSegmentOption<string>[] = [
  { value: '0', label: '原尺寸' },
  { value: '1920', label: '1920' },
  { value: '1280', label: '1280' },
  { value: '1080', label: '1080' },
  { value: '750', label: '750' },
  { value: '512', label: '512' },
]

interface ConvertOptions {
  format: ImageFormat
  quality: number
  targetKb: number
  bgColor: string
  longEdge: number
}

function newId() {
  return Math.random().toString(36).slice(2, 10)
}

function baseNameOf(file: File) {
  return file.name.replace(/\.[^.]+$/, '') || 'image'
}

/** 列表缩略图边长（@2x 覆盖 40px 显示尺寸即可，再大就是白烧内存） */
const THUMB_EDGE = 80

/**
 * 复用已解码的 HTMLImageElement 生成等比缩略图 object URL（避免同图解码两次，
 * 并用 naturalWidth / naturalHeight 分别乘以 scale，防止竖图被拉宽变形）。
 */
async function makeThumbUrlFromImage(img: HTMLImageElement, file: File): Promise<string | undefined> {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) return undefined
  let thumbCanvas: HTMLCanvasElement | null = null
  try {
    const naturalMax = Math.max(img.naturalWidth, img.naturalHeight) || 1
    const scale = Math.min(1, THUMB_EDGE / naturalMax)
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    thumbCanvas = canvas
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8))
    return blob ? URL.createObjectURL(blob) : undefined
  } catch {
    return undefined
  } finally {
    if (thumbCanvas) {
      thumbCanvas.width = 0
      thumbCanvas.height = 0
    }
  }
}

/** 单张转换：与单图工具同一套换算，只是参数来自批量面板自己的设置 */
async function convertOne(item: BatchItem, opts: ConvertOptions): Promise<BatchResult> {
  const img = await loadImage(item.url)
  const origin: Size = { width: item.width, height: item.height }
  const target =
    opts.longEdge > 0 && Math.max(origin.width, origin.height) > opts.longEdge
      ? fitToLongEdge(origin, opts.longEdge)
      : origin

  const canvas = document.createElement('canvas')
  canvas.width = target.width
  canvas.height = target.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前环境拿不到画布')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (!opts.format.alpha) {
    ctx.fillStyle = opts.bgColor
    ctx.fillRect(0, 0, target.width, target.height)
  }
  ctx.drawImage(img, 0, 0, target.width, target.height)

  let blob: Blob
  if (opts.format.lossy && opts.targetKb > 0) {
    blob = (await encodeUnderTarget(canvas, opts.format.mime, opts.targetKb * 1024, opts.quality)).blob
  } else {
    blob = await canvasToBlob(
      canvas,
      opts.format.mime,
      opts.format.lossy ? opts.quality / 100 : undefined,
    )
  }
  return { blob, width: canvas.width, height: canvas.height, ext: opts.format.ext }
}

function StatusTag({ item }: { item: BatchItem }) {
  if (item.status === 'working') {
    return (
      <ToolTag tone="brand">
        <Loader2 size={11} className="animate-spin" />
        转换中
      </ToolTag>
    )
  }
  if (item.status === 'done' && item.result) {
    const saved = Math.round((1 - item.result.blob.size / item.file.size) * 100)
    return (
      <ToolTag tone={saved >= 0 ? 'emerald' : 'amber'}>
        {saved >= 0 ? `-${saved}%` : `+${Math.abs(saved)}%`}
      </ToolTag>
    )
  }
  if (item.status === 'error') return <ToolTag tone="amber">失败</ToolTag>
  return <ToolTag tone="slate">待转换</ToolTag>
}

function BatchRow({
  item,
  locked,
  onDownload,
  onRemove,
}: {
  item: BatchItem
  locked: boolean
  onDownload: () => void
  onRemove: () => void
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-wash ring-1 ring-line">
        <img src={item.thumbUrl || item.url} alt="" className="max-h-full max-w-full object-contain" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-semibold text-ink">
          {item.file.name}
        </p>
        <p className={`${META} mt-0.5 font-mono tabular-nums`}>
          {item.width} × {item.height} · {formatBytes(item.file.size)}
          {item.result && ` → ${item.result.width} × ${item.result.height} · ${formatBytes(item.result.blob.size)}`}
        </p>
        {item.error && (
          <p className="mt-0.5 truncate text-[11px] text-danger" title={item.error}>
            {item.error}
          </p>
        )}
      </div>

      <StatusTag item={item} />

      <div className="flex shrink-0 items-center gap-0.5">
        {item.status === 'done' && (
          <Tooltip content="下载这张">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onDownload}
              aria-label="下载这张"
            >
              <Download size={14} />
            </Button>
          </Tooltip>
        )}
        <Tooltip content="移除">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onRemove}
            disabled={locked}
            aria-label="移除"
          >
            <X size={14} />
          </Button>
        </Tooltip>
      </div>
    </li>
  )
}

/**
 * 批量转换：一次挑多张图，用同一套格式 / 画质 / 体积 / 长边设置逐张转换，
 * 结果可以逐张下载，也可以打成一个 zip。
 */
export default function ImageBatchPanel() {
  const { showToast } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<BatchItem[]>([])
  useToolDirty('image-convert', items.length > 0)
  const [running, setRunning] = useState(false)
  const [format, setFormat] = useState<FormatValue>('webp')
  const [quality, setQuality] = useState(90)
  const [targetKb, setTargetKb] = useState('')
  const [bgColor, setBgColor] = useState('#ffffff')
  const [longEdge, setLongEdge] = useState('0')

  useEffect(() => {
    setToolBusy('image-convert', running)
    return () => setToolBusy('image-convert', false)
  }, [running])

  const encodable = useMemo(() => listEncodableFormats(), [])
  const formatOptions: SpringSegmentOption<FormatValue>[] = useMemo(
    () => encodable.map((item) => ({ value: item.value, label: item.label })),
    [encodable],
  )
  const activeFormat = encodable.find((item) => item.value === format) ?? encodable[0]

  useEffect(() => {
    if (encodable.length && !encodable.some((item) => item.value === format)) {
      setFormat(encodable[0].value)
    }
  }, [encodable, format])

  const itemsRef = useRef<BatchItem[]>([])
  useEffect(() => {
    itemsRef.current = items
  }, [items])
  useEffect(
    () => () => {
      itemsRef.current.forEach((item) => {
        URL.revokeObjectURL(item.url)
        if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
      })
    },
    [],
  )

  const addFiles = async (files: File[]) => {
    const accepted = files.filter((file) => file.type.startsWith('image/') || /\.svg$/i.test(file.name))
    if (accepted.length === 0) {
      showToast('只能处理图片文件', 'error')
      return
    }
    const results: (BatchItem | null)[] = new Array(accepted.length).fill(null)
    let cursor = 0
    const DECODE_CONCURRENCY = 4
    const worker = async () => {
      while (cursor < accepted.length) {
        const index = cursor++
        const file = accepted[index]
        const url = URL.createObjectURL(file)
        try {
          const img = await loadImage(url)
          results[index] = {
            id: newId(),
            file,
            url,
            thumbUrl: await makeThumbUrlFromImage(img, file),
            width: img.naturalWidth || 1024,
            height: img.naturalHeight || 1024,
            status: 'idle',
          }
        } catch {
          URL.revokeObjectURL(url)
          results[index] = null
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(DECODE_CONCURRENCY, accepted.length) }, worker))
    const ok = results.filter((item): item is BatchItem => item !== null)
    if (ok.length > 0) setItems((prev) => [...prev, ...ok])
    const failed = accepted.length - ok.length
    if (failed > 0) showToast(`${failed} 张图片解码失败，已跳过`, 'error')
  }

  const removeItem = (id: string) => {
    const target = items.find((item) => item.id === id)
    if (target) {
      URL.revokeObjectURL(target.url)
      if (target.thumbUrl) URL.revokeObjectURL(target.thumbUrl)
    }
    setItems((prev) => prev.filter((item) => item.id !== id))
  }

  const clearAll = () => {
    items.forEach((item) => {
      URL.revokeObjectURL(item.url)
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
    })
    setItems([])
  }

  const patchItem = (id: string, patch: Partial<BatchItem>) =>
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))

  const runAll = async () => {
    if (running || items.length === 0 || !activeFormat) return
    const ids = items.map((item) => item.id)
    const opts: ConvertOptions = {
      format: activeFormat,
      quality,
      targetKb: Number(targetKb) || 0,
      bgColor,
      longEdge: Number(longEdge),
    }
    setRunning(true)
    setItems((prev) =>
      prev.map((item) => ({ ...item, status: 'idle', result: undefined, error: undefined })),
    )

    let succeeded = 0
    for (const id of ids) {
      const item = itemsRef.current.find((entry) => entry.id === id)
      if (!item) continue
      patchItem(id, { status: 'working' })
      try {
        const result = await convertOne(item, opts)
        patchItem(id, { status: 'done', result })
        succeeded += 1
      } catch (err) {
        patchItem(id, {
          status: 'error',
          error: err instanceof Error ? err.message : '转换失败',
        })
      }
    }
    setRunning(false)
    showToast(`转换完成：${succeeded} / ${ids.length} 张`)
  }

  const doneItems = items.filter((item) => item.status === 'done' && item.result)
  const finishedCount = items.filter((item) => item.status === 'done' || item.status === 'error').length
  const progressPct = items.length > 0 ? Math.round((finishedCount / items.length) * 100) : 0

  const downloadOne = (item: BatchItem) => {
    if (!item.result) return
    downloadBlob(item.result.blob, `${baseNameOf(item.file)}.${item.result.ext}`)
  }

  const downloadZip = async () => {
    if (doneItems.length === 0) return
    const used = new Map<string, number>()
    const entries: BundleEntry[] = doneItems.map((item) => {
      const result = item.result as BatchResult
      const base = baseNameOf(item.file)
      const count = used.get(base) ?? 0
      used.set(base, count + 1)
      const name = count === 0 ? base : `${base}-${count + 1}`
      return { name: `${name}.${result.ext}`, blob: result.blob }
    })
    try {
      downloadBlob(await bundleZip(entries), 'converted-images.zip')
      showToast(`已打包 ${entries.length} 张图片`)
    } catch (err) {
      showToast('打包失败：' + (err instanceof Error ? err.message : String(err)), 'error')
    }
  }

  const totalOrigin = items.reduce((sum, item) => sum + item.file.size, 0)
  const totalOutput = doneItems.reduce((sum, item) => sum + (item.result?.blob.size ?? 0), 0)
  const doneCount = doneItems.length

  return (
    <div className="tool-cascade grid grid-cols-1 gap-4 items-start lg:grid-cols-[minmax(0,1fr)_340px] lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
      {/* ---------------- 待转换列表 ---------------- */}
      <div className="min-w-0">
        <ToolCard fill={false}>
          <ToolCardHeader
            title="待转换图片"
            icon={Layers}
            meta={items.length > 0 ? `${items.length} 张` : undefined}
            actions={
              items.length > 0 ? (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => inputRef.current?.click()}
                    disabled={running}
                  >
                    <Upload size={13} />
                    <span>继续添加</span>
                  </Button>
                  <InlineConfirm
                    label="清空"
                    confirmLabel="确认清空"
                    disabled={running}
                    onConfirm={clearAll}
                  />
                </>
              ) : null
            }
          />

          {items.length === 0 ? (
            <div className="m-4">
              <LiquidDropzone
                title="把多张图片拖进来，或点击选择"
                hint="可一次选多个 · 按住 ⌘ / CTRL 多选"
                accept="image/*"
                multiple
                disabled={running}
                onFiles={(files) => void addFiles(files)}
                doneLabel="图片已加入队列"
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-col">
              <VirtualList
                className="max-h-[60vh] overflow-y-auto divide-y divide-line-soft"
                items={items}
                rowHeight={60}
                getRowKey={(item) => item.id}
                renderRow={(item) => (
                  <div className="h-full bg-sheet/80">
                    <BatchRow
                      item={item}
                      locked={running}
                      onDownload={() => downloadOne(item)}
                      onRemove={() => removeItem(item.id)}
                    />
                  </div>
                )}
              />
            </div>
          )}

          <ToolCardFooter>
            <span className="font-mono">
              {items.length > 0 ? `原始 ${formatBytes(totalOrigin)}` : '未选择图片'}
              {doneCount > 0 && ` → 输出 ${formatBytes(totalOutput)}`}
            </span>
            <span className="tabular-nums">
              {running ? `转换中 ${finishedCount} / ${items.length}` : doneCount > 0 ? `已完成 ${doneCount} 张` : ''}
            </span>
          </ToolCardFooter>
        </ToolCard>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          if (files.length > 0) void addFiles(files)
          event.target.value = ''
        }}
      />

      {/* ---------------- 批量设置 ---------------- */}
      <div className="min-w-0 space-y-4">
        <ToolCard fill={false}>
          <ToolCardHeader title="批量设置" icon={Zap} />

          <div className="flex flex-col gap-5 p-4">
            <div className="flex flex-col gap-2">
              <span className={SECTION_LABEL}>目标格式</span>
              <SpringSegmented
                value={format}
                options={formatOptions}
                onChange={setFormat}
                motion="liquid"
                size="sm"
                ariaLabel="批量目标格式"
              />
              {activeFormat && (
                <p className="text-[11px] text-ink-muted">{activeFormat.hint}</p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className={SECTION_LABEL}>长边上限</span>
              <SpringSegmented
                value={longEdge}
                options={LONG_EDGE_OPTIONS}
                onChange={setLongEdge}
                motion="spring"
                size="sm"
                ariaLabel="长边上限"
              />
              <p className="text-[11px] text-ink-muted">
                只缩小不放大，比上限小的图保持原样
              </p>
            </div>

            {activeFormat?.lossy && (
              <>
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className={SECTION_LABEL}>画质</span>
                    <span className="text-xs font-mono font-semibold text-ink tabular-nums">
                      {quality}%
                    </span>
                  </div>
                  <Slider
                    min={10}
                    max={100}
                    step={5}
                    value={[quality]}
                    onValueChange={([v]) => setQuality(v)}
                    aria-label="批量转换画质"
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <span className={SECTION_LABEL}>目标体积（KB）</span>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      value={targetKb}
                      onChange={(event) => setTargetKb(event.target.value)}
                      placeholder="留空表示不限制"
                      aria-label="目标体积 KB"
                      className="flex-1 h-8 font-mono text-[12.5px] tabular-nums"
                    />
                    <span className="shrink-0 text-xs font-semibold text-ink-muted">KB</span>
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    每张都会单独压到这个大小以内：先降画质，还不够再缩尺寸
                  </p>
                </div>
              </>
            )}

            {activeFormat && !activeFormat.alpha && (
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[9px] border border-line bg-wash py-2 pl-2.5 pr-3 hover:border-line-strong transition-colors">
                <span className="flex items-center gap-2.5">
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(event) => setBgColor(event.target.value)}
                    className="h-7 w-7 cursor-pointer rounded-[6px] border-0 bg-transparent p-0"
                  />
                  <span className="text-xs font-medium text-ink">背景填充色</span>
                </span>
                <span className="font-mono text-[11px] text-ink-muted">{bgColor}</span>
              </label>
            )}

            {!activeFormat?.alpha && (
              <ToolNotice tone="info" icon={FileWarning}>
                当前格式不支持透明，透明区域会填成背景色
              </ToolNotice>
            )}

            <div className="flex flex-col gap-2 border-t border-line-soft pt-4">
              {running && (
                <div className="space-y-1 pb-1">
                  <div className="flex items-center justify-between text-[11px] text-ink-muted font-mono tabular-nums">
                    <span>处理进度</span>
                    <span>{progressPct}%</span>
                  </div>
                  <Progress value={progressPct} />
                </div>
              )}
              <Button
                variant="default"
                size="sm"
                onClick={() => void runAll()}
                disabled={running || items.length === 0}
                className="w-full"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
                <span>{running ? '转换中…' : `开始转换（${items.length} 张）`}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void downloadZip()}
                disabled={running || doneCount === 0}
                className="w-full"
              >
                <Package size={14} />
                <span>打包下载 ZIP{doneCount > 0 ? `（${doneCount} 张）` : ''}</span>
              </Button>
              <p className={`${META} text-center`}>转换全在本机完成，不上传</p>
            </div>
          </div>
        </ToolCard>
      </div>
    </div>
  )
}
