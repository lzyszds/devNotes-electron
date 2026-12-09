import { platform } from '../../platform'
import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import {
  ArrowUpRight,
  Download,
  FileWarning,
  History,
  ImageUp,
  Move,
  Palette,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Type,
  X,
} from 'lucide-react'
import { useToolHistory } from '../../hooks/useToolHistory'
import { useHistoryContextMenu } from '../../hooks/useHistoryContextMenu'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  BTN_ACTIVE,
  Button,
  CopyButton,
  CopyImageButton,
  LiquidDropzone,
  META,
  PreviewButton,
  Slider,
  SpringSegmented,
  Textarea,
  ToolActionBar,
  ToolBadge,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolEmpty,
  ToolHistoryOverlay,
  ToolNotice,
  ToolShell,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'

type Mode = 'generate' | 'decode'
type EccLevel = 'L' | 'M' | 'Q' | 'H'

const DEFAULT_TEXT = 'https://devnotes.app'

const ECC_OPTIONS: { value: EccLevel; label: string }[] = [
  { value: 'L', label: 'L' },
  { value: 'M', label: 'M' },
  { value: 'Q', label: 'Q' },
  { value: 'H', label: 'H' },
]

const ECC_HINT: Record<EccLevel, string> = {
  L: '容错 7%',
  M: '容错 15%',
  Q: '容错 25%',
  H: '容错 30%',
}

/** 解码结果：正文 + 二维码版本 */
interface DecodedInfo {
  data: string
  version: number
}

export default function QrCodeTool() {
  const [mode, setMode] = useState<Mode>('generate')
  const [text, setText] = useState(DEFAULT_TEXT)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [qrError, setQrError] = useState('')
  const [size, setSize] = useState(240)
  const [ecc, setEcc] = useState<EccLevel>('M')
  const [fgColor, setFgColor] = useState('#000000')
  const [bgColor, setBgColor] = useState('#ffffff')
  const [showHistory, setShowHistory] = useState(false)
  const { showToast } = useToast()

  /* ---------------- 解码状态 ---------------- */
  const [decodePreview, setDecodePreview] = useState('')
  useToolDirty('qr-code', text !== DEFAULT_TEXT || !!decodePreview)
  const [decoded, setDecoded] = useState<DecodedInfo | null>(null)
  const [decodeError, setDecodeError] = useState('')
  const [decoding, setDecoding] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewUrlRef = useRef('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  /** 换图时释放上一张的 objectURL，否则每解一张就漏一份内存 */
  const replacePreview = useCallback((url: string) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = url
    setDecodePreview(url)
  }, [])

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    },
    [],
  )

  /**
   * 解码一张图片：通过 createImageBitmap + canvas 取 RGBA 像素交给 jsQR。
   * inversionAttempts 用 attemptBoth，兼顾深底浅码的反色二维码。
   */
  const decodeFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        setDecodeError('请选择图片文件')
        return
      }

      setDecoding(true)
      setDecoded(null)
      setDecodeError('')
      replacePreview(URL.createObjectURL(file))

      let bitmap: ImageBitmap | null = null
      try {
        bitmap = await createImageBitmap(file)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new Error('无法创建画布上下文')
        ctx.drawImage(bitmap, 0, 0)

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const result = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        })

        if (!result) {
          setDecodeError('没识别出二维码。换张更清晰、更正的图，或裁掉多余留白再试')
          return
        }
        setDecoded({ data: result.data, version: result.version })
      } catch (err) {
        setDecodeError('图片读取失败：' + (err instanceof Error ? err.message : String(err)))
      } finally {
        bitmap?.close()
        setDecoding(false)
      }
    },
    [replacePreview],
  )

  // 解码模式下支持 Cmd/Ctrl + V 直接粘贴截图识别
  useEffect(() => {
    if (mode !== 'decode') return
    const onPaste = (event: ClipboardEvent) => {
      const item = Array.from(event.clipboardData?.items ?? []).find((entry) =>
        entry.type.startsWith('image/'),
      )
      const file = item?.getAsFile()
      if (!file) return
      event.preventDefault()
      void decodeFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [mode, decodeFile])

  const clearDecode = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = ''
    }
    setDecodePreview('')
    setDecoded(null)
    setDecodeError('')
  }

  const { history, saveHistory, clearHistory, removeHistoryItem } = useToolHistory<string>('qr-code')
  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      setText(item.data)
      setMode('generate')
      setShowHistory(false)
    },
    onRemove: removeHistoryItem,
  })

  /** 走 qrcode 库的 toCanvas 生成标准带纠错码的二维码 */
  const generateQR = useCallback(async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (!text.trim()) {
      setQrDataUrl('')
      setQrError('')
      return
    }

    try {
      await QRCode.toCanvas(canvas, text, {
        width: size,
        margin: 4,
        errorCorrectionLevel: ecc,
        color: { dark: fgColor, light: bgColor },
      })
      setQrDataUrl(canvas.toDataURL('image/png'))
      setQrError('')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setQrDataUrl('')
      setQrError(
        /code length overflow|too long/i.test(message)
          ? '内容太长，超出当前纠错等级的二维码容量上限'
          : '生成失败：' + message,
      )
    }
  }, [text, size, ecc, fgColor, bgColor])

  // 包含 mode 依赖：从解码模式切回生成模式时 canvas 会重新挂载，需要同步重绘
  useEffect(() => {
    if (mode === 'generate') void generateQR()
  }, [mode, generateQR])

  const downloadQR = () => {
    if (!qrDataUrl) return
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = 'qrcode.png'
    a.click()
  }

  const copyQR = async () => {
    if (!qrDataUrl) return
    try {
      const blob = await (await fetch(qrDataUrl)).blob()
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      showToast('已复制二维码图片')
    } catch {
      showToast('复制失败', 'error')
    }
  }

  const saveToHistoryManual = () => {
    if (!text.trim()) return
    saveHistory(text, text.length > 36 ? text.slice(0, 36) + '…' : text)
    showToast('已收藏到历史记录')
  }

  return (
    <ToolShell
      icon={QrCode}
      title="二维码工作台"
      rail={
        <div className="flex items-center gap-3 w-full">
          <SpringSegmented
            value={mode}
            onChange={setMode}
            motion="liquid"
            size="sm"
            ariaLabel="切换生成或解码模式"
            options={[
              { value: 'generate' as const, label: '生成', icon: QrCode },
              { value: 'decode' as const, label: '解码', icon: ScanLine },
            ]}
          />
          <span className={META}>
            {mode === 'generate'
              ? '输入内容与配色，即时出图'
              : '拖入、选择或直接按 ⌘V / Ctrl+V 粘贴截图识别'}
          </span>
        </div>
      }
      badge={
        mode === 'generate' ? (
          <ToolBadge tone="brand">
            {size} × {size} px · {ecc}
          </ToolBadge>
        ) : undefined
      }
      actions={
        mode === 'generate' ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowHistory(!showHistory)}
              className={showHistory ? BTN_ACTIVE : undefined}
            >
              <History size={14} />
              <span>生成历史</span>
            </Button>
            <Button variant="default" size="sm" onClick={downloadQR} disabled={!qrDataUrl}>
              <Download size={14} />
              <span>导出图片</span>
            </Button>
          </>
        ) : undefined
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="历史内容库"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            setText(item.data)
            setMode('generate')
            setShowHistory(false)
          }}
          onItemContextMenu={openHistoryMenu}
        />
      }
    >
      {mode === 'decode' ? (
        <div className="tool-cascade shrink-0 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 items-start">
          {/* ---------------- 上传区 ---------------- */}
          <ToolCard fill={false}>
            <ToolCardHeader
              title="二维码图片"
              icon={ImageUp}
              meta="PNG / JPG / WebP"
              actions={
                decodePreview ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={clearDecode}
                    title="移除图片"
                    aria-label="移除图片"
                  >
                    <X size={14} />
                  </Button>
                ) : undefined
              }
            />

            <div className="p-4">
              {decodePreview ? (
                <div className="flex items-center justify-center bg-wash rounded-[11px] border border-line-soft p-4">
                  <img
                    src={decodePreview}
                    alt="待解码的二维码"
                    className="max-w-full max-h-[280px] rounded-[9px] bg-white ring-1 ring-line"
                  />
                </div>
              ) : (
                <LiquidDropzone
                  title="拖入二维码图片、点击选择，或直接粘贴截图"
                  hint="支持反色二维码 · 正反两种都会尝试"
                  accept="image/*"
                  onFiles={async (files) => {
                    if (files[0]) await decodeFile(files[0])
                  }}
                  doneLabel="图片已读取"
                />
              )}
            </div>
          </ToolCard>

          {/* ---------------- 解码结果 ---------------- */}
          <ToolCard fill={false}>
            <ToolCardHeader
              title="识别结果"
              sublabel="DECODED"
              meta={decoded ? `版本 ${decoded.version}` : undefined}
              actions={
                <>
                  <PreviewButton
                    title="识别结果"
                    content={() => decoded?.data ?? ''}
                    disabled={!decoded}
                    source="二维码解码"
                  />
                  <CopyButton value={() => decoded?.data ?? ''} disabled={!decoded} />
                </>
              }
            />

            <div className="p-4">
              {decodeError ? (
                <ToolNotice tone="error" icon={FileWarning}>
                  {decodeError}
                </ToolNotice>
              ) : decoding ? (
                <p className={`${META} py-8 text-center`}>正在识别…</p>
              ) : decoded ? (
                <div className="flex flex-col gap-3">
                  <ToolNotice tone="info" icon={ShieldCheck}>
                    识别成功（QR 版本 {decoded.version}）
                  </ToolNotice>
                  <div className="max-h-[240px] overflow-y-auto rounded-[9px] bg-wash border border-line px-3 py-2 font-mono text-[12px] leading-6 text-ink whitespace-pre-wrap break-all select-text">
                    {decoded.data}
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className={META}>{decoded.data.length} 字符</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          setText(decoded.data)
                          setMode('generate')
                        }}
                      >
                        <QrCode size={12} />
                        <span>转去生成</span>
                      </Button>
                      {/^https?:\/\//i.test(decoded.data) && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => platform.shell.openExternal?.(decoded.data)}
                        >
                          <ArrowUpRight size={12} />
                          <span>打开链接</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <ToolEmpty
                  icon={ScanLine}
                  title="等待识别"
                  hint="识别出的内容会显示在这里"
                />
              )}
            </div>
          </ToolCard>
        </div>
      ) : (
        <>
          {qrError && (
            <ToolNotice tone="error" icon={FileWarning}>
              {qrError}
            </ToolNotice>
          )}

          <div className="tool-cascade shrink-0 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 items-start">
            {/* ---------------- 内容与参数 ---------------- */}
            <div className="space-y-4">
              <ToolCard fill={false}>
                <ToolCardHeader title="二维码内容" icon={Type} meta="URL / 文本" />

                <div className="p-4 flex flex-col">
                  <Textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="输入需要转换成二维码的内容…"
                    rows={5}
                    className="min-h-[120px] resize-none text-[13px] leading-6"
                  />
                </div>

                <ToolCardFooter>
                  <span className="font-mono">{text.length} 字符</span>
                </ToolCardFooter>
              </ToolCard>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <ToolCard fill={false}>
                  <ToolCardHeader title="尺寸与纠错" icon={Move} />

                  <div className="p-4 flex flex-col gap-3.5">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[26px] font-semibold text-ink tabular-nums leading-none">
                        {size}
                      </span>
                      <span className="text-[11px] text-ink-muted">px（120 ~ 500）</span>
                    </div>
                    <Slider
                      min={120}
                      max={500}
                      step={20}
                      value={[size]}
                      onValueChange={([v]) => setSize(v)}
                      aria-label="二维码尺寸"
                    />
                    <div className="pt-1 flex flex-col gap-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-ink-muted">纠错等级</span>
                        <span className="text-[11px] font-mono text-ink-muted">{ECC_HINT[ecc]}</span>
                      </div>
                      <SpringSegmented
                        value={ecc}
                        options={ECC_OPTIONS}
                        onChange={setEcc}
                        motion="spring"
                        size="sm"
                        ariaLabel="纠错等级"
                        className="w-fit max-w-full"
                      />
                    </div>
                  </div>
                </ToolCard>

                <ToolCard fill={false}>
                  <ToolCardHeader title="外观配色" icon={Palette} />

                  <div className="p-4 flex flex-col gap-2.5">
                    <label className="flex items-center justify-between gap-3 rounded-[9px] border border-line bg-wash pl-2.5 pr-3 py-2 cursor-pointer hover:border-line-strong transition-colors">
                      <span className="flex items-center gap-2.5">
                        <input
                          type="color"
                          value={fgColor}
                          onChange={(e) => setFgColor(e.target.value)}
                          className="w-7 h-7 rounded-[6px] border-0 bg-transparent cursor-pointer p-0"
                        />
                        <span className="text-xs font-medium text-ink">前景色</span>
                      </span>
                      <span className="text-[11px] font-mono text-ink-muted">{fgColor}</span>
                    </label>

                    <label className="flex items-center justify-between gap-3 rounded-[9px] border border-line bg-wash pl-2.5 pr-3 py-2 cursor-pointer hover:border-line-strong transition-colors">
                      <span className="flex items-center gap-2.5">
                        <input
                          type="color"
                          value={bgColor}
                          onChange={(e) => setBgColor(e.target.value)}
                          className="w-7 h-7 rounded-[6px] border-0 bg-transparent cursor-pointer p-0"
                        />
                        <span className="text-xs font-medium text-ink">背景色</span>
                      </span>
                      <span className="text-[11px] font-mono text-ink-muted">{bgColor}</span>
                    </label>
                  </div>
                </ToolCard>
              </div>
            </div>

            {/* ---------------- 预览 ---------------- */}
            <ToolCard fill={false}>
              <ToolCardHeader
                title="预览"
                meta={`${size} × ${size} px`}
                actions={
                  <CopyImageButton onClick={() => void copyQR()} disabled={!qrDataUrl} />
                }
              />

              <div className="p-6 flex items-center justify-center bg-wash rounded-b-[14px]">
                <div className="max-w-full rounded-[11px] overflow-hidden bg-white p-3 shadow-xs ring-1 ring-line">
                  <canvas ref={canvasRef} className="hidden" />
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="QR Code"
                      className="max-w-full h-auto aspect-square block"
                      style={{ width: size }}
                    />
                  ) : (
                    <div
                      className="max-w-full aspect-square flex items-center justify-center bg-white"
                      style={{ width: size }}
                    >
                      <QrCode size={48} className="text-ink-muted/30 animate-pulse" />
                    </div>
                  )}
                </div>
              </div>
            </ToolCard>
          </div>
        </>
      )}

      {/* 底部动作条 */}
      {mode === 'generate' ? (
        <ToolActionBar info="改内容、纠错或颜色会即时重绘；含纠错码，可直接扫码使用">
          <Tooltip content="把当前内容收藏到历史记录">
            <Button variant="outline" size="sm" onClick={saveToHistoryManual} disabled={!text.trim()}>
              <History size={14} />
              <span>收藏内容</span>
            </Button>
          </Tooltip>
          <Button variant="outline" size="sm" onClick={() => void generateQR()}>
            <RefreshCw size={14} />
            <span>重新生成</span>
          </Button>
        </ToolActionBar>
      ) : (
        <ToolActionBar info="识别在本机完成，图片不会上传到任何服务器">
          {decodePreview && (
            <Button variant="outline" size="sm" onClick={clearDecode}>
              <X size={14} />
              <span>换一张</span>
            </Button>
          )}
          <Button
            variant="default"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageUp size={14} />
            <span>{decodePreview ? '重新选择图片' : '选择图片'}</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void decodeFile(file)
              e.target.value = ''
            }}
          />
        </ToolActionBar>
      )}
    </ToolShell>
  )
}
