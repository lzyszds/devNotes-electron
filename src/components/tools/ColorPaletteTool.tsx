import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  History,
  Palette,
  Pipette,
} from 'lucide-react'
import {
  Button,
  CARD_BODY,
  Checkbox,
  CopyButton,
  CopyMorphButton,
  Input,
  PreviewButton,
  Slider,
  SplitPane,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolHistoryOverlay,
  ToolShell,
} from '../ui'
import { useToast } from '../ui/Toast'
import { useToolHistory } from '../../hooks/useToolHistory'
import { useHistoryContextMenu } from '../../hooks/useHistoryContextMenu'

/* ---------------- 颜色空间数学计算 ---------------- */

interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

function rgbToHex({ r, g, b, a }: RGBA): string {
  const toHex = (n: number) => n.toString(16).padStart(2, '0')
  const base = `#${toHex(r)}${toHex(g)}${toHex(b)}`
  if (a < 1) {
    const alphaHex = Math.round(a * 255).toString(16).padStart(2, '0')
    return `${base}${alphaHex}`.toUpperCase()
  }
  return base.toUpperCase()
}

function hexToRgba(hex: string): RGBA | null {
  let cleaned = hex.trim().replace(/^#/, '')
  if (cleaned.length === 3 || cleaned.length === 4) {
    cleaned = cleaned.split('').map((c) => c + c).join('')
  }

  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16)
    const g = parseInt(cleaned.slice(2, 4), 16)
    const b = parseInt(cleaned.slice(4, 6), 16)
    if (isNaN(r) || isNaN(g) || isNaN(b)) return null
    return { r, g, b, a: 1 }
  }

  if (cleaned.length === 8) {
    const r = parseInt(cleaned.slice(0, 2), 16)
    const g = parseInt(cleaned.slice(2, 4), 16)
    const b = parseInt(cleaned.slice(4, 6), 16)
    const a = parseInt(cleaned.slice(6, 8), 16) / 255
    if (isNaN(r) || isNaN(g) || isNaN(b) || isNaN(a)) return null
    return { r, g, b, a: Number(a.toFixed(2)) }
  }

  return null
}

function rgbToHsl({ r, g, b, a }: RGBA): { h: number; s: number; l: number; a: number } {
  const rNorm = r / 255
  const gNorm = g / 255
  const bNorm = b / 255

  const max = Math.max(rNorm, gNorm, bNorm)
  const min = Math.min(rNorm, gNorm, bNorm)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rNorm:
        h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0)
        break
      case gNorm:
        h = (bNorm - rNorm) / d + 2
        break
      case bNorm:
        h = (rNorm - gNorm) / d + 4
        break
    }
    h /= 6
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
    a,
  }
}

/** sRGB 通道（0~255）转线性光 */
function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** 按 Porter-Duff source-over 把半透明前景叠加到不透明底色上，供对比度计算 */
function compositeOver(fg: RGBA, backdrop: { r: number; g: number; b: number }): RGBA {
  const a = Math.min(1, Math.max(0, fg.a))
  return {
    r: Math.round(fg.r * a + backdrop.r * (1 - a)),
    g: Math.round(fg.g * a + backdrop.g * (1 - a)),
    b: Math.round(fg.b * a + backdrop.b * (1 - a)),
    a: 1,
  }
}

/** 计算相对亮度（Relative Luminance, WCAG 2.1） */
function getLuminance({ r, g, b }: RGBA): number {
  const rl = srgbToLinear(r)
  const gl = srgbToLinear(g)
  const bl = srgbToLinear(b)
  return rl * 0.2126 + gl * 0.7152 + bl * 0.0722
}

/** 计算两种不透明颜色之间的对比度（Contrast Ratio: 1 到 21） */
function getContrastRatio(fg: RGBA, bg: RGBA): number {
  const lum1 = getLuminance(fg)
  const lum2 = getLuminance(bg)
  const brightest = Math.max(lum1, lum2)
  const darkest = Math.min(lum1, lum2)
  return Number(((brightest + 0.05) / (darkest + 0.05)).toFixed(2))
}

/**
 * 标准 sRGB -> Linear RGB -> LMS -> OKLab -> OKLCH 换算（Björn Ottosson 规范矩阵）。
 * 之前用线性亮度 + HSL 色相估算，复制到 CSS 里色差很大，现已改为精确公式。
 */
function rgbToOklch({ r, g, b, a }: RGBA): string {
  const rl = srgbToLinear(r)
  const gl = srgbToLinear(g)
  const bl = srgbToLinear(b)

  const l = 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl
  const m = 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl
  const s = 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl

  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_

  const C = Math.sqrt(A * A + B * B)
  const H = C < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360

  const lStr = Number(Math.max(0, Math.min(1, L)).toFixed(3))
  const cStr = Number(C.toFixed(3))
  const hStr = Number(H.toFixed(1))

  return a < 1 ? `oklch(${lStr} ${cStr} ${hStr} / ${a})` : `oklch(${lStr} ${cStr} ${hStr})`
}

/* ---------------- 自绘选色器用的 HSV 换算 ---------------- */

interface HSV {
  h: number
  /** 0~1 */
  s: number
  /** 0~1 */
  v: number
}

/**
 * rgbToHsv：SV 面板要的是「色调 × 饱和度 × 明度」坐标系，与 rgbToHsl 的
 * 明度口径不同（v=max 而 l=(max+min)/2），不能混用。
 */
function rgbToHsv({ r, g, b }: RGBA): HSV {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (max !== min) {
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
        break
      case gn:
        h = ((bn - rn) / d + 2) / 6
        break
      default:
        h = ((rn - gn) / d + 4) / 6
    }
  }
  return {
    h: Math.round(h * 360),
    s: Math.round((max === 0 ? 0 : d / max) * 1000) / 1000,
    v: Math.round(max * 1000) / 1000,
  }
}

/** hue 环向取模，别让 -2 之类悄悄溜进渐变计算 */
function hsvToRgb(h: number, s: number, v: number): RGBA {
  const hh = ((h % 360) + 360) % 360
  const i = Math.floor(hh / 60) % 6
  const f = hh / 60 - Math.floor(hh / 60)
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const table = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [v, p, q],
    [t, p, v],
  ][i]
  return { r: Math.round(table[0] * 255), g: Math.round(table[1] * 255), b: Math.round(table[2] * 255), a: 1 }
}

/**
 * 选色控件统一的「按针拖拽解算」：pointer capture 后持续回调 x/y ∈ [0,1]。
 */
function useAreaDrag(onUpdate: (x: number, y: number) => void) {
  const areaRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)

  const update = useCallback(
    (e: React.PointerEvent) => {
      const rect = areaRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) return
      const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
      const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
      onUpdate(x, y)
    },
    [onUpdate],
  )

  return {
    areaRef,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        e.preventDefault()
        draggingRef.current = true
        areaRef.current?.setPointerCapture(e.pointerId)
        update(e)
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (draggingRef.current) update(e)
      },
      onPointerUp: (e: React.PointerEvent) => {
        draggingRef.current = false
        if (areaRef.current?.hasPointerCapture(e.pointerId)) {
          areaRef.current.releasePointerCapture(e.pointerId)
        }
      },
    },
  }
}

/* 明暗模式都柔和的半透明棋盘格底纹 */
const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.16) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.16) 75%)',
  backgroundSize: '10px 10px',
  backgroundPosition: '0 0, 0 5px, 5px -5px, -5px 0',
} as const

/* 预设调色板 */
const PALETTE_PRESETS = [
  { name: 'Cobalt', hex: '#3B5BD9' },
  { name: 'Indigo', hex: '#4F46E5' },
  { name: 'Sky Blue', hex: '#0EA5E9' },
  { name: 'Emerald', hex: '#10B981' },
  { name: 'Amber', hex: '#F59E0B' },
  { name: 'Rose', hex: '#F43F5E' },
  { name: 'Violet', hex: '#8B5CF6' },
  { name: 'Ink Dark', hex: '#191918' },
  { name: 'Warm Paper', hex: '#F7F6F3' },
]

/* 经典阴影预设 */
const SHADOW_PRESETS = [
  { name: '极简细边', x: 0, y: 1, blur: 3, spread: 0, alpha: 0.08 },
  { name: '柔光卡片', x: 0, y: 4, blur: 12, spread: -2, alpha: 0.12 },
  { name: '浮空模态', x: 0, y: 20, blur: 25, spread: -5, alpha: 0.18 },
  { name: '立体硬阴影', x: 4, y: 4, blur: 0, spread: 0, alpha: 0.9 },
]

const DEFAULT_COLOR: RGBA = { r: 59, g: 91, b: 217, a: 1 }
const DEFAULT_HEX = '#3B5BD9'

/**
 * CSS 颜色与设计工具：
 * 提供颜色空间全格式互转（含精确 OKLCH）、原生吸管、考虑 Alpha 混合的 WCAG 2.1 无障碍校验与 Box-Shadow 生成器。
 */
export default function ColorPaletteTool() {
  const { showToast } = useToast()
  const [color, setColor] = useState<RGBA>(DEFAULT_COLOR)
  const [hexInput, setHexInput] = useState(DEFAULT_HEX)
  const [showHistory, setShowHistory] = useState(false)
  // 只有用户真正调过颜色才写入历史，避免刚打开页面就把默认色写进历史库
  const touchedRef = useRef(false)
  useToolDirty('color-palette', hexInput.toUpperCase() !== DEFAULT_HEX)
  /* 自绘选色器用的 HSV 坐标（SV 面板 / 色相条直接驱动它） */
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(DEFAULT_COLOR))

  // 阴影调节器状态
  const [shadowX, setShadowX] = useState(0)
  const [shadowY, setShadowY] = useState(8)
  const [shadowBlur, setShadowBlur] = useState(24)
  const [shadowSpread, setShadowSpread] = useState(-4)
  const [shadowAlpha, setShadowAlpha] = useState(0.15)
  const [shadowInset, setShadowInset] = useState(false)
  const [shadowUseColor, setShadowUseColor] = useState(false)

  // 历史记录
  const { history, saveHistory, clearHistory, removeHistoryItem } =
    useToolHistory<string>('color-palette')

  // 更新颜色并同步 HSV（syncHex=false 用于手动输入 HEX 期间避免把光标弹到末尾）
  const updateColor = useCallback((next: RGBA, syncHex = true) => {
    touchedRef.current = true
    setColor(next)
    if (syncHex) setHexInput(rgbToHex(next))
    setHsv((prev) => {
      const nextHsv = rgbToHsv(next)
      // 灰阶色没有色相信息（h=0），保住用户此前选的色相，面板才不会跳成红色
      return nextHsv.s > 0 ? nextHsv : { ...nextHsv, h: prev.h }
    })
  }, [])

  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      const parsed = hexToRgba(item.data)
      if (parsed) updateColor(parsed)
      setShowHistory(false)
    },
    onRemove: removeHistoryItem,
  })

  // 派生格式
  const hexValue = useMemo(() => rgbToHex(color), [color])
  const hslValue = useMemo(() => {
    const { h, s, l, a } = rgbToHsl(color)
    return a < 1 ? `hsla(${h}, ${s}%, ${l}%, ${a})` : `hsl(${h}, ${s}%, ${l}%)`
  }, [color])
  const rgbValue = useMemo(() => {
    return color.a < 1
      ? `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`
      : `rgb(${color.r}, ${color.g}, ${color.b})`
  }, [color])
  const oklchValue = useMemo(() => rgbToOklch(color), [color])

  // 无障碍对比度：半透明色分别按浅色/深色表面混合后再算，拉低透明度时数值会如实变化
  const whiteSurfaceColor = useMemo(
    () => compositeOver(color, { r: 255, g: 255, b: 255 }),
    [color],
  )
  const darkSurfaceColor = useMemo(
    () => compositeOver(color, { r: 25, g: 25, b: 24 }),
    [color],
  )
  const whiteRatio = useMemo(
    () => getContrastRatio({ r: 255, g: 255, b: 255, a: 1 }, whiteSurfaceColor),
    [whiteSurfaceColor],
  )
  const darkRatio = useMemo(
    () => getContrastRatio({ r: 25, g: 25, b: 24, a: 1 }, darkSurfaceColor),
    [darkSurfaceColor],
  )

  // 阴影 CSS
  const shadowColorStr = shadowUseColor
    ? `rgba(${color.r}, ${color.g}, ${color.b}, ${shadowAlpha})`
    : `rgba(0, 0, 0, ${shadowAlpha})`
  const shadowValue = `${shadowInset ? 'inset ' : ''}${shadowX}px ${shadowY}px ${shadowBlur}px ${shadowSpread}px ${shadowColorStr}`
  const shadowCss = `box-shadow: ${shadowValue};`

  // SV / 色相条驱动：从 HSV 反推回 RGB 与 hex 全套状态
  const applyHsv = useCallback(
    (next: HSV) => {
      touchedRef.current = true
      setHsv(next)
      const rgb = hsvToRgb(next.h, next.s, next.v)
      const withAlpha = { ...rgb, a: color.a }
      setColor(withAlpha)
      setHexInput(rgbToHex(withAlpha))
    },
    [color.a],
  )

  const svArea = useAreaDrag(
    useCallback((x: number, y: number) => applyHsv({ h: hsv.h, s: x, v: 1 - y }), [applyHsv, hsv.h]),
  )
  const hueArea = useAreaDrag(
    useCallback((x: number) => applyHsv({ h: Math.round(x * 360), s: hsv.s, v: hsv.v }), [
      applyHsv,
      hsv.s,
      hsv.v,
    ]),
  )
  const alphaArea = useAreaDrag(
    useCallback(
      (x: number) => updateColor({ ...color, a: Math.round(x * 100) / 100 }),
      [color, updateColor],
    ),
  )

  // 保存到历史（防抖，仅在用户操作过之后触发）
  useEffect(() => {
    if (!touchedRef.current) return
    const timer = setTimeout(() => {
      saveHistory(hexValue, hexValue)
    }, 600)
    return () => clearTimeout(timer)
  }, [hexValue, saveHistory])

  // 调用浏览器原生吸管
  const handleEyeDropper = async () => {
    if (typeof window !== 'undefined' && 'EyeDropper' in window) {
      try {
        const eyeDropper = new (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex?: string }> } }).EyeDropper()
        const result = await eyeDropper.open()
        if (result?.sRGBHex) {
          const parsed = hexToRgba(result.sRGBHex)
          if (parsed) {
            updateColor(parsed)
            showToast(`已吸取颜色：${result.sRGBHex}`, 'default')
          }
        }
      } catch {
        // 用户取消或未授权
      }
    } else {
      showToast('当前环境不支持屏幕吸管 API', 'error')
    }
  }

  const hasEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window

  return (
    <ToolShell
      icon={Palette}
      title="CSS 颜色与设计"
      badge={<ToolBadge tone="brand">{hexValue}</ToolBadge>}
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowHistory(true)}
        >
          <History size={13} />
          <span>历史</span>
        </Button>
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="调色历史库"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            const parsed = hexToRgba(item.data)
            if (parsed) updateColor(parsed)
            setShowHistory(false)
          }}
          onItemContextMenu={openHistoryMenu}
          renderItemTitle={(item) => (
            <div className="flex items-center gap-2">
              <span
                className="w-4 h-4 rounded-md border border-line shrink-0"
                style={{ backgroundColor: item.data }}
              />
              <span className="font-mono font-medium">{item.data}</span>
            </div>
          )}
        />
      }
    >
      <SplitPane
        storageKey="color-palette"
        className="tool-cascade gap-4"
        paneLabels={['取色', '阴影']}
        left={
          <div className="flex flex-col gap-4">
            <ToolCard>
              <ToolCardHeader
                title="颜色调节与转换"
                actions={
                  <div className="flex items-center gap-1.5">
                    <PreviewButton
                      title="颜色格式与阴影 CSS"
                      content={() =>
                        [
                          `HEX    ${hexValue}`,
                          `RGB    ${rgbValue}`,
                          `HSL    ${hslValue}`,
                          `OKLCH  ${oklchValue}`,
                          '',
                          `阴影 CSS:\n${shadowCss}`,
                        ].join('\n')
                      }
                      source={hexValue}
                    />
                    {hasEyeDropper && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={handleEyeDropper}
                      >
                        <Pipette size={12} />
                        <span>屏幕吸管</span>
                      </Button>
                    )}
                  </div>
                }
              />
              <div className={CARD_BODY}>
                {/* 自绘选色区：标准三层 SV 面板 + 色相条 + 透明度条（轨道裁切与滑块分离，防止端点被切半） */}
                <div className="space-y-3">
                  {/* SV 面板：底色(纯色相) + 白色水平渐变 + 黑色垂直渐变，与 Figma / DevTools 口径一致 */}
                  <div
                    ref={svArea.areaRef}
                    {...svArea.handlers}
                    className="relative h-36 rounded-[11px] touch-none cursor-crosshair select-none"
                  >
                    <div
                      className="absolute inset-0 rounded-[11px] overflow-hidden ring-1 ring-inset ring-line"
                      style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
                    >
                      <div
                        className="absolute inset-0"
                        style={{ background: 'linear-gradient(to right, #ffffff 0%, rgba(255,255,255,0) 100%)' }}
                      />
                      <div
                        className="absolute inset-0"
                        style={{ background: 'linear-gradient(to top, #000000 0%, rgba(0,0,0,0) 100%)' }}
                      />
                    </div>
                    <div
                      className="absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.38),0_0_0_1px_rgba(0,0,0,0.18)] pointer-events-none"
                      style={{
                        left: `clamp(8px, ${(hsv.s * 100).toFixed(2)}%, calc(100% - 8px))`,
                        top: `clamp(8px, ${((1 - hsv.v) * 100).toFixed(2)}%, calc(100% - 8px))`,
                        backgroundColor: `rgb(${color.r}, ${color.g}, ${color.b})`,
                      }}
                    />
                  </div>

                  {/* 色相条：内层裁圆角，滑块挂外层并 clamp 在两端内侧 */}
                  <div
                    ref={hueArea.areaRef}
                    {...hueArea.handlers}
                    className="relative h-4 flex items-center touch-none cursor-pointer select-none"
                  >
                    <div
                      className="w-full h-3 rounded-full ring-1 ring-inset ring-line"
                      style={{
                        background:
                          'linear-gradient(to right, #ff0000 0%, #ffff00 16.67%, #00ff00 33.33%, #00ffff 50%, #0000ff 66.67%, #ff00ff 83.33%, #ff0000 100%)',
                      }}
                    />
                    <div
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.35),0_0_0_1px_rgba(0,0,0,0.15)] pointer-events-none"
                      style={{
                        left: `clamp(8px, ${((hsv.h / 360) * 100).toFixed(2)}%, calc(100% - 8px))`,
                        backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
                      }}
                    />
                  </div>

                  {/* 透明度条：轨道独立裁切，滑块在轨道外渲染，100%/0% 时完整不被裁 */}
                  <div className="flex items-center gap-2.5">
                    <div
                      ref={alphaArea.areaRef}
                      {...alphaArea.handlers}
                      className="relative flex-1 h-4 flex items-center touch-none cursor-pointer select-none"
                    >
                      <div className="relative w-full h-3 rounded-full overflow-hidden ring-1 ring-inset ring-line">
                        <div className="absolute inset-0" style={CHECKERBOARD_STYLE} />
                        <div
                          className="absolute inset-0"
                          style={{ background: `linear-gradient(to right, transparent, rgb(${color.r}, ${color.g}, ${color.b}))` }}
                        />
                      </div>
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.35),0_0_0_1px_rgba(0,0,0,0.15)] pointer-events-none"
                        style={{
                          left: `clamp(8px, ${(color.a * 100).toFixed(1)}%, calc(100% - 8px))`,
                          backgroundColor: rgbValue,
                        }}
                      />
                    </div>
                    <span className="text-xs font-mono text-ink-muted w-10 text-right shrink-0 tabular-nums">
                      {Math.round(color.a * 100)}%
                    </span>
                  </div>
                </div>

                {/* 大色块预览 + HEX 输入 */}
                <div className="flex gap-3 items-center mt-3.5">
                  <div className="relative w-12 h-12 rounded-[11px] border border-line overflow-hidden shrink-0">
                    <div className="absolute inset-0" style={CHECKERBOARD_STYLE} />
                    <div
                      className="absolute inset-0 transition-colors"
                      style={{ backgroundColor: rgbValue }}
                    />
                  </div>

                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-ink-muted w-10 shrink-0">HEX</span>
                      <Input
                        type="text"
                        value={hexInput}
                        onChange={(e) => {
                          const raw = e.target.value
                          setHexInput(raw)
                          const parsed = hexToRgba(raw)
                          if (parsed) updateColor(parsed, false)
                        }}
                        onBlur={() => setHexInput(hexValue)}
                        aria-label="HEX 颜色值"
                        className="flex-1 h-8 px-2.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* 格式转换列表 */}
                <div className="space-y-2 border-t border-line-soft pt-3 mt-3.5">
                  {[
                    { label: 'HEX', val: hexValue },
                    { label: 'RGB', val: rgbValue },
                    { label: 'HSL', val: hslValue },
                    { label: 'OKLCH', val: oklchValue },
                    { label: 'CSS Var', val: `--color: ${hexValue};` },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-[9px] bg-wash border border-line-soft text-xs"
                    >
                      <span className="font-semibold text-ink-muted w-14 shrink-0">{item.label}</span>
                      <code className="flex-1 font-mono text-ink truncate px-2 select-all">
                        {item.val}
                      </code>
                      <CopyButton value={item.val} label={`复制 ${item.label}`} size={13} />
                    </div>
                  ))}
                </div>

                {/* 推荐预设色彩 */}
                <div className="mt-4 pt-3 border-t border-line-soft">
                  <div className="text-[11px] font-semibold text-ink-muted mb-2">常用设计预设</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PALETTE_PRESETS.map((p) => (
                      <Button
                        key={p.hex}
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          const parsed = hexToRgba(p.hex)
                          if (parsed) updateColor(parsed)
                        }}
                        className="justify-start gap-1.5 px-2 min-w-0 font-normal"
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-line-strong shrink-0"
                          style={{ backgroundColor: p.hex }}
                        />
                        <span className="text-[11px] text-ink truncate">{p.name}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </ToolCard>
          </div>
        }
        right={
          <div className="flex flex-col gap-4">
            <ToolCard>
              <ToolCardHeader
                title="CSS Box-Shadow 阴影可视化生成器"
                actions={
                  <CopyMorphButton
                    value={shadowCss}
                    label="复制 CSS"
                    copiedLabel="已复制 CSS"
                    mono={false}
                  />
                }
              />
              <div className={CARD_BODY}>
                {/* 实时阴影预览区 */}
                <div className="h-36 rounded-[11px] border border-line bg-wash flex items-center justify-center p-5 mb-4">
                  <div
                    className="w-32 h-20 rounded-[11px] bg-sheet border border-line flex items-center justify-center text-xs font-semibold text-ink transition-all"
                    style={{ boxShadow: shadowValue }}
                  >
                    阴影卡片
                  </div>
                </div>

                {/* 滑块调节面板：统一使用设计系统 Slider */}
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink-muted w-16 shrink-0">X 轴偏移</span>
                    <Slider
                      min={-40}
                      max={40}
                      step={1}
                      value={[shadowX]}
                      onValueChange={([v]) => setShadowX(v)}
                      aria-label="X 轴偏移"
                      className="flex-1"
                    />
                    <span className="text-xs font-mono text-ink-muted w-12 text-right tabular-nums">{shadowX}px</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink-muted w-16 shrink-0">Y 轴偏移</span>
                    <Slider
                      min={-40}
                      max={40}
                      step={1}
                      value={[shadowY]}
                      onValueChange={([v]) => setShadowY(v)}
                      aria-label="Y 轴偏移"
                      className="flex-1"
                    />
                    <span className="text-xs font-mono text-ink-muted w-12 text-right tabular-nums">{shadowY}px</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink-muted w-16 shrink-0">模糊半径</span>
                    <Slider
                      min={0}
                      max={60}
                      step={1}
                      value={[shadowBlur]}
                      onValueChange={([v]) => setShadowBlur(v)}
                      aria-label="模糊半径"
                      className="flex-1"
                    />
                    <span className="text-xs font-mono text-ink-muted w-12 text-right tabular-nums">{shadowBlur}px</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink-muted w-16 shrink-0">扩散半径</span>
                    <Slider
                      min={-20}
                      max={30}
                      step={1}
                      value={[shadowSpread]}
                      onValueChange={([v]) => setShadowSpread(v)}
                      aria-label="扩散半径"
                      className="flex-1"
                    />
                    <span className="text-xs font-mono text-ink-muted w-12 text-right tabular-nums">{shadowSpread}px</span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink-muted w-16 shrink-0">不透明度</span>
                    <Slider
                      min={1}
                      max={100}
                      step={1}
                      value={[Math.round(shadowAlpha * 100)]}
                      onValueChange={([v]) => setShadowAlpha(Number((v / 100).toFixed(2)))}
                      aria-label="不透明度"
                      className="flex-1"
                    />
                    <span className="text-xs font-mono text-ink-muted w-12 text-right tabular-nums">
                      {Math.round(shadowAlpha * 100)}%
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-line-soft flex-wrap gap-2">
                    <div className="flex items-center gap-3 flex-wrap">
                      <Checkbox
                        size="sm"
                        checked={shadowInset}
                        onChange={setShadowInset}
                        label={<span className="text-xs font-medium text-ink">内阴影 (inset)</span>}
                      />
                      <Checkbox
                        size="sm"
                        checked={shadowUseColor}
                        onChange={setShadowUseColor}
                        label={<span className="text-xs font-medium text-ink">使用当前色</span>}
                      />
                    </div>

                    <div className="flex gap-1.5 flex-wrap">
                      {SHADOW_PRESETS.map((preset) => (
                        <Button
                          key={preset.name}
                          variant="secondary"
                          size="xs"
                          onClick={() => {
                            setShadowX(preset.x)
                            setShadowY(preset.y)
                            setShadowBlur(preset.blur)
                            setShadowSpread(preset.spread)
                            setShadowAlpha(preset.alpha)
                            setShadowInset(false)
                          }}
                        >
                          {preset.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 生成的代码预览 */}
                <div className="mt-3.5 p-2.5 rounded-[9px] bg-wash border border-line text-ink font-mono text-xs select-all">
                  <code>{shadowCss}</code>
                </div>
              </div>
            </ToolCard>

            {/* 无障碍对比度卡片：考虑半透明混合后的实际表面颜色 */}
            <ToolCard>
              <ToolCardHeader
                title="WCAG 2.1 无障碍色彩可读性评分"
                meta={color.a < 1 ? `已按 ${Math.round(color.a * 100)}% 不透明度合成` : undefined}
              />
              <div className={CARD_BODY}>
                <div className="grid grid-cols-2 gap-3">
                  {/* 白底叠加后配白字 */}
                  <div
                    className="p-3.5 rounded-[11px] border border-line flex flex-col justify-between h-24 transition-colors"
                    style={{
                      backgroundColor: `rgb(${whiteSurfaceColor.r}, ${whiteSurfaceColor.g}, ${whiteSurfaceColor.b})`,
                      color: '#FFFFFF',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">白字预览</span>
                      <span className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-black/25">
                        {whiteRatio} : 1
                      </span>
                    </div>
                    <div className="text-[11px] opacity-90">正文可读性演示文本</div>
                    <div className="flex gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          whiteRatio >= 4.5 ? 'bg-jade/90 text-white' : 'bg-danger/90 text-white'
                        }`}
                      >
                        AA {whiteRatio >= 4.5 ? '通过' : '未通过'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          whiteRatio >= 7 ? 'bg-jade/90 text-white' : 'bg-black/30 text-white'
                        }`}
                      >
                        AAA {whiteRatio >= 7 ? '通过' : '未达标'}
                      </span>
                    </div>
                  </div>

                  {/* 深底叠加后配黑字 */}
                  <div
                    className="p-3.5 rounded-[11px] border border-line flex flex-col justify-between h-24 transition-colors"
                    style={{
                      backgroundColor: `rgb(${darkSurfaceColor.r}, ${darkSurfaceColor.g}, ${darkSurfaceColor.b})`,
                      color: '#191918',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">黑字预览</span>
                      <span className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-white/55">
                        {darkRatio} : 1
                      </span>
                    </div>
                    <div className="text-[11px] opacity-90">正文可读性演示文本</div>
                    <div className="flex gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          darkRatio >= 4.5 ? 'bg-jade text-white' : 'bg-danger text-white'
                        }`}
                      >
                        AA {darkRatio >= 4.5 ? '通过' : '未通过'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          darkRatio >= 7 ? 'bg-jade text-white' : 'bg-black/20 text-white'
                        }`}
                      >
                        AAA {darkRatio >= 7 ? '通过' : '未达标'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </ToolCard>
          </div>
        }
      />
    </ToolShell>
  )
}
