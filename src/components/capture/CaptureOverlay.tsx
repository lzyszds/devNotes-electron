import {
  ArrowUpRight,
  Camera,
  Check,
  Circle,
  Download,
  Grid3X3,
  GripVertical,
  Highlighter,
  ListOrdered,
  Pencil,
  Pin,
  Pipette,
  Redo2,
  RotateCcw,
  ScanText,
  ScrollText,
  Square,
  Sun,
  Type,
  Undo2,
  Video,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Button } from '@/components/ui'
import { platform } from '../../platform'
import { isValidSelection, normalizeSelection, physicalSelection, type Selection } from './geometry'
import './capture-overlay.css'

interface CaptureWindowRect {
  x: number
  y: number
  width: number
  height: number
  title: string
}

interface CaptureSession {
  sessionId: string
  displayId: string
  bounds: { x: number; y: number; width: number; height: number }
  imageWidth: number
  imageHeight: number
  shotUrl: string
  windows?: CaptureWindowRect[]
}

type Tool =
  | 'select'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'pen'
  | 'highlighter'
  | 'text'
  | 'step'
  | 'mosaic'
  | 'spotlight'
  | 'eyedropper'

type FillStyle = 'outline' | 'filled'
type MosaicMode = 'pixel' | 'blur'
type BackdropId = 'transparent' | 'sky' | 'peach' | 'mint' | 'dark'
type CaptureMode = 'region' | 'scroll' | 'video'
type Point = { x: number; y: number }
type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

type DragMode =
  | { kind: 'create'; origin: Point }
  | { kind: 'move'; origin: Point; initial: Selection }
  | { kind: 'resize'; handle: ResizeHandle; origin: Point; initial: Selection }
  | { kind: 'annotate'; origin: Point }
  | { kind: 'move-annotation'; id: number; origin: Point; initial: Annotation; moved: boolean }

interface Annotation {
  id: number
  kind: Exclude<Tool, 'select' | 'eyedropper'>
  color: string
  strokeWidth: number
  fillStyle?: FillStyle
  mosaicMode?: MosaicMode
  mosaicSize?: number
  x1: number
  y1: number
  x2: number
  y2: number
  points?: Point[]
  text?: string
  num?: number
}

interface OcrHitLine {
  text: string
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
}

interface TextEditor {
  x: number
  y: number
  editingId?: number
}

const MIN_SELECTION_SIZE = 12

const SWATCH_COLORS = [
  { hex: '#FF5E5B', name: '电光珊瑚' },
  { hex: '#FF9F43', name: '焦糖杏橘' },
  { hex: '#A3E635', name: '萤火青柠' },
  { hex: '#2DD4BF', name: '薄荷冰川' },
  { hex: '#38BDF8', name: '冰透天青' },
  { hex: '#8B5CF6', name: '鸢尾电紫' },
  { hex: '#F472B6', name: '樱莓粉红' },
  { hex: '#141518', name: '曜石炭黑' },
] as const

const STROKE_WIDTHS = [2, 4, 7] as const

const BACKDROP_PRESETS: Record<BackdropId, { label: string; stops: [string, string] | null }> = {
  transparent: { label: '透明底', stops: null },
  sky: { label: '冰川蓝', stops: ['#dbeafe', '#c7d2fe'] },
  peach: { label: '马卡龙桃', stops: ['#fed7aa', '#fbcfe8'] },
  mint: { label: '薄荷青', stops: ['#bbf7d0', '#bae6fd'] },
  dark: { label: '暗夜灰', stops: ['#1e293b', '#0f172a'] },
}

const TOOL_META: Array<{ id: Exclude<Tool, 'select' | 'eyedropper'>; label: string; key: string; icon: typeof Square }> = [
  { id: 'rect', label: '矩形', key: 'R', icon: Square },
  { id: 'ellipse', label: '椭圆', key: 'E', icon: Circle },
  { id: 'arrow', label: '箭头', key: 'A', icon: ArrowUpRight },
  { id: 'pen', label: '画笔', key: 'P', icon: Pencil },
  { id: 'highlighter', label: '荧光笔', key: 'H', icon: Highlighter },
  { id: 'text', label: '文字', key: 'T', icon: Type },
  { id: 'step', label: '步骤序号', key: 'N', icon: ListOrdered },
  { id: 'mosaic', label: '马赛克 / 模糊', key: 'M', icon: Grid3X3 },
  { id: 'spotlight', label: '聚光灯', key: 'S', icon: Sun },
]

const TOOL_DRAWER_LABELS: Record<Tool, string> = {
  select: '选区',
  rect: '矩形',
  ellipse: '椭圆',
  arrow: '箭头',
  pen: '画笔',
  highlighter: '荧光笔',
  text: '文字',
  step: '序号',
  mosaic: '马赛克',
  spotlight: '聚光灯',
  eyedropper: '取色器',
}

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  nw: 'cursor-nwse-resize',
  n: 'cursor-ns-resize',
  ne: 'cursor-nesw-resize',
  e: 'cursor-ew-resize',
  se: 'cursor-nwse-resize',
  s: 'cursor-ns-resize',
  sw: 'cursor-nesw-resize',
  w: 'cursor-ew-resize',
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function pointInSelection(point: Point, sel: Selection): boolean {
  return point.x >= sel.x && point.x <= sel.x + sel.w && point.y >= sel.y && point.y <= sel.y + sel.h
}

function clampPointToSelection(point: Point, sel: Selection): Point {
  return {
    x: clamp(point.x, sel.x, sel.x + sel.w),
    y: clamp(point.y, sel.y, sel.y + sel.h),
  }
}

function moveSelection(initial: Selection, dx: number, dy: number, maxW: number, maxH: number): Selection {
  const x = clamp(initial.x + dx, 0, Math.max(0, maxW - initial.w))
  const y = clamp(initial.y + dy, 0, Math.max(0, maxH - initial.h))
  return { x, y, w: initial.w, h: initial.h }
}

function resizeSelection(
  initial: Selection,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  maxW: number,
  maxH: number,
): Selection {
  let left = initial.x
  let top = initial.y
  let right = initial.x + initial.w
  let bottom = initial.y + initial.h

  if (handle.includes('w')) left = clamp(initial.x + dx, 0, right - MIN_SELECTION_SIZE)
  if (handle.includes('e')) right = clamp(initial.x + initial.w + dx, left + MIN_SELECTION_SIZE, maxW)
  if (handle.includes('n')) top = clamp(initial.y + dy, 0, bottom - MIN_SELECTION_SIZE)
  if (handle.includes('s')) bottom = clamp(initial.y + initial.h + dy, top + MIN_SELECTION_SIZE, maxH)

  return { x: left, y: top, w: right - left, h: bottom - top }
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1)
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function getAnnotationBounds(ann: Annotation, ctx?: CanvasRenderingContext2D | null): Selection {
  if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 0) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const pt of ann.points) {
      if (pt.x < minX) minX = pt.x
      if (pt.y < minY) minY = pt.y
      if (pt.x > maxX) maxX = pt.x
      if (pt.y > maxY) maxY = pt.y
    }
    const pad = Math.max(4, ann.kind === 'highlighter' ? ann.strokeWidth * 2.1 : ann.strokeWidth * 0.6)
    return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
  }
  if (ann.kind === 'step') {
    const r = 13 + ann.strokeWidth * 0.45 + 2
    return { x: ann.x1 - r, y: ann.y1 - r, w: r * 2, h: r * 2 }
  }
  if (ann.kind === 'text') {
    const fs = Math.max(14, ann.strokeWidth * 3.8)
    let tw = (ann.text?.length ?? 1) * fs * 0.85
    if (ctx && ann.text) {
      ctx.save()
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
      tw = ctx.measureText(ann.text).width
      ctx.restore()
    }
    return { x: ann.x1 - 8, y: ann.y1 - fs - 4, w: tw + 16, h: fs + 12 }
  }
  const minX = Math.min(ann.x1, ann.x2)
  const minY = Math.min(ann.y1, ann.y2)
  return { x: minX, y: minY, w: Math.abs(ann.x2 - ann.x1), h: Math.abs(ann.y2 - ann.y1) }
}

function hitTestAnnotation(point: Point, ann: Annotation, ctx?: CanvasRenderingContext2D | null): boolean {
  const tol = Math.max(8, ann.strokeWidth + 5)
  if (ann.kind === 'step') {
    const r = 13 + ann.strokeWidth * 0.45 + 6
    return Math.hypot(point.x - ann.x1, point.y - ann.y1) <= r
  }
  if (ann.kind === 'text') {
    const b = getAnnotationBounds(ann, ctx)
    return point.x >= b.x - 4 && point.x <= b.x + b.w + 4 && point.y >= b.y - 4 && point.y <= b.y + b.h + 4
  }
  if (ann.kind === 'arrow') {
    return pointToSegmentDist(point, { x: ann.x1, y: ann.y1 }, { x: ann.x2, y: ann.y2 }) <= tol
  }
  if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 1) {
    const strokeTol = Math.max(8, (ann.kind === 'highlighter' ? ann.strokeWidth * 2.2 : ann.strokeWidth) + 5)
    for (let i = 1; i < ann.points.length; i += 1) {
      if (pointToSegmentDist(point, ann.points[i - 1], ann.points[i]) <= strokeTol) return true
    }
    return false
  }
  const b = getAnnotationBounds(ann, ctx)
  if (ann.kind === 'mosaic' || ann.kind === 'spotlight' || ann.fillStyle === 'filled') {
    return point.x >= b.x - 4 && point.x <= b.x + b.w + 4 && point.y >= b.y - 4 && point.y <= b.y + b.h + 4
  }
  if (ann.kind === 'rect') {
    const inOuter = point.x >= b.x - tol && point.x <= b.x + b.w + tol && point.y >= b.y - tol && point.y <= b.y + b.h + tol
    if (!inOuter) return false
    const inInner = b.w > tol * 2 && b.h > tol * 2 && point.x >= b.x + tol && point.x <= b.x + b.w - tol && point.y >= b.y + tol && point.y <= b.y + b.h - tol
    return !inInner
  }
  if (ann.kind === 'ellipse') {
    const rx = Math.max(1, b.w / 2)
    const ry = Math.max(1, b.h / 2)
    const cx = b.x + rx
    const cy = b.y + ry
    const nx = (point.x - cx) / rx
    const ny = (point.y - cy) / ry
    const norm = Math.hypot(nx, ny)
    const edgeTol = tol / Math.max(12, Math.min(rx, ry))
    return Math.abs(norm - 1) <= Math.max(0.18, edgeTol)
  }
  return false
}

function translateAnnotation(ann: Annotation, dx: number, dy: number, sel: Selection, ctx?: CanvasRenderingContext2D | null): Annotation {
  const b = getAnnotationBounds(ann, ctx)
  const clampedDx = clamp(dx, sel.x - b.x, sel.x + sel.w - (b.x + b.w))
  const clampedDy = clamp(dy, sel.y - b.y, sel.y + sel.h - (b.y + b.h))
  return {
    ...ann,
    x1: ann.x1 + clampedDx,
    y1: ann.y1 + clampedDy,
    x2: ann.x2 + clampedDx,
    y2: ann.y2 + clampedDy,
    points: ann.points ? ann.points.map((pt) => ({ x: pt.x + clampedDx, y: pt.y + clampedDy })) : undefined,
  }
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  if (rad <= 0) {
    ctx.rect(x, y, w, h)
  } else {
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
  }
  ctx.closePath()
}

/*
 * 聚光灯合并绘制：所有聚光灯洞口共用同一个 evenodd 路径，
 * 避免多个聚光灯互相覆盖压暗，也避免拖拽初期宽高小于圆角半径时 arcTo 产生交叉伪影。
 */
function drawSpotlights(
  ctx: CanvasRenderingContext2D,
  spotlights: Annotation[],
  selection: Selection,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number,
): void {
  if (spotlights.length === 0) return
  const scale = Math.min(scaleX, scaleY)
  const tx = (x: number) => (x - originX) * scaleX
  const ty = (y: number) => (y - originY) * scaleY

  const validRects = spotlights
    .map((ann) => ({
      rx: tx(Math.min(ann.x1, ann.x2)),
      ry: ty(Math.min(ann.y1, ann.y2)),
      rw: Math.abs(ann.x2 - ann.x1) * scaleX,
      rh: Math.abs(ann.y2 - ann.y1) * scaleY,
    }))
    .filter((item) => item.rw >= 2 && item.rh >= 2)

  if (validRects.length === 0) return

  ctx.save()
  ctx.fillStyle = 'rgba(10, 14, 24, 0.56)'
  ctx.beginPath()
  ctx.rect(tx(selection.x), ty(selection.y), selection.w * scaleX, selection.h * scaleY)
  for (const { rx, ry, rw, rh } of validRects) {
    const rad = Math.max(0, Math.min(8 * scale, rw / 2, rh / 2))
    if (rad <= 0) {
      ctx.rect(rx, ry, rw, rh)
    } else {
      ctx.moveTo(rx + rad, ry)
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rad)
      ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rad)
      ctx.arcTo(rx, ry + rh, rx, ry, rad)
      ctx.arcTo(rx, ry, rx + rw, ry, rad)
      ctx.closePath()
    }
  }
  ctx.fill('evenodd')

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
  ctx.lineWidth = 1.8 * scale
  for (const { rx, ry, rw, rh } of validRects) {
    traceRoundedRect(ctx, rx, ry, rw, rh, 8 * scale)
    ctx.stroke()
  }
  ctx.restore()
}

/*
 * 统一标注绘制函数：实时叠加层（CSS 像素）和最终导出画布（Retina 物理像素）共用，
 * 保证所见即所得，含马赛克像素打码/高斯模糊、荧光笔、步骤序号与文字标签。
 */
function drawSingleAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: Annotation,
  sourceCanvas: HTMLCanvasElement | null,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number,
): void {
  const scale = Math.min(scaleX, scaleY)
  const tx = (x: number) => (x - originX) * scaleX
  const ty = (y: number) => (y - originY) * scaleY

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (ann.kind === 'rect') {
    const x = tx(Math.min(ann.x1, ann.x2))
    const y = ty(Math.min(ann.y1, ann.y2))
    const w = Math.abs(ann.x2 - ann.x1) * scaleX
    const h = Math.abs(ann.y2 - ann.y1) * scaleY
    traceRoundedRect(ctx, x, y, w, h, 6 * scale)
    if (ann.fillStyle === 'filled') {
      ctx.fillStyle = `${ann.color}33`
      ctx.fill()
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.stroke()
  } else if (ann.kind === 'ellipse') {
    const cx = tx((ann.x1 + ann.x2) / 2)
    const cy = ty((ann.y1 + ann.y2) / 2)
    const rx = Math.max(1, (Math.abs(ann.x2 - ann.x1) * scaleX) / 2)
    const ry = Math.max(1, (Math.abs(ann.y2 - ann.y1) * scaleY) / 2)
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    if (ann.fillStyle === 'filled') {
      ctx.fillStyle = `${ann.color}33`
      ctx.fill()
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.stroke()
  } else if (ann.kind === 'arrow') {
    const x1 = tx(ann.x1)
    const y1 = ty(ann.y1)
    const x2 = tx(ann.x2)
    const y2 = ty(ann.y2)
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = Math.max(14, ann.strokeWidth * 3.8) * scale
    ctx.strokeStyle = ann.color
    ctx.fillStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.65, y2 - Math.sin(angle) * head * 0.65)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6.5), y2 - head * Math.sin(angle - Math.PI / 6.5))
    ctx.lineTo(x2 - head * 0.72 * Math.cos(angle), y2 - head * 0.72 * Math.sin(angle))
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6.5), y2 - head * Math.sin(angle + Math.PI / 6.5))
    ctx.closePath()
    ctx.fill()
  } else if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 1) {
    ctx.beginPath()
    ctx.moveTo(tx(ann.points[0].x), ty(ann.points[0].y))
    for (let i = 1; i < ann.points.length; i += 1) {
      ctx.lineTo(tx(ann.points[i].x), ty(ann.points[i].y))
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = (ann.kind === 'highlighter' ? ann.strokeWidth * 4.2 : ann.strokeWidth) * scale
    ctx.globalAlpha = ann.kind === 'highlighter' ? 0.36 : 1
    ctx.stroke()
  } else if (ann.kind === 'text' && ann.text) {
    const fs = Math.max(14, ann.strokeWidth * 3.8) * scale
    const px = tx(ann.x1)
    const py = ty(ann.y1)
    ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
    const tw = ctx.measureText(ann.text).width
    traceRoundedRect(ctx, px - 8 * scale, py - fs - 4 * scale, tw + 16 * scale, fs + 12 * scale, 7 * scale)
    ctx.fillStyle = ann.color === '#ffffff' ? 'rgba(20, 24, 36, 0.88)' : 'rgba(255, 255, 255, 0.94)'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.18)'
    ctx.shadowBlur = 8 * scale
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = ann.color
    ctx.lineWidth = 1.4 * scale
    ctx.stroke()
    ctx.fillStyle = ann.color
    ctx.fillText(ann.text, px, py)
  } else if (ann.kind === 'step') {
    const r = (13 + ann.strokeWidth * 0.45) * scale
    const cx = tx(ann.x1)
    const cy = ty(ann.y1)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
    ctx.shadowBlur = 8 * scale
    ctx.shadowOffsetY = 2 * scale
    ctx.fillStyle = ann.color
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.lineWidth = 2 * scale
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    ctx.fillStyle = ann.color === '#ffffff' ? '#141518' : '#ffffff'
    ctx.font = `700 ${Math.round(r * 0.95)}px -apple-system, BlinkMacSystemFont, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(ann.num ?? 1), cx, cy + scale)
  } else if (ann.kind === 'mosaic' && sourceCanvas) {
    const rx = Math.max(0, Math.floor(tx(Math.min(ann.x1, ann.x2))))
    const ry = Math.max(0, Math.floor(ty(Math.min(ann.y1, ann.y2))))
    const rw = Math.min(ctx.canvas.width - rx, Math.ceil(Math.abs(ann.x2 - ann.x1) * scaleX))
    const rh = Math.min(ctx.canvas.height - ry, Math.ceil(Math.abs(ann.y2 - ann.y1) * scaleY))
    if (rw > 2 && rh > 2) {
      if (ann.mosaicMode === 'blur') {
        ctx.save()
        traceRoundedRect(ctx, rx, ry, rw, rh, 6 * scale)
        ctx.clip()
        ctx.filter = `blur(${Math.max(4, Math.round((ann.mosaicSize ?? 11) * 0.75 * scale))}px)`
        ctx.drawImage(
          sourceCanvas,
          originX * (sourceCanvas.width / window.innerWidth),
          originY * (sourceCanvas.height / window.innerHeight),
          ctx.canvas.width * (sourceCanvas.width / (window.innerWidth * scaleX)),
          ctx.canvas.height * (sourceCanvas.height / (window.innerHeight * scaleY)),
          0,
          0,
          ctx.canvas.width,
          ctx.canvas.height,
        )
        ctx.restore()
      } else {
        const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true })
        if (srcCtx) {
          try {
            const sxRatio = sourceCanvas.width / Math.max(1, window.innerWidth)
            const syRatio = sourceCanvas.height / Math.max(1, window.innerHeight)
            const srcX = clamp(Math.floor(Math.min(ann.x1, ann.x2) * sxRatio), 0, sourceCanvas.width - 1)
            const srcY = clamp(Math.floor(Math.min(ann.y1, ann.y2) * syRatio), 0, sourceCanvas.height - 1)
            const srcW = clamp(Math.ceil(Math.abs(ann.x2 - ann.x1) * sxRatio), 1, sourceCanvas.width - srcX)
            const srcH = clamp(Math.ceil(Math.abs(ann.y2 - ann.y1) * syRatio), 1, sourceCanvas.height - srcY)
            const data = srcCtx.getImageData(srcX, srcY, srcW, srcH).data
            const blk = Math.max(6, Math.round((ann.mosaicSize ?? 11) * scale))
            for (let y = 0; y < rh; y += blk) {
              for (let x = 0; x < rw; x += blk) {
                const sampleX = clamp(Math.floor(((x + blk * 0.5) / rw) * srcW), 0, srcW - 1)
                const sampleY = clamp(Math.floor(((y + blk * 0.5) / rh) * srcH), 0, srcH - 1)
                const idx = (sampleY * srcW + sampleX) * 4
                ctx.fillStyle = `rgb(${data[idx]}, ${data[idx + 1]}, ${data[idx + 2]})`
                ctx.fillRect(rx + x, ry + y, Math.min(blk, rw - x), Math.min(blk, rh - y))
              }
            }
          } catch {
            /* 极端情况下画布受限时静默跳过，避免中断叠加层绘制 */
          }
        }
      }
    }
  }

  ctx.restore()
}

function copyTextSafe(text: string): void {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    void navigator.clipboard.writeText(text).catch(() => undefined)
  }
}

export default function CaptureOverlay() {
  const [session, setSession] = useState<CaptureSession | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [hoverWindow, setHoverWindow] = useState<CaptureWindowRect | null>(null)
  const [dragging, setDragging] = useState(false)
  /* 仅在移动/缩放选区框时为 true，用来暂时隐藏工具栏；画笔等标注拖拽时为 false，工具栏不闪 */
  const [adjustingSelection, setAdjustingSelection] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')

  const [ocrStatus, setOcrStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [ocrText, setOcrText] = useState('')
  const [ocrLines, setOcrLines] = useState<OcrHitLine[]>([])
  const [ocrError, setOcrError] = useState('')

  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [captureMode, setCaptureMode] = useState<CaptureMode>('region')
  const [color, setColor] = useState<string>('#FF5E5B')
  const [strokeWidth, setStrokeWidth] = useState<number>(4)
  const [fillStyle, setFillStyle] = useState<FillStyle>('outline')
  const [mosaicMode, setMosaicMode] = useState<MosaicMode>('pixel')
  const [mosaicSize, setMosaicSize] = useState<number>(11)
  const [stepCounter, setStepCounter] = useState<number>(1)

  const [cornerRadius, setCornerRadius] = useState<number>(0)
  const [shadowSize, setShadowSize] = useState<number>(0)
  const [exportBackdrop] = useState<BackdropId>('transparent')

  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<number | null>(null)
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<number | null>(null)
  const [undoStack, setUndoStack] = useState<Annotation[][]>([])
  const [redoStack, setRedoStack] = useState<Annotation[][]>([])
  const [draft, setDraft] = useState<Annotation | null>(null)
  const [textEditor, setTextEditor] = useState<TextEditor | null>(null)
  const [textDraft, setTextDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const [toast, setToast] = useState<string>('')
  /* 用 bottom 锚定工具栏底边：二层上下文抽屉在主指令轨上方展开时，只向上生长，主指令轨原地不动且永不顶出屏幕底边 */
  const [dockPos, setDockPos] = useState<{ left: number; bottom: number }>({ left: 16, bottom: 16 })
  const [dockDragging, setDockDragging] = useState(false)

  const dragModeRef = useRef<DragMode | null>(null)
  const dragRafRef = useRef<number | null>(null)
  const dockDragRef = useRef<{ offsetX: number; offsetBottom: number } | null>(null)
  const dockCustomPosRef = useRef(false)
  const selectionRef = useRef<Selection | null>(null)
  const selectionFrameRef = useRef<HTMLDivElement | null>(null)
  const sizeBadgeRef = useRef<HTMLDivElement | null>(null)
  const sizeBadgeDimRef = useRef<HTMLSpanElement | null>(null)
  const magnifierWrapRef = useRef<HTMLDivElement | null>(null)
  const magPosTextRef = useRef<HTMLSpanElement | null>(null)
  const magHexTextRef = useRef<HTMLSpanElement | null>(null)
  const magSwatchDotRef = useRef<HTMLSpanElement | null>(null)
  const lastMagHexRef = useRef<string>('#3B6CF5')
  const imageRef = useRef<HTMLImageElement | null>(null)
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const magCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const dockWrapRef = useRef<HTMLDivElement | null>(null)
  const toolTrackRef = useRef<HTMLDivElement | null>(null)
  const toolPillRef = useRef<HTMLDivElement | null>(null)
  const pillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const textEditorOpenedAtRef = useRef<number>(0)
  const readyNotifiedRef = useRef<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextAnnotationId = useRef(1)

  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(''), 2000)
  }, [])

  const syncCaptureStyle = useCallback(() => {
    void platform.native.screenshotSettingsGet?.().then((settings) => {
      if (!settings) return
      setCornerRadius(clamp(Math.round(Number(settings.cornerRadius) || 0), 0, 32))
      const nextShadow = typeof settings.shadowSize === 'number'
        ? settings.shadowSize
        : (settings.shadow ? 24 : 0)
      setShadowSize(clamp(Math.round(nextShadow), 0, 48))
    }).catch(() => undefined)
  }, [])

  const updateFrameStyle = useCallback((patch: { cornerRadius?: number; shadowSize?: number }) => {
    const nextRadius = patch.cornerRadius !== undefined ? clamp(Math.round(patch.cornerRadius), 0, 32) : cornerRadius
    const nextShadow = patch.shadowSize !== undefined ? clamp(Math.round(patch.shadowSize), 0, 48) : shadowSize
    setCornerRadius(nextRadius)
    setShadowSize(nextShadow)
    void platform.native.screenshotSettingsSet?.({
      cornerRadius: nextRadius,
      shadow: nextShadow > 0,
      shadowSize: nextShadow,
    }).catch(() => undefined)
  }, [cornerRadius, shadowSize])

  const resetAllState = useCallback(() => {
    setSession(null)
    setSelection(null)
    setHoverWindow(null)
    selectionRef.current = null
    dragModeRef.current = null
    sourceCanvasRef.current = null
    setDragging(false)
    setAdjustingSelection(false)
    setConfirmed(false)
    setError('')
    setOcrStatus('idle')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    setActiveTool('select')
    setCaptureMode('region')
    setAnnotations([])
    setSelectedAnnotationId(null)
    setHoveredAnnotationId(null)
    setUndoStack([])
    setRedoStack([])
    setDraft(null)
    setTextEditor(null)
    setTextDraft('')
    setStepCounter(1)
    setSaving(false)
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current)
      dragRafRef.current = null
    }
    if (magnifierWrapRef.current) magnifierWrapRef.current.style.display = 'none'
    setToast('')
    setDockDragging(false)
    dockDragRef.current = null
    dockCustomPosRef.current = false
    readyNotifiedRef.current = null
  }, [])

  const close = useCallback(() => {
    if (session) platform.native.cancelCaptureSession(session.sessionId)
    else window.close()
  }, [session])

  useEffect(() => {
    syncCaptureStyle()
    const off = platform.native.onCaptureSession((payload) => {
      if (payload === null) {
        resetAllState()
        return
      }
      if (!payload?.sessionId || !payload.shotUrl) {
        setError('截图会话无效')
        return
      }
      syncCaptureStyle()
      setSession((current) => {
        if (current?.sessionId === payload.sessionId) return current
        readyNotifiedRef.current = null
        setError('')
        return payload
      })
    })
    platform.native.requestCaptureSession()
    return off
  }, [resetAllState, syncCaptureStyle])

  useEffect(() => {
    if (!textEditor) return
    const raf = requestAnimationFrame(() => {
      textInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [textEditor])

  /*
   * 等底图完成 GPU 解码、缓存离屏采样画布并经过两帧合成提交后再通知主进程显屏，
   * 确保窗口首帧即为完整底图，无闪烁。
   */
  const notifyReadyWhenPainted = useCallback((sessionId: string) => {
    if (readyNotifiedRef.current === sessionId) return
    readyNotifiedRef.current = sessionId
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        platform.native.notifyCaptureReady(sessionId)
      })
    })
  }, [])

  const onImageLoad = () => {
    if (!session || readyNotifiedRef.current === session.sessionId) return
    const img = imageRef.current
    const sessionId = session.sessionId
    const prepareSourceAndNotify = () => {
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        // 缓存一份视口尺寸的采样画布，供放大镜取色与马赛克实时读取像素，避免重复缩放整张 5K 图
        const canvas = document.createElement('canvas')
        canvas.width = window.innerWidth
        canvas.height = window.innerHeight
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          sourceCanvasRef.current = canvas
        }
      }
      notifyReadyWhenPainted(sessionId)
    }
    if (img && typeof img.decode === 'function') {
      void img.decode().then(prepareSourceAndNotify, prepareSourceAndNotify)
    } else {
      prepareSourceAndNotify()
    }
  }

  const onImageError = () => {
    setError('截图解码失败')
    if (session) notifyReadyWhenPainted(session.sessionId)
  }

  /* 像素放大镜实时采样（全命令式更新 DOM + Canvas，鼠标移动时不触发 React 重渲染） */
  const hideMagnifier = useCallback(() => {
    if (magnifierWrapRef.current) magnifierWrapRef.current.style.display = 'none'
  }, [])

  const updateMagnifierAt = useCallback((clientX: number, clientY: number) => {
    const src = sourceCanvasRef.current
    const wrap = magnifierWrapRef.current
    if (!src || !wrap) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const px = clamp(Math.floor(clientX), 0, src.width - 1)
    const py = clamp(Math.floor(clientY), 0, src.height - 1)
    const ctx = src.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    let hex = lastMagHexRef.current
    try {
      const pixel = ctx.getImageData(px, py, 1, 1).data
      hex = `#${[pixel[0], pixel[1], pixel[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`
      lastMagHexRef.current = hex
    } catch {
      /* 即使底图跨域导致无法读像素，也不允许抛错打断框选事件流 */
    }

    const left = clientX + 18 + 152 > vw ? clientX - 164 : clientX + 18
    const top = clientY + 18 + 132 > vh ? clientY - 138 : clientY + 18
    wrap.style.display = 'block'
    wrap.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
    if (magPosTextRef.current) magPosTextRef.current.textContent = `X:${px} Y:${py}`
    if (magHexTextRef.current) magHexTextRef.current.textContent = hex
    if (magSwatchDotRef.current) magSwatchDotRef.current.style.background = hex

    const magCanvas = magCanvasRef.current
    if (magCanvas) {
      const mCtx = magCanvas.getContext('2d')
      if (mCtx) {
        mCtx.imageSmoothingEnabled = false
        mCtx.clearRect(0, 0, 146, 86)
        mCtx.drawImage(src, px - 12, py - 7, 24, 14, 0, 0, 146, 86)
      }
    }
  }, [])

  /*
   * 纯命令式叠加层重绘：同时供 React useEffect 与拖拽期间的 rAF 快路径调用。
   * 拖拽选区时绕过 React 状态同步，直接更新选区框 DOM 与叠加画布，锁定满帧流畅度。
   */
  const paintOverlayCanvas = useCallback(
    (activeSel: Selection | null, activeHover: CaptureWindowRect | null) => {
      const canvas = overlayCanvasRef.current
      if (!canvas || !session) return
      const dpr = window.devicePixelRatio || 1
      const vw = window.innerWidth
      const vh = window.innerHeight
      if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
        canvas.width = Math.round(vw * dpr)
        canvas.height = Math.round(vh * dpr)
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, vw, vh)

      const hasArea = Boolean(activeSel && (activeSel.w > 2 || activeSel.h > 2))
      const activeRect: Selection | null = hasArea && activeSel
        ? activeSel
        : activeHover
          ? { x: activeHover.x, y: activeHover.y, w: activeHover.width, h: activeHover.height }
          : null
      if (!activeRect) return

      const activeRadius = hasArea ? cornerRadius : 10

      ctx.save()
      ctx.fillStyle = 'rgba(9, 13, 24, 0.48)'
      ctx.fillRect(0, 0, vw, vh)
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = '#000000'
      traceRoundedRect(ctx, activeRect.x, activeRect.y, activeRect.w, activeRect.h, activeRadius)
      ctx.fill()
      ctx.restore()

      if (!hasArea || !activeSel) return

      ctx.save()
      traceRoundedRect(ctx, activeSel.x, activeSel.y, activeSel.w, activeSel.h, cornerRadius)
      ctx.clip()
      const list = draft ? [...annotations, draft] : annotations
      const src = sourceCanvasRef.current
      drawSpotlights(
        ctx,
        list.filter((item) => item.kind === 'spotlight'),
        activeSel,
        0,
        0,
        1,
        1,
      )
      list
        .filter((item) => item.kind !== 'spotlight')
        .forEach((item) => drawSingleAnnotation(ctx, item, src, 0, 0, 1, 1))

      const highlightId = selectedAnnotationId ?? hoveredAnnotationId
      if (highlightId !== null && !draft) {
        const targetAnn = annotations.find((item) => item.id === highlightId)
        if (targetAnn) {
          const b = getAnnotationBounds(targetAnn, ctx)
          ctx.save()
          ctx.strokeStyle = '#3b5bd9'
          ctx.lineWidth = 1.25
          ctx.setLineDash([4, 3])
          traceRoundedRect(ctx, b.x - 3, b.y - 3, b.w + 6, b.h + 6, 4)
          ctx.stroke()
          ctx.restore()
        }
      }
      ctx.restore()
    },
    [annotations, cornerRadius, draft, hoveredAnnotationId, selectedAnnotationId, session],
  )

  /* 拖拽/缩放选区时按每帧一次 rAF 直接同步选区框、尺寸角标与遮罩画布，零 React 重渲染 */
  const scheduleSelectionVisualFlush = useCallback(() => {
    if (dragRafRef.current !== null) return
    dragRafRef.current = requestAnimationFrame(() => {
      dragRafRef.current = null
      const sel = selectionRef.current
      if (!sel) return
      const frameEl = selectionFrameRef.current
      if (frameEl) {
        frameEl.style.transform = `translate3d(${sel.x}px, ${sel.y}px, 0)`
        frameEl.style.width = `${sel.w}px`
        frameEl.style.height = `${sel.h}px`
      }
      const badgeEl = sizeBadgeRef.current
      if (badgeEl) {
        const top = sel.y >= 34 ? sel.y - 30 : sel.y + 8
        const left = clamp(sel.x, 8, Math.max(8, window.innerWidth - 260))
        badgeEl.style.transform = `translate3d(${left}px, ${top}px, 0)`
      }
      if (sizeBadgeDimRef.current) {
        const img = imageRef.current
        const scaleX = img && img.naturalWidth > 0 && window.innerWidth > 0 ? img.naturalWidth / window.innerWidth : 1
        const scaleY = img && img.naturalHeight > 0 && window.innerHeight > 0 ? img.naturalHeight / window.innerHeight : 1
        const pixelW = Math.max(1, Math.round(sel.w * scaleX))
        const pixelH = Math.max(1, Math.round(sel.h * scaleY))
        sizeBadgeDimRef.current.textContent = `${pixelW} × ${pixelH}`
      }
      paintOverlayCanvas(sel, null)
    })
  }, [paintOverlayCanvas])

  useEffect(() => {
    paintOverlayCanvas(selection, !confirmed && !dragging ? hoverWindow : null)
  }, [confirmed, dragging, hoverWindow, paintOverlayCanvas, selection])

  /*
   * 智能贴边定位三岛指令坞（以底边 bottom 锚定）：
   * - 二层上下文抽屉展开/收起时只向上生长，主指令轨不往下掉，全屏截图贴底时也不会被遮挡；
   * - 用户手动拖拽后保持自定义 bottom/left，仅在视口边界内做安全钳制。
   */
  useLayoutEffect(() => {
    if (!confirmed || !selection || adjustingSelection) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const rect = dockWrapRef.current?.getBoundingClientRect()
    const dockW = rect?.width || 780
    const dockH = rect?.height || 88

    if (dockCustomPosRef.current) {
      setDockPos((prev) => ({
        left: clamp(prev.left, 8, Math.max(8, vw - dockW - 8)),
        bottom: clamp(prev.bottom, 8, Math.max(8, vh - dockH - 56)),
      }))
      return
    }

    const gap = 12
    const left = clamp(selection.x + selection.w - dockW, 8, Math.max(8, vw - dockW - 8))
    const deckBottomBelow = selection.y + selection.h + gap + dockH
    let bottom: number

    if (deckBottomBelow <= vh - 10) {
      // 选区下方能完整放下两层固定高度工具栏
      bottom = vh - deckBottomBelow
    } else if (selection.y - gap - dockH >= 56) {
      // 下方不够但上方够：贴在选区上方
      bottom = vh - (selection.y - gap)
    } else {
      // 近全屏选区：贴在选区/屏幕底边内侧
      bottom = clamp(vh - (selection.y + selection.h - 12), 12, Math.max(12, vh - dockH - 56))
    }

    const maxBottom = Math.max(10, vh - dockH - 56)
    setDockPos({ left: Math.round(left), bottom: Math.round(clamp(bottom, 10, maxBottom)) })
  }, [adjustingSelection, confirmed, selection])

  /* 液态滑动胶囊跟踪当前激活的工具按钮 */
  useLayoutEffect(() => {
    const track = toolTrackRef.current
    const pill = toolPillRef.current
    if (!track || !pill || !confirmed || adjustingSelection) return
    const activeBtn = track.querySelector<HTMLButtonElement>('.cap-tbtn.is-active')
    if (!activeBtn) {
      pill.style.opacity = '0'
      return
    }
    const x = activeBtn.offsetLeft
    pill.style.opacity = '1'
    pill.style.width = `${activeBtn.offsetWidth}px`
    pill.style.transform = `translateX(${x}px) scaleX(1.14) scaleY(0.9)`
    if (pillTimerRef.current) clearTimeout(pillTimerRef.current)
    pillTimerRef.current = setTimeout(() => {
      if (toolPillRef.current) {
        toolPillRef.current.style.transform = `translateX(${x}px) scaleX(1) scaleY(1)`
      }
    }, 110)
  }, [activeTool, adjustingSelection, confirmed, ocrStatus])

  const onDockPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    // 点在按钮、滑块或输入框上不触发拖拽，点在拖拽把手或工具栏空白处均可拖动
    if (target.closest('button, input, label')) return
    event.stopPropagation()
    const rect = dockWrapRef.current?.getBoundingClientRect()
    if (!rect) return
    dockDragRef.current = {
      offsetX: event.clientX - rect.left,
      offsetBottom: rect.bottom - event.clientY,
    }
    dockCustomPosRef.current = true
    setDockDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onDockPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dockDragRef.current
    if (!drag) return
    event.stopPropagation()
    const rect = dockWrapRef.current?.getBoundingClientRect()
    const dockW = rect?.width || 780
    const dockH = rect?.height || 48
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = clamp(event.clientX - drag.offsetX, 8, Math.max(8, vw - dockW - 8))
    const bottom = clamp(vh - (event.clientY + drag.offsetBottom), 8, Math.max(8, vh - dockH - 8))
    setDockPos({ left: Math.round(left), bottom: Math.round(bottom) })
  }

  const onDockPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dockDragRef.current) return
    event.stopPropagation()
    dockDragRef.current = null
    setDockDragging(false)
  }

  const selectCaptureMode = (mode: CaptureMode) => {
    if (mode === 'video') {
      showToast('视频录制功能暂未开通，敬请期待')
      return
    }
    if (mode === 'scroll') {
      setCaptureMode('scroll')
      showToast('长截图模式已选中：滚动拼接功能即将接入，当前可先框选区域')
      return
    }
    setCaptureMode('region')
  }

  const pushAnnotations = useCallback((next: Annotation[]) => {
    setUndoStack((current) => [...current, annotations])
    setAnnotations(next)
    setRedoStack([])
  }, [annotations])

  const commitText = () => {
    const text = textDraft.trim()
    if (!textEditor) return
    if (!text) {
      if (textEditor.editingId !== undefined) {
        pushAnnotations(annotations.filter((item) => item.id !== textEditor.editingId))
      }
      setTextEditor(null)
      setTextDraft('')
      return
    }
    if (textEditor.editingId !== undefined) {
      pushAnnotations(
        annotations.map((item) =>
          item.id === textEditor.editingId
            ? { ...item, text, color, strokeWidth, x1: textEditor.x, y1: textEditor.y, x2: textEditor.x, y2: textEditor.y }
            : item,
        ),
      )
      setSelectedAnnotationId(textEditor.editingId)
      setTextEditor(null)
      setTextDraft('')
      return
    }
    const annotation: Annotation = {
      id: nextAnnotationId.current++,
      kind: 'text',
      color,
      strokeWidth,
      x1: textEditor.x,
      y1: textEditor.y,
      x2: textEditor.x,
      y2: textEditor.y,
      text,
    }
    pushAnnotations([...annotations, annotation])
    setSelectedAnnotationId(annotation.id)
    setTextEditor(null)
    setTextDraft('')
  }

  const startResize = (handle: ResizeHandle) => (event: React.MouseEvent) => {
    if (event.button !== 0 || !selectionRef.current) return
    event.stopPropagation()
    dockCustomPosRef.current = false
    dragModeRef.current = {
      kind: 'resize',
      handle,
      origin: { x: event.clientX, y: event.clientY },
      initial: { ...selectionRef.current },
    }
    setAdjustingSelection(true)
    setDragging(true)
  }

  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }

    if (!confirmed) {
      dragModeRef.current = { kind: 'create', origin: point }
      selectionRef.current = { x: point.x, y: point.y, w: 0, h: 0 }
      setSelection(selectionRef.current)
      setAdjustingSelection(true)
      setDragging(true)
      return
    }

    const currentSelection = selectionRef.current
    if (!currentSelection) return

    // 除取色器外，只要点在已有标注上，就可以直接选中并拖动移动位置（QQ 截图手感）
    if (activeTool !== 'eyedropper' && pointInSelection(point, currentSelection)) {
      const ctx = overlayCanvasRef.current?.getContext('2d')
      let hitAnn: Annotation | null = null
      for (let i = annotations.length - 1; i >= 0; i -= 1) {
        if (hitTestAnnotation(point, annotations[i], ctx)) {
          hitAnn = annotations[i]
          break
        }
      }
      if (hitAnn) {
        if (textEditor) commitText()
        setSelectedAnnotationId(hitAnn.id)
        dragModeRef.current = {
          kind: 'move-annotation',
          id: hitAnn.id,
          origin: point,
          initial: { ...hitAnn, points: hitAnn.points ? hitAnn.points.map((pt) => ({ ...pt })) : undefined },
          moved: false,
        }
        setDragging(true)
        return
      }
    }

    setSelectedAnnotationId(null)

    if (activeTool === 'select') {
      if (pointInSelection(point, currentSelection)) {
        dockCustomPosRef.current = false
        dragModeRef.current = {
          kind: 'move',
          origin: point,
          initial: { ...currentSelection },
        }
        setAdjustingSelection(true)
        setDragging(true)
      }
      return
    }

    // 可编辑区域严格限制在框选范围内
    if (!pointInSelection(point, currentSelection)) return

    if (activeTool === 'eyedropper') {
      copyTextSafe(lastMagHexRef.current)
      showToast(`已复制像素色值 ${lastMagHexRef.current}`)
      return
    }

    if (activeTool === 'step') {
      const annotation: Annotation = {
        id: nextAnnotationId.current++,
        kind: 'step',
        color,
        strokeWidth,
        x1: point.x,
        y1: point.y,
        x2: point.x,
        y2: point.y,
        num: stepCounter,
      }
      setStepCounter((n) => n + 1)
      pushAnnotations([...annotations, annotation])
      return
    }

    if (activeTool === 'text') {
      // 阻止 mousedown 默认失焦行为，防止刚聚焦的行内输入框在松手瞬间被 blur 关掉
      event.preventDefault()
      if (textEditor) commitText()
      textEditorOpenedAtRef.current = performance.now()
      setTextEditor({
        x: clamp(point.x, currentSelection.x + 10, Math.max(currentSelection.x + 10, currentSelection.x + currentSelection.w - 80)),
        y: clamp(point.y, currentSelection.y + 24, Math.max(currentSelection.y + 24, currentSelection.y + currentSelection.h - 10)),
      })
      setTextDraft('')
      return
    }

    dragModeRef.current = { kind: 'annotate', origin: point }
    setDraft({
      id: nextAnnotationId.current++,
      kind: activeTool,
      color,
      strokeWidth,
      fillStyle,
      mosaicMode,
      mosaicSize,
      x1: point.x,
      y1: point.y,
      x2: point.x,
      y2: point.y,
      points: activeTool === 'pen' || activeTool === 'highlighter' ? [point] : undefined,
    })
    setDragging(true)
  }

  const onMouseMove = (event: React.MouseEvent) => {
    const point = { x: event.clientX, y: event.clientY }

    if (!confirmed) {
      updateMagnifierAt(point.x, point.y)
      if (!dragging && session?.windows?.length) {
        const hit = session.windows.find(
          (w) => point.x >= w.x && point.x <= w.x + w.width && point.y >= w.y && point.y <= w.y + w.height,
        ) ?? null
        setHoverWindow(hit)
      }
    } else if (activeTool === 'eyedropper') {
      updateMagnifierAt(point.x, point.y)
    } else if (!dragging && selectionRef.current && pointInSelection(point, selectionRef.current)) {
      const ctx = overlayCanvasRef.current?.getContext('2d')
      let hitId: number | null = null
      for (let i = annotations.length - 1; i >= 0; i -= 1) {
        if (hitTestAnnotation(point, annotations[i], ctx)) {
          hitId = annotations[i].id
          break
        }
      }
      setHoveredAnnotationId(hitId)
    } else if (!dragging) {
      setHoveredAnnotationId(null)
    }

    const mode = dragModeRef.current
    if (!dragging || !mode) return

    if (mode.kind === 'move-annotation') {
      if (!selectionRef.current) return
      const dx = point.x - mode.origin.x
      const dy = point.y - mode.origin.y
      if (!mode.moved && Math.hypot(dx, dy) > 2) mode.moved = true
      const ctx = overlayCanvasRef.current?.getContext('2d')
      const movedAnn = translateAnnotation(mode.initial, dx, dy, selectionRef.current, ctx)
      setAnnotations((prev) => prev.map((item) => (item.id === mode.id ? movedAnn : item)))
      return
    }

    if (mode.kind === 'create') {
      const next = normalizeSelection(mode.origin, point)
      selectionRef.current = next
      // 首帧从无到有需要挂载选区 DOM；之后全程走 rAF 命令式更新，松手再同步 React
      if (!selection || (selection.w <= 2 && selection.h <= 2)) {
        setSelection(next)
      } else {
        scheduleSelectionVisualFlush()
      }
      return
    }
    if (mode.kind === 'move') {
      const next = moveSelection(mode.initial, point.x - mode.origin.x, point.y - mode.origin.y, window.innerWidth, window.innerHeight)
      selectionRef.current = next
      scheduleSelectionVisualFlush()
      return
    }
    if (mode.kind === 'resize') {
      const next = resizeSelection(mode.initial, mode.handle, point.x - mode.origin.x, point.y - mode.origin.y, window.innerWidth, window.innerHeight)
      selectionRef.current = next
      scheduleSelectionVisualFlush()
      return
    }

    if (!draft || !selectionRef.current) return
    const sel = selectionRef.current
    const clamped = clampPointToSelection(point, sel)
    if (draft.points) {
      setDraft({ ...draft, points: [...draft.points, clamped], x2: clamped.x, y2: clamped.y })
    } else if (draft.kind === 'ellipse' && event.shiftKey) {
      // 按住 Shift 绘制圆时，以按下点为圆心向外扩展正圆，并钳制在选区范围内
      const cx = mode.origin.x
      const cy = mode.origin.y
      const maxR = Math.max(0, Math.min(cx - sel.x, sel.x + sel.w - cx, cy - sel.y, sel.y + sel.h - cy))
      const r = Math.min(Math.hypot(clamped.x - cx, clamped.y - cy), maxR)
      setDraft({ ...draft, x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r })
    } else {
      setDraft({ ...draft, x1: mode.origin.x, y1: mode.origin.y, x2: clamped.x, y2: clamped.y })
    }
  }

  const onMouseUp = (event: React.MouseEvent) => {
    const mode = dragModeRef.current
    if (!dragging || !mode) return
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current)
      dragRafRef.current = null
    }
    setDragging(false)
    setAdjustingSelection(false)
    dragModeRef.current = null

    if (mode.kind === 'create') {
      const dragDist = Math.hypot(event.clientX - mode.origin.x, event.clientY - mode.origin.y)
      if (dragDist < 8 && hoverWindow) {
        const snapped: Selection = {
          x: hoverWindow.x,
          y: hoverWindow.y,
          w: hoverWindow.width,
          h: hoverWindow.height,
        }
        selectionRef.current = snapped
        setSelection(snapped)
        setHoverWindow(null)
        setConfirmed(true)
        hideMagnifier()
        return
      }
      if (selectionRef.current && isValidSelection(selectionRef.current)) {
        setSelection({ ...selectionRef.current })
        setHoverWindow(null)
        setConfirmed(true)
        hideMagnifier()
      } else {
        setSelection(null)
        selectionRef.current = null
      }
      return
    }
    if (mode.kind === 'move' || mode.kind === 'resize') {
      if (selectionRef.current) setSelection({ ...selectionRef.current })
      return
    }

    if (mode.kind === 'move-annotation') {
      if (mode.moved) {
        // 把移动前的快照压入撤销栈，保证移动操作可撤销/重做
        const beforeMove = annotations.map((item) => (item.id === mode.id ? mode.initial : item))
        setUndoStack((current) => [...current, beforeMove])
        setRedoStack([])
      }
      return
    }

    if (draft) {
      const valid = draft.points
        ? draft.points.length > 2
        : Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 4
      if (valid) pushAnnotations([...annotations, draft])
      setDraft(null)
    }
  }

  const buildExportResult = async (
    current: Selection,
  ): Promise<{ blob: Blob; cssWidth: number; cssHeight: number; padCssX: number; padCssTop: number }> => {
    const image = imageRef.current
    if (!image || !image.complete || image.naturalWidth === 0) throw new Error('截图底图未就绪')
    const displayed = image.getBoundingClientRect()
    const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
    const scaleX = physical.w / current.w
    const scaleY = physical.h / current.h
    const scale = Math.min(scaleX, scaleY)

    const contentCanvas = document.createElement('canvas')
    contentCanvas.width = physical.w
    contentCanvas.height = physical.h
    const contentCtx = contentCanvas.getContext('2d')
    if (!contentCtx) throw new Error('当前环境拿不到画布')
    contentCtx.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, physical.w, physical.h)

    const src = sourceCanvasRef.current
    drawSpotlights(
      contentCtx,
      annotations.filter((item) => item.kind === 'spotlight'),
      current,
      current.x,
      current.y,
      scaleX,
      scaleY,
    )
    annotations
      .filter((item) => item.kind !== 'spotlight')
      .forEach((item) => drawSingleAnnotation(contentCtx, item, src, current.x, current.y, scaleX, scaleY))

    const preset = BACKDROP_PRESETS[exportBackdrop]
    const hasBackdrop = Boolean(preset?.stops)
    const physicalRadius = Math.round(cornerRadius * scale)
    const blur = Math.round(shadowSize * 1.3 * scale)
    const offsetY = Math.round(shadowSize * 0.36 * scale)

    let padX = 0
    let padTop = 0
    let padBottom = 0
    if (hasBackdrop) {
      const base = Math.max(Math.round(32 * scale), Math.round(shadowSize * 1.15 * scale))
      padX = base
      padTop = base
      padBottom = base
    } else if (shadowSize > 0) {
      padX = Math.ceil(blur * 1.25)
      padTop = Math.ceil(blur * 1.0)
      padBottom = Math.ceil(blur * 1.4 + offsetY)
    }

    let outputCanvas = contentCanvas
    if (hasBackdrop || cornerRadius > 0 || shadowSize > 0) {
      outputCanvas = document.createElement('canvas')
      outputCanvas.width = physical.w + padX * 2
      outputCanvas.height = physical.h + padTop + padBottom
      const outCtx = outputCanvas.getContext('2d')
      if (!outCtx) throw new Error('当前环境拿不到输出画布')

      if (hasBackdrop && preset.stops) {
        const g = outCtx.createLinearGradient(0, 0, outputCanvas.width, outputCanvas.height)
        g.addColorStop(0, preset.stops[0])
        g.addColorStop(1, preset.stops[1])
        outCtx.fillStyle = g
        outCtx.fillRect(0, 0, outputCanvas.width, outputCanvas.height)
      }

      if (shadowSize > 0) {
        outCtx.save()
        outCtx.shadowColor = `rgba(10, 16, 30, ${Math.min(0.45, 0.14 + shadowSize * 0.008)})`
        outCtx.shadowBlur = blur
        outCtx.shadowOffsetX = 0
        outCtx.shadowOffsetY = offsetY
        outCtx.fillStyle = '#ffffff'
        traceRoundedRect(outCtx, padX, padTop, physical.w, physical.h, physicalRadius)
        outCtx.fill()
        outCtx.restore()
      }

      outCtx.save()
      traceRoundedRect(outCtx, padX, padTop, physical.w, physical.h, physicalRadius)
      outCtx.clip()
      outCtx.drawImage(contentCanvas, padX, padTop)
      outCtx.restore()
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error('截图编码失败'))), 'image/png')
    })

    return {
      blob,
      cssWidth: Math.round(outputCanvas.width / scaleX),
      cssHeight: Math.round(outputCanvas.height / scaleY),
      padCssX: Math.round(padX / scaleX),
      padCssTop: Math.round(padTop / scaleY),
    }
  }

  const finish = async (destination?: 'translate' | 'screenshot') => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current)) return
    setDragging(false)
    dragModeRef.current = null
    try {
      const { blob } = await buildExportResult(current)
      await platform.native.commitCapture(session.sessionId, await blob.arrayBuffer(), destination)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '裁剪失败')
    }
  }

  const save = async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current) || saving) return
    setSaving(true)
    try {
      const { blob } = await buildExportResult(current)
      const result = await platform.native.saveCapturePng(await blob.arrayBuffer())
      if (result) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const pinToDesktop = async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current)) return
    try {
      const { blob, cssWidth, cssHeight, padCssX, padCssTop } = await buildExportResult(current)
      await platform.native.pinCapture?.({
        sessionId: session.sessionId,
        png: await blob.arrayBuffer(),
        x: session.bounds.x + current.x - padCssX,
        y: session.bounds.y + current.y - padCssTop,
        width: cssWidth,
        height: cssHeight,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '贴图失败')
    }
  }

  /* 截图内无感原位 OCR 识字：按检测框把透明可划选文字直接贴回原图对应位置，不弹独立列表卡片 */
  const runInlineOcr = useCallback(async () => {
    const current = selectionRef.current
    const image = imageRef.current
    if (!current || !isValidSelection(current) || !image || image.naturalWidth === 0) return
    setOcrStatus('running')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    try {
      const displayed = image.getBoundingClientRect()
      const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
      const canvas = document.createElement('canvas')
      canvas.width = physical.w
      canvas.height = physical.h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建识别画布')
      ctx.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, physical.w, physical.h)
      const dataUrl = canvas.toDataURL('image/png')
      const outcome = await platform.native.lightOcr?.(dataUrl, 'cpu', Date.now())
      if (!outcome) {
        setOcrStatus('error')
        setOcrError('当前环境不支持本地文字识别')
        showToast('当前环境不支持本地文字识别')
        return
      }
      if (outcome.status === 'ok') {
        const text = outcome.text.trim()
        const imgW = outcome.imageWidth && outcome.imageWidth > 0 ? outcome.imageWidth : physical.w
        const imgH = outcome.imageHeight && outcome.imageHeight > 0 ? outcome.imageHeight : physical.h
        const mappedLines: OcrHitLine[] = (outcome.lines ?? [])
          .filter((item) => item.text.trim() && item.box && item.box.width > 0 && item.box.height > 0)
          .map((item) => ({
            text: item.text,
            leftPct: clamp((item.box.x / imgW) * 100, 0, 100),
            topPct: clamp((item.box.y / imgH) * 100, 0, 100),
            widthPct: clamp((item.box.width / imgW) * 100, 1, 100),
            heightPct: clamp((item.box.height / imgH) * 100, 1, 100),
          }))
        setOcrStatus('done')
        setOcrText(text)
        setOcrLines(mappedLines)
        if (!text) showToast('未在选区内识别到文字')
      } else if (outcome.status === 'unsupported') {
        setOcrStatus('error')
        setOcrError('本地 OCR 识别引擎未就绪')
        showToast('本地 OCR 识别引擎未就绪')
      } else {
        setOcrStatus('error')
        setOcrError(outcome.reason || '文字识别失败')
        showToast(outcome.reason || '文字识别失败')
      }
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : '文字识别失败'
      setOcrStatus('error')
      setOcrError(msg)
      showToast(msg)
    }
  }, [showToast])

  const resetSelection = () => {
    setConfirmed(false)
    setSelection(null)
    setHoverWindow(null)
    selectionRef.current = null
    dragModeRef.current = null
    setAnnotations([])
    setSelectedAnnotationId(null)
    setHoveredAnnotationId(null)
    setUndoStack([])
    setRedoStack([])
    setDraft(null)
    setTextEditor(null)
    setTextDraft('')
    setStepCounter(1)
    setActiveTool('select')
    setOcrStatus('idle')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    dockCustomPosRef.current = false
    dockDragRef.current = null
    setDockDragging(false)
  }

  const undo = useCallback(() => {
    if (!undoStack.length) return
    const next = undoStack[undoStack.length - 1]
    setUndoStack(undoStack.slice(0, -1))
    setRedoStack([...redoStack, annotations])
    setAnnotations(next)
  }, [annotations, redoStack, undoStack])

  const redo = useCallback(() => {
    if (!redoStack.length) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack(redoStack.slice(0, -1))
    setUndoStack([...undoStack, annotations])
    setAnnotations(next)
  }, [annotations, redoStack, undoStack])

  const selectTool = useCallback((tool: Tool) => {
    setActiveTool((current) => (current === tool ? 'select' : tool))
    if (tool !== 'eyedropper') {
      hideMagnifier()
    }
  }, [hideMagnifier])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (textEditor) {
        if (event.key === 'Enter') {
          event.preventDefault()
          commitText()
        }
        return
      }

      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'c' && confirmed) {
        // 原位 OCR 状态下如果用户划选了文字，Cmd+C 复制划选的文字而不是关闭截图
        const selectedText = window.getSelection()?.toString()
        if (ocrStatus === 'done' && selectedText) {
          event.preventDefault()
          copyTextSafe(selectedText)
          showToast('已复制选中文字')
          return
        }
        event.preventDefault()
        void finish('screenshot')
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 's' && confirmed) {
        event.preventDefault()
        void save()
        return
      }
      if (key === 'c' && (!confirmed || activeTool === 'eyedropper')) {
        copyTextSafe(lastMagHexRef.current)
        showToast(`已复制当前像素色值 ${lastMagHexRef.current}`)
        return
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && confirmed && selectedAnnotationId !== null) {
        event.preventDefault()
        pushAnnotations(annotations.filter((item) => item.id !== selectedAnnotationId))
        setSelectedAnnotationId(null)
        setHoveredAnnotationId(null)
        return
      }
      if (event.key === 'Enter' && confirmed) {
        event.preventDefault()
        void finish()
        return
      }
      if (event.key === 'F3' && confirmed) {
        event.preventDefault()
        void pinToDesktop()
        return
      }
      if (confirmed && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const shortcutMap: Record<string, Tool> = {
          r: 'rect',
          e: 'ellipse',
          a: 'arrow',
          p: 'pen',
          h: 'highlighter',
          t: 'text',
          n: 'step',
          m: 'mosaic',
          s: 'spotlight',
          i: 'eyedropper',
        }
        if (shortcutMap[key]) {
          selectTool(shortcutMap[key])
          return
        }
        if (key === 'o') {
          void runInlineOcr()
          return
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeTool, annotations, close, confirmed, ocrStatus, pushAnnotations, redo, runInlineOcr, selectTool, selectedAnnotationId, showToast, textEditor, undo])

  const onDoubleClick = (event: React.MouseEvent) => {
    if (!confirmed || !selectionRef.current) return
    const point = { x: event.clientX, y: event.clientY }
    if (!pointInSelection(point, selectionRef.current)) return
    // 双击已有文字标注时直接原地重新编辑内容
    const ctx = overlayCanvasRef.current?.getContext('2d')
    for (let i = annotations.length - 1; i >= 0; i -= 1) {
      const ann = annotations[i]
      if (ann.kind === 'text' && hitTestAnnotation(point, ann, ctx)) {
        textEditorOpenedAtRef.current = performance.now()
        setTextEditor({ x: ann.x1, y: ann.y1, editingId: ann.id })
        setTextDraft(ann.text ?? '')
        setColor(ann.color)
        setStrokeWidth(ann.strokeWidth)
        return
      }
    }
    if (activeTool !== 'text') {
      void finish()
    }
  }

  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault()
    if (textEditor) {
      setTextEditor(null)
      setTextDraft('')
    } else if (confirmed) {
      resetSelection()
    } else {
      close()
    }
  }

  if (error) {
    return (
      <main className="cap-root fixed inset-0 flex items-center justify-center bg-ink/85 text-sheet" role="alertdialog" aria-label="截图失败">
        <div className="text-center text-sm">
          <p className="mb-3">{error}</p>
          <Button type="button" variant="secondary" onClick={close}>关闭（Esc）</Button>
        </div>
      </main>
    )
  }

  if (!session) return null

  const hasSelectionArea = Boolean(selection && (selection.w > 2 || selection.h > 2))
  const canAdjustSelection = confirmed && activeTool === 'select'
  const snapPreview = !confirmed && !dragging ? hoverWindow : null
  const displayRect: Selection | null = hasSelectionArea && selection
    ? selection
    : snapPreview
      ? { x: snapPreview.x, y: snapPreview.y, w: snapPreview.width, h: snapPreview.height }
      : null

  const sizeBadge = (() => {
    if (!displayRect) return null
    const img = imageRef.current
    const scaleX = img && img.naturalWidth > 0 && window.innerWidth > 0 ? img.naturalWidth / window.innerWidth : 1
    const scaleY = img && img.naturalHeight > 0 && window.innerHeight > 0 ? img.naturalHeight / window.innerHeight : 1
    const pixelW = Math.max(1, Math.round(displayRect.w * scaleX))
    const pixelH = Math.max(1, Math.round(displayRect.h * scaleY))
    const top = displayRect.y >= 34 ? displayRect.y - 30 : displayRect.y + 8
    const left = clamp(displayRect.x, 8, Math.max(8, window.innerWidth - 260))
    return {
      dim: `${pixelW} × ${pixelH}`,
      windowTitle: snapPreview?.title || '',
      left,
      top,
    }
  })()

  const resizeHandles: Array<{ id: ResizeHandle; style: CSSProperties }> = selection
    ? [
        { id: 'nw', style: { left: selection.x - 5, top: selection.y - 5 } },
        { id: 'n', style: { left: selection.x + selection.w / 2 - 5, top: selection.y - 5 } },
        { id: 'ne', style: { left: selection.x + selection.w - 5, top: selection.y - 5 } },
        { id: 'e', style: { left: selection.x + selection.w - 5, top: selection.y + selection.h / 2 - 5 } },
        { id: 'se', style: { left: selection.x + selection.w - 5, top: selection.y + selection.h - 5 } },
        { id: 's', style: { left: selection.x + selection.w / 2 - 5, top: selection.y + selection.h - 5 } },
        { id: 'sw', style: { left: selection.x - 5, top: selection.y + selection.h - 5 } },
        { id: 'w', style: { left: selection.x - 5, top: selection.y + selection.h / 2 - 5 } },
      ]
    : []

  const strokeSizeIdx = Math.max(0, STROKE_WIDTHS.indexOf(strokeWidth as (typeof STROKE_WIDTHS)[number]))
  const currentTagText = ocrStatus !== 'idle' ? 'OCR' : TOOL_DRAWER_LABELS[activeTool]
  const rootCursor = !confirmed ? 'cursor-crosshair' : activeTool === 'eyedropper' ? 'cursor-crosshair' : 'cursor-default'
  const insideCursor = hoveredAnnotationId !== null
    ? 'cursor-move'
    : canAdjustSelection
      ? 'cursor-move'
      : activeTool === 'text'
        ? 'cursor-text'
        : 'cursor-crosshair'

  return (
    <main
      className={`cap-root fixed inset-0 select-none ${rootCursor}`}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      aria-label="截图框选区域"
    >
      <img
        ref={imageRef}
        src={session.shotUrl}
        crossOrigin="anonymous"
        onLoad={onImageLoad}
        onError={onImageError}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-fill"
      />

      {/* 叠加画布：圆角镂空暗化遮罩 + 选区内的全部标注 */}
      <canvas ref={overlayCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* 选区高亮边框（使用 GPU 合成层 transform 定位，拖拽/缩放时由 rAF 直接驱动零卡顿） */}
      {displayRect && (
        <div
          ref={selectionFrameRef}
          className={`absolute left-0 top-0 z-20 will-change-transform ${snapPreview ? 'cap-snap-frame pointer-events-none border-2 border-cobalt' : `border-[1.5px] border-cobalt ${insideCursor}`}`}
          style={{
            transform: `translate3d(${displayRect.x}px, ${displayRect.y}px, 0)`,
            width: displayRect.w,
            height: displayRect.h,
            borderRadius: snapPreview ? 10 : cornerRadius,
            boxShadow: confirmed && shadowSize > 0
              ? `0 ${Math.round(shadowSize * 0.42)}px ${Math.round(shadowSize * 1.45)}px rgba(8, 12, 24, ${Math.min(0.62, 0.16 + shadowSize * 0.01)}), 0 0 0 1px rgba(255, 255, 255, 0.55)`
              : '0 0 0 1px rgba(255, 255, 255, 0.55)',
          }}
        />
      )}

      {/* 8 向圆点缩放手柄（移动/缩放选区期间暂时隐藏，减少重排，松手立即恢复） */}
      {confirmed && !adjustingSelection && resizeHandles.map(({ id, style }) => (
        <div
          key={id}
          onMouseDown={startResize(id)}
          className={`cap-handle ${HANDLE_CURSORS[id]}`}
          style={style}
        />
      ))}

      {/* 选区左上角尺寸、窗口吸附名与圆角/阴影角标 */}
      {sizeBadge && (
        <div
          ref={sizeBadgeRef}
          className="cap-badge left-0 top-0 z-30 will-change-transform"
          style={{ transform: `translate3d(${sizeBadge.left}px, ${sizeBadge.top}px, 0)` }}
        >
          <span ref={sizeBadgeDimRef}>{sizeBadge.dim}</span>
          {confirmed && <span className="cap-badge-style">R{cornerRadius} · 阴影{shadowSize}</span>}
          {sizeBadge.windowTitle && (
            <span className="max-w-[220px] truncate font-sans font-normal opacity-80">
              · {sizeBadge.windowTitle} (单击捕获)
            </span>
          )}
        </div>
      )}

      {/* 截图选区内无感原位 OCR：扫描光束结束后，透明可划选文字直接贴回原图对应坐标 */}
      {confirmed && selection && (ocrStatus === 'running' || (ocrStatus === 'done' && ocrLines.length > 0)) && (
        <div
          className="absolute z-30 overflow-hidden"
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.w,
            height: selection.h,
            borderRadius: cornerRadius,
            pointerEvents: ocrStatus === 'running' ? 'none' : 'auto',
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {ocrStatus === 'running' && (
            <div
              className="cap-ocr-beam"
              style={{ ['--cap-scan-h' as string]: `${selection.h}px` }}
            />
          )}
          {ocrStatus === 'done' && ocrLines.map((line, idx) => (
            <div
              key={`${idx}-${line.leftPct}-${line.topPct}`}
              className="cap-ocr-hit"
              title={`单击复制：${line.text}`}
              style={{
                left: `${line.leftPct}%`,
                top: `${line.topPct}%`,
                width: `${line.widthPct}%`,
                height: `${line.heightPct}%`,
                fontSize: `${Math.max(10, Math.round((line.heightPct / 100) * selection.h * 0.78))}px`,
              }}
              onClick={() => {
                const selected = window.getSelection()?.toString()
                if (selected) return
                copyTextSafe(line.text)
                showToast(`已复制：${line.text.slice(0, 28)}${line.text.length > 28 ? '...' : ''}`)
              }}
            >
              {line.text}
            </div>
          ))}
        </div>
      )}

      {/* 行内文字标注输入框 */}
      {textEditor && (
        <div
          className="fixed z-60"
          style={{ left: textEditor.x, top: textEditor.y - 20 }}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <input
            ref={textInputRef}
            type="text"
            className="cap-inline-input"
            style={{ color: color === '#ffffff' ? '#141824' : color }}
            value={textDraft}
            onChange={(event) => setTextDraft(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commitText()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                close()
              }
            }}
            onBlur={() => {
              if (performance.now() - textEditorOpenedAtRef.current < 150) {
                requestAnimationFrame(() => textInputRef.current?.focus())
                return
              }
              commitText()
            }}
            placeholder="输入文字，回车确认"
            aria-label="标注文字"
          />
        </div>
      )}

      {/* 像素放大镜（全命令式 transform 驱动，不触发 React 重渲染） */}
      <div
        ref={magnifierWrapRef}
        className="cap-magnifier left-0 top-0 will-change-transform"
        style={{ display: 'none' }}
      >
        <div className="relative h-[86px] w-full overflow-hidden bg-ink">
          <canvas ref={magCanvasRef} width={146} height={86} className="block h-full w-full" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="size-3 border border-sheet/95 shadow-sm" />
          </div>
        </div>
        <div className="flex flex-col gap-0.5 px-2.5 py-1.5 font-mono text-[10.5px] leading-tight">
          <div className="flex items-center justify-between">
            <span ref={magPosTextRef} className="opacity-75">X:0 Y:0</span>
            <span ref={magSwatchDotRef} className="inline-block size-3 rounded-full border border-sheet/40" style={{ background: '#3B6CF5' }} />
          </div>
          <div className="flex items-center justify-between">
            <span ref={magHexTextRef} className="font-semibold">#3B6CF5</span>
            <span className="font-sans text-[9.5px] opacity-60">按 C 复制</span>
          </div>
        </div>
      </div>

      {/* 顶部模式切换工具栏：截图 / 长截图 / 视频（未开通） */}
      <div
        className="cap-top-hud"
        role="toolbar"
        aria-label="截屏模式切换"
        onMouseDown={(event) => event.stopPropagation()}
        onMouseMove={(event) => event.stopPropagation()}
        onMouseUp={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="cap-mode-well" role="tablist" aria-label="截屏模式">
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === 'region'}
            className={`cap-mode-btn ${captureMode === 'region' ? 'is-active' : ''}`}
            onClick={() => selectCaptureMode('region')}
          >
            <Camera className="size-[13px]" aria-hidden="true" />
            <span>截图</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === 'scroll'}
            className={`cap-mode-btn ${captureMode === 'scroll' ? 'is-active' : ''}`}
            onClick={() => selectCaptureMode('scroll')}
          >
            <ScrollText className="size-[13px]" aria-hidden="true" />
            <span>长截图</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="cap-mode-btn is-muted"
            onClick={() => selectCaptureMode('video')}
            title="视频录制功能暂未开通"
          >
            <Video className="size-[13px]" aria-hidden="true" />
            <span>视频</span>
            <span className="cap-mode-tag">未开通</span>
          </button>
        </div>
        {confirmed && (
          <>
            <div className="cap-sep" />
            <button
              type="button"
              className="cap-mode-btn"
              onClick={resetSelection}
              title="重新框选区域"
            >
              <RotateCcw className="size-[13px]" aria-hidden="true" />
              <span>重选</span>
            </button>
          </>
        )}
      </div>

      {/* 轻提示 Toast */}
      {toast && (
        <div className="cap-toast" style={{ top: 58 }} role="status" aria-live="polite">
          <span className="size-2 shrink-0 rounded-full bg-cobalt" />
          <span>{toast}</span>
        </div>
      )}

      {/* 同心胶囊一体式工具栏（移动/缩放选区时先隐藏，松手后在新的选区位置出现，支持拖拽移动） */}
      {confirmed && !adjustingSelection && (
        <div
          ref={dockWrapRef}
          className={`fixed z-40 max-w-[calc(100vw-16px)] ${dragging ? 'pointer-events-none' : ''}`}
          style={{ left: dockPos.left, bottom: dockPos.bottom }}
          onPointerDown={onDockPointerDown}
          onPointerMove={onDockPointerMove}
          onPointerUp={onDockPointerUp}
          onPointerCancel={onDockPointerUp}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="cap-capsule-bar">
            {/* 上层主工具轨：拖拽把手 + 滑动胶囊工具槽 + 撤销重做 + 右侧输出胶囊 */}
            <div className="cap-bar-main">
              <div
                className={`cap-drag-grip ${dockDragging ? 'is-dragging' : ''}`}
                title="拖拽移动工具栏"
                aria-label="拖拽移动工具栏"
              >
                <GripVertical className="size-[14px]" aria-hidden="true" />
              </div>

              <div ref={toolTrackRef} className="cap-tool-track" role="group" aria-label="标注与识别工具">
                <div ref={toolPillRef} className="cap-sliding-pill" style={{ opacity: 0 }} />
                {TOOL_META.map(({ id, label, key, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={`cap-tbtn ${activeTool === id && ocrStatus === 'idle' ? 'is-active' : ''}`}
                    onClick={() => selectTool(id)}
                    data-tip={`${label} (${key})`}
                    aria-label={label}
                    aria-pressed={activeTool === id && ocrStatus === 'idle'}
                  >
                    <Icon className="size-[15.5px]" aria-hidden="true" />
                  </button>
                ))}
                <span className="cap-vsep" />
                <button
                  type="button"
                  className={`cap-tbtn ${ocrStatus !== 'idle' ? 'is-active' : ''}`}
                  onClick={() => {
                    if (ocrStatus === 'done' || ocrStatus === 'error') setOcrStatus('idle')
                    else void runInlineOcr()
                  }}
                  data-tip="OCR 识字 (O)"
                  aria-label="OCR 识字"
                  aria-pressed={ocrStatus !== 'idle'}
                >
                  <ScanText className="size-[15.5px]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`cap-tbtn ${activeTool === 'eyedropper' && ocrStatus === 'idle' ? 'is-active' : ''}`}
                  onClick={() => selectTool('eyedropper')}
                  data-tip="像素取色 (I)"
                  aria-label="像素取色"
                  aria-pressed={activeTool === 'eyedropper' && ocrStatus === 'idle'}
                >
                  <Pipette className="size-[15.5px]" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                className="cap-tbtn"
                onClick={undo}
                disabled={!undoStack.length}
                data-tip="撤销 (⌘Z)"
                aria-label="撤销"
              >
                <Undo2 className="size-[15px]" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="cap-tbtn"
                onClick={redo}
                disabled={!redoStack.length}
                data-tip="重做 (⌘Y)"
                aria-label="重做"
              >
                <Redo2 className="size-[15px]" aria-hidden="true" />
              </button>

              <span className="cap-vsep" />

              <div className="cap-right-cluster" role="group" aria-label="输出操作">
                <div className="cap-action-well">
                  <button
                    type="button"
                    className="cap-tbtn"
                    onClick={() => void pinToDesktop()}
                    data-tip="置顶贴图 (F3)"
                    aria-label="置顶贴图"
                  >
                    <Pin className="size-[14.5px]" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cap-tbtn"
                    onClick={() => void save()}
                    disabled={saving}
                    data-tip="保存 PNG (⌘S)"
                    aria-label="保存 PNG"
                  >
                    <Download className="size-[14.5px]" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cap-tbtn is-danger"
                    onClick={close}
                    data-tip="取消 (Esc)"
                    aria-label="取消"
                  >
                    <X className="size-[14.5px]" aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  className="cap-cta-capsule"
                  onClick={() => void finish()}
                  title="复制并完成 (Enter)"
                >
                  <Check className="size-[14px]" strokeWidth={2.4} aria-hidden="true" />
                  <span>完成</span>
                </button>
              </div>
            </div>

            {/* 下层无缝定高属性条：工具胶囊 + 8 色板 + 3 档线宽滑动槽 + 内联圆角/阴影滑块 */}
            <div className="cap-bar-sub">
              <div className="cap-sub-left">
                <span className="cap-tool-tag">
                  <span className="cap-tag-dot" style={{ background: color }} />
                  <span>{currentTagText}</span>
                </span>

                {ocrStatus !== 'idle' ? (
                  <div className="flex items-center gap-2 text-[11.5px] text-[var(--cap-ink-sec)]">
                    <span>
                      {ocrStatus === 'running'
                        ? '正在原位识别文字...'
                        : ocrStatus === 'done'
                          ? `已识别 ${ocrLines.length} 处文字，直接划选或单击复制`
                          : (ocrError || '识别失败')}
                    </span>
                    {ocrStatus === 'done' && ocrText && (
                      <button
                        type="button"
                        className="cap-sub-chip is-active"
                        onClick={() => {
                          copyTextSafe(ocrText)
                          showToast('已复制全部识别文字')
                        }}
                      >
                        复制全部
                      </button>
                    )}
                    <button
                      type="button"
                      className="cap-sub-chip"
                      onClick={() => setOcrStatus('idle')}
                    >
                      关闭
                    </button>
                  </div>
                ) : activeTool === 'mosaic' ? (
                  <div className="flex items-center gap-2">
                    <div className="cap-tool-track">
                      <button
                        type="button"
                        className={`cap-sub-chip ${mosaicMode === 'pixel' ? 'is-active' : ''}`}
                        onClick={() => setMosaicMode('pixel')}
                      >
                        像素打码
                      </button>
                      <button
                        type="button"
                        className={`cap-sub-chip ${mosaicMode === 'blur' ? 'is-active' : ''}`}
                        onClick={() => setMosaicMode('blur')}
                      >
                        高斯模糊
                      </button>
                    </div>
                    <label className="cap-fx-item text-[11.5px] text-[var(--cap-ink-sec)]">
                      <span>粒度</span>
                      <input
                        type="range"
                        min={6}
                        max={22}
                        value={mosaicSize}
                        onChange={(event) => setMosaicSize(Number(event.target.value))}
                        className="cap-slim-range"
                      />
                      <span className="cap-fx-val">{mosaicSize}</span>
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="cap-swatch-row">
                      {SWATCH_COLORS.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`cap-swatch ${color === swatch.hex ? 'is-active' : ''}`}
                          style={{ background: swatch.hex }}
                          data-tip={swatch.name}
                          aria-label={swatch.name}
                          onClick={() => setColor(swatch.hex)}
                        />
                      ))}
                    </div>

                    <span className="cap-vsep" style={{ height: 14 }} />

                    <div className="cap-size-track" role="group" aria-label="线宽">
                      <div
                        className="cap-size-slider"
                        style={{ transform: `translateX(${strokeSizeIdx * 25}px)` }}
                      />
                      {STROKE_WIDTHS.map((w, idx) => (
                        <button
                          key={w}
                          type="button"
                          className={`cap-size-btn ${strokeWidth === w ? 'is-active' : ''}`}
                          onClick={() => setStrokeWidth(w)}
                          aria-label={`粗细 ${idx + 1}`}
                        >
                          <span
                            className="cap-size-dot"
                            style={{ width: 4 + idx * 3, height: 4 + idx * 3 }}
                          />
                        </button>
                      ))}
                    </div>

                    {(activeTool === 'rect' || activeTool === 'ellipse') && (
                      <div className="cap-tool-track">
                        <button
                          type="button"
                          className={`cap-sub-chip ${fillStyle === 'outline' ? 'is-active' : ''}`}
                          onClick={() => setFillStyle('outline')}
                        >
                          描边
                        </button>
                        <button
                          type="button"
                          className={`cap-sub-chip ${fillStyle === 'filled' ? 'is-active' : ''}`}
                          onClick={() => setFillStyle('filled')}
                        >
                          填充
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="cap-fx-inline">
                <label className="cap-fx-item">
                  <span>圆角</span>
                  <input
                    className="cap-slim-range"
                    type="range"
                    min={0}
                    max={32}
                    value={cornerRadius}
                    onChange={(event) => updateFrameStyle({ cornerRadius: Number(event.target.value) })}
                  />
                  <span className="cap-fx-val">{cornerRadius}px</span>
                </label>
                <label className="cap-fx-item">
                  <span>阴影</span>
                  <input
                    className="cap-slim-range"
                    type="range"
                    min={0}
                    max={48}
                    value={shadowSize}
                    onChange={(event) => updateFrameStyle({ shadowSize: Number(event.target.value) })}
                  />
                  <span className="cap-fx-val">{shadowSize}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
