import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Download,
  Grid3X3,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Button, FloatingDock, Input } from '@/components/ui'
import { platform } from '../../platform'
import { isValidSelection, normalizeSelection, physicalSelection, type Selection } from './geometry'

interface CaptureSession {
  sessionId: string
  displayId: string
  imageWidth: number
  imageHeight: number
  shotUrl: string
}

type Tool = 'select' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'pen' | 'text' | 'mosaic'
type AnnotationColor = 'accent' | 'danger' | 'ochre'
type Point = { x: number; y: number }
type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
type DragMode =
  | { kind: 'create'; origin: Point }
  | { kind: 'move'; origin: Point; initial: Selection }
  | { kind: 'resize'; handle: ResizeHandle; origin: Point; initial: Selection }
  | { kind: 'annotate'; origin: Point }

const MIN_SELECTION_SIZE = 8

const CORNER_RADIUS_OPTIONS = [
  { value: 0, label: '直角' },
  { value: 8, label: '8' },
  { value: 12, label: '12' },
  { value: 16, label: '16' },
  { value: 24, label: '24' },
] as const

const SHADOW_SIZE_OPTIONS = [
  { value: 0, label: '无' },
  { value: 12, label: '小' },
  { value: 24, label: '中' },
  { value: 40, label: '大' },
] as const

function clampPointToSelection(point: Point, sel: Selection): Point {
  return {
    x: clamp(point.x, sel.x, sel.x + sel.w),
    y: clamp(point.y, sel.y, sel.y + sel.h),
  }
}

function traceRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.floor(Math.min(width, height) / 2)))
  context.beginPath()
  if (r === 0) {
    context.rect(x, y, width, height)
  } else {
    context.roundRect(x, y, width, height, r)
  }
  context.closePath()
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

function pointInSelection(point: Point, sel: Selection): boolean {
  return point.x >= sel.x && point.x <= sel.x + sel.w && point.y >= sel.y && point.y <= sel.y + sel.h
}

type Annotation = Selection & {
  id: number
  kind: Exclude<Tool, 'select'>
  color: AnnotationColor
  points?: Point[]
  text?: string
}

type TextEditor = { x: number; y: number }

const colorVars: Record<AnnotationColor, string> = {
  accent: 'var(--cf-accent)',
  danger: 'var(--cf-danger)',
  ochre: 'var(--cf-ochre)',
}

const toolLabels: Record<Tool, string> = {
  select: '选择',
  rect: '矩形',
  ellipse: '椭圆',
  line: '直线',
  arrow: '箭头',
  pen: '画笔',
  text: '文字',
  mosaic: '马赛克',
}

function annotationBounds(points: Point[]): Selection {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

function colorValue(color: AnnotationColor): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--cf-${color === 'accent' ? 'accent' : color}`).trim()
}

function drawArrow(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, head: number): void {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  context.beginPath()
  context.moveTo(x1, y1)
  context.lineTo(x2, y2)
  context.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6))
  context.moveTo(x2, y2)
  context.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6))
  context.stroke()
}

function drawAnnotations(
  context: CanvasRenderingContext2D,
  annotations: Annotation[],
  selection: Selection,
  scaleX: number,
  scaleY: number,
): void {
  const point = (x: number, y: number) => ({
    x: (x - selection.x) * scaleX,
    y: (y - selection.y) * scaleY,
  })

  for (const annotation of annotations) {
    context.save()
    context.strokeStyle = colorValue(annotation.color)
    context.fillStyle = colorValue(annotation.color)
    context.lineWidth = Math.max(2, 3 * Math.min(scaleX, scaleY))
    context.lineCap = 'round'
    context.lineJoin = 'round'
    const start = point(annotation.x, annotation.y)
    const end = point(annotation.x + annotation.w, annotation.y + annotation.h)

    if (annotation.kind === 'rect') {
      context.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y)
    } else if (annotation.kind === 'ellipse') {
      context.beginPath()
      context.ellipse(
        (start.x + end.x) / 2,
        (start.y + end.y) / 2,
        Math.abs(end.x - start.x) / 2,
        Math.abs(end.y - start.y) / 2,
        0,
        0,
        Math.PI * 2,
      )
      context.stroke()
    } else if (annotation.kind === 'line') {
      context.beginPath()
      context.moveTo(start.x, start.y)
      context.lineTo(end.x, end.y)
      context.stroke()
    } else if (annotation.kind === 'arrow') {
      drawArrow(context, start.x, start.y, end.x, end.y, 14 * Math.min(scaleX, scaleY))
    } else if (annotation.kind === 'pen' && annotation.points?.length) {
      context.beginPath()
      annotation.points.forEach((item, index) => {
        const next = point(item.x, item.y)
        if (index === 0) context.moveTo(next.x, next.y)
        else context.lineTo(next.x, next.y)
      })
      context.stroke()
    } else if (annotation.kind === 'text' && annotation.text) {
      context.font = `600 ${Math.max(14, 18 * Math.min(scaleX, scaleY))}px -apple-system, BlinkMacSystemFont, sans-serif`
      context.fillText(annotation.text, start.x, start.y + Math.max(18, 22 * Math.min(scaleX, scaleY)))
    } else if (annotation.kind === 'mosaic') {
      const width = Math.max(1, Math.round(end.x - start.x))
      const height = Math.max(1, Math.round(end.y - start.y))
      const sourceX = Math.max(0, Math.min(context.canvas.width - 1, Math.round(start.x)))
      const sourceY = Math.max(0, Math.min(context.canvas.height - 1, Math.round(start.y)))
      const safeWidth = Math.max(1, Math.min(width, context.canvas.width - sourceX))
      const safeHeight = Math.max(1, Math.min(height, context.canvas.height - sourceY))
      const image = context.getImageData(sourceX, sourceY, safeWidth, safeHeight)
      const block = Math.max(8, Math.round(12 * Math.min(scaleX, scaleY)))
      for (let y = 0; y < height; y += block) {
        for (let x = 0; x < width; x += block) {
          const sample = ((Math.min(y + Math.floor(block / 2), safeHeight - 1) * safeWidth) + Math.min(x + Math.floor(block / 2), safeWidth - 1)) * 4
          context.fillStyle = `rgb(${image.data[sample]}, ${image.data[sample + 1]}, ${image.data[sample + 2]})`
          context.fillRect(sourceX + x, sourceY + y, Math.min(block, safeWidth - x), Math.min(block, safeHeight - y))
        }
      }
    }
    context.restore()
  }
}

function annotationStyle(annotation: Annotation): CSSProperties {
  return {
    left: annotation.x,
    top: annotation.y,
    width: annotation.w,
    height: annotation.h,
    borderColor: colorVars[annotation.color],
    color: colorVars[annotation.color],
  }
}

function arrowLines(annotation: Annotation): [Point, Point, Point, Point] {
  const angle = Math.atan2(annotation.h, annotation.w)
  const head = 14
  const left = {
    x: annotation.x + annotation.w - head * Math.cos(angle - Math.PI / 6),
    y: annotation.y + annotation.h - head * Math.sin(angle - Math.PI / 6),
  }
  const right = {
    x: annotation.x + annotation.w - head * Math.cos(angle + Math.PI / 6),
    y: annotation.y + annotation.h - head * Math.sin(angle + Math.PI / 6),
  }
  return [
    { x: annotation.x, y: annotation.y },
    { x: annotation.x + annotation.w, y: annotation.y + annotation.h },
    left,
    right,
  ]
}

export default function CaptureOverlay() {
  const [session, setSession] = useState<CaptureSession | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [dragging, setDragging] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [color, setColor] = useState<AnnotationColor>('accent')
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [undoStack, setUndoStack] = useState<Annotation[][]>([])
  const [redoStack, setRedoStack] = useState<Annotation[][]>([])
  const [draft, setDraft] = useState<Annotation | null>(null)
  const [textEditor, setTextEditor] = useState<TextEditor | null>(null)
  const [textDraft, setTextDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [cornerRadius, setCornerRadius] = useState(0)
  const [shadowSize, setShadowSize] = useState(0)
  const [stylePanelOpen, setStylePanelOpen] = useState(false)
  const dragModeRef = useRef<DragMode | null>(null)
  const selectionRef = useRef<Selection | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const readyNotifiedRef = useRef<string | null>(null)
  const nextAnnotationId = useRef(1)

  const syncCaptureStyle = useCallback(() => {
    void platform.native.screenshotSettingsGet?.().then((settings) => {
      if (!settings) return
      setCornerRadius(Math.max(0, Math.min(32, Math.round(Number(settings.cornerRadius) || 0))))
      const nextShadow = typeof settings.shadowSize === 'number'
        ? settings.shadowSize
        : (settings.shadow ? 24 : 0)
      setShadowSize(Math.max(0, Math.min(64, Math.round(nextShadow))))
    }).catch(() => undefined)
  }, [])

  const updateStyle = useCallback((patch: { cornerRadius?: number; shadowSize?: number }) => {
    const nextRadius = patch.cornerRadius !== undefined ? patch.cornerRadius : cornerRadius
    const nextShadow = patch.shadowSize !== undefined ? patch.shadowSize : shadowSize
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
    selectionRef.current = null
    dragModeRef.current = null
    setDragging(false)
    setConfirmed(false)
    setError('')
    setActiveTool('select')
    setAnnotations([])
    setUndoStack([])
    setRedoStack([])
    setDraft(null)
    setTextEditor(null)
    setTextDraft('')
    setSaving(false)
    setStylePanelOpen(false)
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
        // 常驻窗口隐藏复位：清掉旧底图和标注状态，释放显存
        resetAllState()
        return
      }
      if (!payload?.sessionId || !payload.shotUrl) {
        setError('截图会话无效')
        return
      }
      syncCaptureStyle()
      // 同一会话只接收一次，防止主进程与渲染层握手重复触发底图重载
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
    if (textEditor) textInputRef.current?.focus()
  }, [textEditor])

  /*
   * 等底图完成 GPU 解码并经过两帧合成提交后再通知主进程 show()，
   * 避免窗口在底图尚未绘制完成时先闪出一帧深色背景。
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
    if (img && typeof img.decode === 'function') {
      void img.decode().then(
        () => notifyReadyWhenPainted(sessionId),
        () => notifyReadyWhenPainted(sessionId),
      )
    } else {
      notifyReadyWhenPainted(sessionId)
    }
  }

  const onImageError = () => {
    setError('截图解码失败')
    if (session) notifyReadyWhenPainted(session.sessionId)
  }

  const pushAnnotations = (next: Annotation[]) => {
    setUndoStack((current) => [...current, annotations])
    setAnnotations(next)
    setRedoStack([])
  }

  const commitText = () => {
    const text = textDraft.trim()
    if (!textEditor || !text) {
      setTextEditor(null)
      setTextDraft('')
      return
    }
    const annotation: Annotation = {
      id: nextAnnotationId.current++,
      kind: 'text',
      color,
      x: textEditor.x,
      y: textEditor.y,
      w: Math.max(40, text.length * 12),
      h: 24,
      text,
    }
    pushAnnotations([...annotations, annotation])
    setTextEditor(null)
    setTextDraft('')
  }

  const startResize = (handle: ResizeHandle) => (event: React.MouseEvent) => {
    if (event.button !== 0 || !selectionRef.current) return
    event.stopPropagation()
    dragModeRef.current = {
      kind: 'resize',
      handle,
      origin: { x: event.clientX, y: event.clientY },
      initial: { ...selectionRef.current },
    }
    setDragging(true)
  }

  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }
    if (!confirmed) {
      dragModeRef.current = { kind: 'create', origin: point }
      selectionRef.current = { x: point.x, y: point.y, w: 0, h: 0 }
      setSelection(selectionRef.current)
      setDragging(true)
      return
    }
    if (activeTool === 'select') {
      if (selectionRef.current && pointInSelection(point, selectionRef.current)) {
        dragModeRef.current = {
          kind: 'move',
          origin: point,
          initial: { ...selectionRef.current },
        }
        setDragging(true)
      }
      return
    }
    // 可编辑区域严格限制在框选范围内，选区外点击不触发标注或文字输入
    const currentSelection = selectionRef.current
    if (!currentSelection || !pointInSelection(point, currentSelection)) return
    setStylePanelOpen(false)
    if (activeTool === 'text') {
      setTextEditor({
        x: clamp(point.x, currentSelection.x, Math.max(currentSelection.x, currentSelection.x + currentSelection.w - 40)),
        y: clamp(point.y, currentSelection.y, Math.max(currentSelection.y, currentSelection.y + currentSelection.h - 28)),
      })
      setTextDraft('')
      return
    }
    dragModeRef.current = { kind: 'annotate', origin: point }
    const initial: Annotation = {
      id: nextAnnotationId.current++,
      kind: activeTool,
      color,
      x: point.x,
      y: point.y,
      w: 0,
      h: 0,
      points: activeTool === 'pen' ? [point] : undefined,
    }
    setDraft(initial)
    setDragging(true)
  }

  const onMouseMove = (event: React.MouseEvent) => {
    const mode = dragModeRef.current
    if (!dragging || !mode) return
    const point = { x: event.clientX, y: event.clientY }
    if (mode.kind === 'create') {
      const next = normalizeSelection(mode.origin, point)
      selectionRef.current = next
      setSelection(next)
      return
    }
    if (mode.kind === 'move') {
      const next = moveSelection(mode.initial, point.x - mode.origin.x, point.y - mode.origin.y, window.innerWidth, window.innerHeight)
      selectionRef.current = next
      setSelection(next)
      return
    }
    if (mode.kind === 'resize') {
      const next = resizeSelection(mode.initial, mode.handle, point.x - mode.origin.x, point.y - mode.origin.y, window.innerWidth, window.innerHeight)
      selectionRef.current = next
      setSelection(next)
      return
    }
    if (!draft || !selectionRef.current) return
    // 拖拽标注时把坐标钳制在框选矩形内，防止线条或图形越出选区
    const clampedPoint = clampPointToSelection(point, selectionRef.current)
    if (draft.kind === 'pen') {
      const nextPoints = [...(draft.points ?? []), clampedPoint]
      setDraft({ ...draft, points: nextPoints, ...annotationBounds(nextPoints) })
    } else {
      setDraft({ ...draft, ...normalizeSelection(mode.origin, clampedPoint) })
    }
  }

  const renderExportBlob = async (current: Selection): Promise<Blob> => {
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
    contentCtx.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, contentCanvas.width, contentCanvas.height)
    drawAnnotations(contentCtx, annotations, current, scaleX, scaleY)

    let outputCanvas = contentCanvas
    if (cornerRadius > 0 || shadowSize > 0) {
      const physicalRadius = Math.round(cornerRadius * scale)
      const blur = Math.round(shadowSize * scale)
      const offsetY = Math.round(shadowSize * 0.32 * scale)
      const padX = shadowSize > 0 ? Math.ceil(blur * 1.4) : 0
      const padTop = shadowSize > 0 ? Math.ceil(blur * 1.1) : 0
      const padBottom = shadowSize > 0 ? Math.ceil(blur * 1.5 + offsetY) : 0

      outputCanvas = document.createElement('canvas')
      outputCanvas.width = physical.w + padX * 2
      outputCanvas.height = physical.h + padTop + padBottom
      const outCtx = outputCanvas.getContext('2d')
      if (!outCtx) throw new Error('当前环境拿不到输出画布')

      if (shadowSize > 0) {
        // 先画一层柔和外扩散阴影，再叠一层轻量近距阴影，贴近 macOS 窗口投影层次
        outCtx.save()
        outCtx.shadowColor = 'rgba(15, 23, 42, 0.30)'
        outCtx.shadowBlur = blur
        outCtx.shadowOffsetX = 0
        outCtx.shadowOffsetY = offsetY
        outCtx.fillStyle = '#000000'
        traceRoundedRect(outCtx, padX, padTop, physical.w, physical.h, physicalRadius)
        outCtx.fill()
        outCtx.restore()

        outCtx.save()
        outCtx.shadowColor = 'rgba(15, 23, 42, 0.16)'
        outCtx.shadowBlur = Math.max(2, Math.round(blur * 0.28))
        outCtx.shadowOffsetX = 0
        outCtx.shadowOffsetY = Math.max(1, Math.round(offsetY * 0.25))
        outCtx.fillStyle = '#000000'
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

    return new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error('截图编码失败'))), 'image/png')
    })
  }

  const finish = async (destination?: 'translate' | 'screenshot') => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current)) {
      setSelection(null)
      selectionRef.current = null
      setConfirmed(false)
      return
    }
    setDragging(false)
    dragModeRef.current = null
    try {
      const blob = await renderExportBlob(current)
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
      const blob = await renderExportBlob(current)
      const result = await platform.native.saveCapturePng(await blob.arrayBuffer())
      if (result) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        // 按 Esc 直接关闭截图窗口，不做二次确认
        close()
      } else if (event.key === 'Enter' && textEditor) {
        event.preventDefault()
        commitText()
      } else if (event.key === 'Enter' && confirmed) {
        event.preventDefault()
        void finish()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c' && confirmed && !textEditor) {
        event.preventDefault()
        void finish('screenshot')
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && confirmed && !textEditor) {
        event.preventDefault()
        void save()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey && redoStack.length) {
          const next = redoStack[redoStack.length - 1]
          setRedoStack(redoStack.slice(0, -1))
          setUndoStack([...undoStack, annotations])
          setAnnotations(next)
        } else if (undoStack.length) {
          const next = undoStack[undoStack.length - 1]
          setUndoStack(undoStack.slice(0, -1))
          setRedoStack([...redoStack, annotations])
          setAnnotations(next)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [annotations, close, confirmed, redoStack, textEditor, undoStack])

  const onMouseUp = () => {
    const mode = dragModeRef.current
    if (!dragging || !mode) return
    setDragging(false)
    dragModeRef.current = null
    if (mode.kind === 'create') {
      if (selectionRef.current && isValidSelection(selectionRef.current)) setConfirmed(true)
      else {
        setSelection(null)
        selectionRef.current = null
      }
      return
    }
    if (mode.kind === 'move' || mode.kind === 'resize') return
    if (draft) {
      const valid = draft.kind === 'pen' ? (draft.points?.length ?? 0) > 1 : isValidSelection(draft, 4)
      if (valid) pushAnnotations([...annotations, draft])
      setDraft(null)
    }
  }

  const resetSelection = () => {
    setConfirmed(false)
    setSelection(null)
    selectionRef.current = null
    dragModeRef.current = null
    setAnnotations([])
    setUndoStack([])
    setRedoStack([])
    setDraft(null)
    setActiveTool('select')
  }

  const undo = () => {
    if (!undoStack.length) return
    const next = undoStack[undoStack.length - 1]
    setUndoStack(undoStack.slice(0, -1))
    setRedoStack([...redoStack, annotations])
    setAnnotations(next)
  }

  const redo = () => {
    if (!redoStack.length) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack(redoStack.slice(0, -1))
    setUndoStack([...undoStack, annotations])
    setAnnotations(next)
  }

  const onDoubleClick = () => {
    if (confirmed && activeTool === 'select') void finish()
  }

  const renderAnnotation = (annotation: Annotation) => {
    if (annotation.kind === 'rect') return <div key={annotation.id} className="pointer-events-none absolute border-2" style={annotationStyle(annotation)} />
    if (annotation.kind === 'ellipse') return <div key={annotation.id} className="pointer-events-none absolute rounded-full border-2" style={annotationStyle(annotation)} />
    if (annotation.kind === 'line') return <svg key={annotation.id} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true"><line x1={annotation.x} y1={annotation.y} x2={annotation.x + annotation.w} y2={annotation.y + annotation.h} stroke={colorVars[annotation.color]} strokeWidth="3" strokeLinecap="round" /></svg>
    if (annotation.kind === 'mosaic') return <div key={annotation.id} className="pointer-events-none absolute border-2 bg-ink/30 [background-image:repeating-linear-gradient(45deg,transparent_0_4px,var(--cf-ink)_4px_6px)]" style={annotationStyle(annotation)} />
    if (annotation.kind === 'text') return <div key={annotation.id} className="pointer-events-none absolute whitespace-nowrap text-base font-semibold" style={{ left: annotation.x, top: annotation.y, color: colorVars[annotation.color] }}>{annotation.text}</div>
    if (annotation.kind === 'pen' && annotation.points?.length) return <svg key={annotation.id} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true"><polyline points={annotation.points.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke={colorVars[annotation.color]} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
    if (annotation.kind === 'arrow') {
      const [start, end, left, right] = arrowLines(annotation)
      return <svg key={annotation.id} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true"><line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke={colorVars[annotation.color]} strokeWidth="3" strokeLinecap="round" /><line x1={end.x} y1={end.y} x2={left.x} y2={left.y} stroke={colorVars[annotation.color]} strokeWidth="3" strokeLinecap="round" /><line x1={end.x} y1={end.y} x2={right.x} y2={right.y} stroke={colorVars[annotation.color]} strokeWidth="3" strokeLinecap="round" /></svg>
    }
    return null
  }

  if (error) {
    return <main className="fixed inset-0 flex items-center justify-center bg-ink text-sheet" role="alertdialog" aria-label="截图失败"><div className="text-center text-sm"><p className="mb-3">{error}</p><Button type="button" variant="secondary" onClick={close}>关闭（Esc）</Button></div></main>
  }

  if (!session) return null

  const tools: Array<{ id: Tool; icon: typeof MousePointer2 }> = [
    { id: 'select', icon: MousePointer2 },
    { id: 'rect', icon: Square },
    { id: 'ellipse', icon: Circle },
    { id: 'line', icon: Minus },
    { id: 'arrow', icon: ArrowUpRight },
    { id: 'pen', icon: Pencil },
    { id: 'text', icon: Type },
    { id: 'mosaic', icon: Grid3X3 },
  ]

  const hasSelectionArea = Boolean(selection && (selection.w > 0 || selection.h > 0))
  const canAdjustSelection = confirmed && activeTool === 'select'

  const sizeBadge = (() => {
    if (!hasSelectionArea || !selection) return null
    const img = imageRef.current
    const scaleX = img && img.naturalWidth > 0 && window.innerWidth > 0 ? img.naturalWidth / window.innerWidth : 1
    const scaleY = img && img.naturalHeight > 0 && window.innerHeight > 0 ? img.naturalHeight / window.innerHeight : 1
    const pixelW = Math.max(1, Math.round(selection.w * scaleX))
    const pixelH = Math.max(1, Math.round(selection.h * scaleY))
    const top = selection.y >= 32 ? selection.y - 28 : selection.y + 8
    const left = clamp(selection.x, 8, Math.max(8, window.innerWidth - 110))
    return { text: `${pixelW} × ${pixelH}`, left, top }
  })()

  /*
   * QQNT 风格贴边工具栏定位：
   * 优先贴在选区正下方（右对齐选区右缘）；底部放不下时翻到选区正上方；
   * 若上下都放不下（如近全屏选区）则收进选区内部右下角，始终保持在视口内。
   */
  const dockPosition = ((): CSSProperties => {
    if (!selection) return { left: '50%', bottom: 20, transform: 'translateX(-50%)' }
    const estimatedDockH = 44
    const estimatedDockW = 700
    const gap = 10
    const vw = window.innerWidth
    const vh = window.innerHeight
    let top: number
    if (selection.y + selection.h + gap + estimatedDockH <= vh - 8) {
      top = selection.y + selection.h + gap
    } else if (selection.y - gap - estimatedDockH >= 8) {
      top = selection.y - gap - estimatedDockH
    } else {
      top = clamp(selection.y + selection.h - estimatedDockH - gap, 8, vh - estimatedDockH - 8)
    }
    const rightAlignedLeft = selection.x + selection.w - estimatedDockW
    const left = clamp(rightAlignedLeft, 12, Math.max(12, vw - estimatedDockW - 12))
    return { left, top }
  })()

  const resizeHandles: Array<{ id: ResizeHandle; style: CSSProperties }> = selection
    ? [
        { id: 'nw', style: { left: selection.x - 4, top: selection.y - 4 } },
        { id: 'n', style: { left: selection.x + selection.w / 2 - 4, top: selection.y - 4 } },
        { id: 'ne', style: { left: selection.x + selection.w - 4, top: selection.y - 4 } },
        { id: 'e', style: { left: selection.x + selection.w - 4, top: selection.y + selection.h / 2 - 4 } },
        { id: 'se', style: { left: selection.x + selection.w - 4, top: selection.y + selection.h - 4 } },
        { id: 's', style: { left: selection.x + selection.w / 2 - 4, top: selection.y + selection.h - 4 } },
        { id: 'sw', style: { left: selection.x - 4, top: selection.y + selection.h - 4 } },
        { id: 'w', style: { left: selection.x - 4, top: selection.y + selection.h / 2 - 4 } },
      ]
    : []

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

  const selectionClipStyle: CSSProperties | undefined = hasSelectionArea && selection
    ? {
        clipPath: `inset(${selection.y}px ${Math.max(0, window.innerWidth - (selection.x + selection.w))}px ${Math.max(0, window.innerHeight - (selection.y + selection.h))}px ${selection.x}px round ${cornerRadius}px)`,
      }
    : undefined

  const selectionCursorClass = !confirmed
    ? 'cursor-crosshair'
    : activeTool === 'select'
      ? 'cursor-default'
      : 'cursor-default'

  const insideSelectionCursorClass = canAdjustSelection
    ? 'cursor-move'
    : activeTool === 'text'
      ? 'cursor-text'
      : 'cursor-crosshair'

  const styleHasEffect = cornerRadius > 0 || shadowSize > 0

  return (
    <main className={`fixed inset-0 select-none ${selectionCursorClass}`} onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} aria-label="截图框选区域">
      <img ref={imageRef} src={session.shotUrl} onLoad={onImageLoad} onError={onImageError} alt="" draggable={false} className="absolute inset-0 h-full w-full object-fill pointer-events-none" />
      {/* 仅在开始拖出选区后才柔和浮现外部压暗遮罩，使用 SVG mask 支持圆角镂空实时预览 */}
      <svg
        className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-150 ${hasSelectionArea ? 'opacity-100' : 'opacity-0'}`}
        aria-hidden="true"
      >
        <defs>
          <mask id="capture-selection-mask">
            <rect width="100%" height="100%" fill="white" />
            {hasSelectionArea && selection && (
              <rect
                x={selection.x}
                y={selection.y}
                width={selection.w}
                height={selection.h}
                rx={cornerRadius}
                ry={cornerRadius}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" className="fill-ink/45" mask="url(#capture-selection-mask)" />
      </svg>
      {hasSelectionArea && selection && (
        <div
          className={`absolute border-2 border-cobalt ${insideSelectionCursorClass}`}
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.w,
            height: selection.h,
            borderRadius: cornerRadius,
            boxShadow: shadowSize > 0
              ? `0 ${Math.round(shadowSize * 0.32)}px ${shadowSize}px rgba(15, 23, 42, 0.45)`
              : undefined,
          }}
        />
      )}
      {canAdjustSelection && resizeHandles.map(({ id, style }) => (
        <div
          key={id}
          onMouseDown={startResize(id)}
          className={`absolute z-30 size-2 rounded-full border border-cobalt bg-sheet shadow-sm ${HANDLE_CURSORS[id]}`}
          style={style}
        />
      ))}
      {sizeBadge && (
        <div
          className="pointer-events-none absolute z-30 rounded-md bg-ink/85 px-2 py-0.5 font-mono text-[11px] leading-4 text-sheet shadow-sm"
          style={{ left: sizeBadge.left, top: sizeBadge.top }}
        >
          {sizeBadge.text}
        </div>
      )}
      {/* 标注层按选区范围裁切，确保视觉与导出都严格限定在框选区域内 */}
      <div className="pointer-events-none absolute inset-0" style={selectionClipStyle}>
        {annotations.map(renderAnnotation)}
        {draft && renderAnnotation(draft)}
      </div>
      {textEditor && <div className="absolute z-50" style={{ left: textEditor.x, top: textEditor.y }} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}><Input ref={textInputRef} inputSize="sm" value={textDraft} onChange={(event) => setTextDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitText() } if (event.key === 'Escape') { event.preventDefault(); close() } }} placeholder="输入文字" aria-label="标注文字" /></div>}
      {confirmed && (
        <div
          className={`fixed z-50 ${dragging ? 'pointer-events-none' : ''}`}
          style={dockPosition}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {stylePanelOpen && (
            <div
              role="region"
              aria-label="圆角与阴影设置"
              className="absolute right-0 bottom-full mb-2 flex w-max max-w-[calc(100vw-24px)] flex-wrap items-center gap-3 rounded-xl border border-[var(--cf-line-strong)] bg-[var(--cf-ink)] px-3 py-2 text-xs text-sheet shadow-[0_12px_36px_rgba(0,0,0,.45)]"
            >
              <div className="flex items-center gap-1">
                <span className="mr-1 text-sheet/75">圆角</span>
                {CORNER_RADIUS_OPTIONS.map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => updateStyle({ cornerRadius: opt.value })}
                    aria-pressed={cornerRadius === opt.value}
                    className={cornerRadius === opt.value ? 'bg-cobalt text-sheet hover:bg-cobalt-light hover:text-sheet' : 'text-sheet/85 hover:bg-sheet/20 hover:text-sheet'}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              <span role="separator" aria-orientation="vertical" className="h-4 w-px bg-sheet/25" />
              <div className="flex items-center gap-1">
                <span className="mr-1 text-sheet/75">阴影</span>
                {SHADOW_SIZE_OPTIONS.map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => updateStyle({ shadowSize: opt.value })}
                    aria-pressed={shadowSize === opt.value}
                    className={shadowSize === opt.value ? 'bg-cobalt text-sheet hover:bg-cobalt-light hover:text-sheet' : 'text-sheet/85 hover:bg-sheet/20 hover:text-sheet'}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <FloatingDock placement="inline" ariaLabel="截图工具栏" className="max-w-[calc(100vw-24px)] flex-wrap justify-center gap-1.5 !border-[var(--cf-line-strong)] !bg-[var(--cf-ink)] !text-sheet !backdrop-blur-none shadow-[0_12px_36px_rgba(0,0,0,.45)]">
            <div role="group" aria-label="标注工具" className="flex items-center gap-1">
              {tools.map(({ id, icon: Icon }) => <Button key={id} type="button" size="icon-sm" variant="ghost" onClick={() => setActiveTool(id)} aria-label={toolLabels[id]} aria-pressed={activeTool === id} title={toolLabels[id]} className={activeTool === id ? 'bg-cobalt text-sheet hover:bg-cobalt-light hover:text-sheet' : 'text-sheet/90 hover:bg-sheet/20 hover:text-sheet'}><Icon aria-hidden="true" /></Button>)}
            </div>
            <span role="separator" aria-orientation="vertical" className="h-5 w-px bg-sheet/25" />
            <div role="group" aria-label="标注颜色" className="flex items-center gap-1">
              {(Object.keys(colorVars) as AnnotationColor[]).map((item) => <Button key={item} type="button" size="icon-xs" variant="ghost" onClick={() => setColor(item)} aria-label={`${item}颜色`} aria-pressed={color === item} title={`${item}颜色`} className="text-sheet hover:bg-sheet/15 hover:text-sheet"><span className="size-3 rounded-full border border-sheet/60" style={{ backgroundColor: colorVars[item] }} /></Button>)}
            </div>
            <span role="separator" aria-orientation="vertical" className="h-5 w-px bg-sheet/25" />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setStylePanelOpen((open) => !open)}
              aria-label="圆角与阴影"
              aria-pressed={stylePanelOpen || styleHasEffect}
              title="圆角与阴影"
              className={stylePanelOpen || styleHasEffect ? 'bg-cobalt text-sheet hover:bg-cobalt-light hover:text-sheet' : 'text-sheet/90 hover:bg-sheet/20 hover:text-sheet'}
            >
              <SlidersHorizontal aria-hidden="true" />圆角/阴影
            </Button>
            <span role="separator" aria-orientation="vertical" className="h-5 w-px bg-sheet/25" />
            <div role="group" aria-label="编辑操作" className="flex items-center gap-1">
              <Button type="button" size="icon-sm" variant="ghost" onClick={undo} aria-label="撤销" title="撤销" aria-disabled={!undoStack.length} className="text-sheet/90 hover:bg-sheet/20 hover:text-sheet"><Undo2 aria-hidden="true" /></Button>
              <Button type="button" size="icon-sm" variant="ghost" onClick={redo} aria-label="重做" title="重做" aria-disabled={!redoStack.length} className="text-sheet/90 hover:bg-sheet/20 hover:text-sheet"><Redo2 aria-hidden="true" /></Button>
              <Button type="button" size="sm" variant="ghost" onClick={resetSelection} aria-label="重新框选" title="重新框选" className="text-sheet/90 hover:bg-sheet/20 hover:text-sheet"><RotateCcw aria-hidden="true" />重选</Button>
              <Button type="button" size="sm" variant="ghost" onClick={close} aria-label="取消截图" title="取消截图" className="text-sheet/90 hover:bg-sheet/20 hover:text-sheet"><X aria-hidden="true" />取消</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void save()} aria-label="保存截图" title="保存截图" aria-disabled={!confirmed || saving} className={`${!confirmed || saving ? 'opacity-40' : ''} text-sheet/90 hover:bg-sheet/20 hover:text-sheet`}><Download aria-hidden="true" />保存</Button>
              <Button type="button" size="sm" variant="default" onClick={() => { if (confirmed) void finish('screenshot') }} aria-label="复制截图" title="复制截图" aria-disabled={!confirmed}><Copy aria-hidden="true" />复制</Button>
              <Button type="button" size="sm" variant="default" onClick={() => { if (confirmed) void finish() }} aria-label="完成截图" title="完成截图" aria-disabled={!confirmed}><Check aria-hidden="true" />完成</Button>
            </div>
          </FloatingDock>
        </div>
      )}
    </main>
  )
}
