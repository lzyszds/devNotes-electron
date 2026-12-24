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
  const originRef = useRef<Point | null>(null)
  const selectionRef = useRef<Selection | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const nextAnnotationId = useRef(1)

  const close = useCallback(() => {
    if (session) platform.native.cancelCaptureSession(session.sessionId)
    else window.close()
  }, [session])

  useEffect(() => {
    const off = platform.native.onCaptureSession((payload) => {
      if (!payload?.sessionId || !payload.shotUrl) {
        setError('截图会话无效')
        return
      }
      setSession(payload)
    })
    platform.native.requestCaptureSession()
    return off
  }, [])

  useEffect(() => {
    if (textEditor) textInputRef.current?.focus()
  }, [textEditor])

  const onImageLoad = () => {
    if (session) platform.native.notifyCaptureReady(session.sessionId)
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

  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }
    if (!confirmed) {
      originRef.current = point
      selectionRef.current = { x: point.x, y: point.y, w: 0, h: 0 }
      setSelection(selectionRef.current)
      setDragging(true)
      return
    }
    if (activeTool === 'select') return
    if (activeTool === 'text') {
      setTextEditor(point)
      setTextDraft('')
      return
    }
    originRef.current = point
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
    if (!dragging || !originRef.current) return
    const point = { x: event.clientX, y: event.clientY }
    if (!confirmed) {
      const next = normalizeSelection(originRef.current, point)
      selectionRef.current = next
      setSelection(next)
      return
    }
    if (!draft) return
    if (draft.kind === 'pen') {
      setDraft({ ...draft, points: [...(draft.points ?? []), point], ...annotationBounds([...(draft.points ?? []), point]) })
    } else {
      setDraft({ ...draft, ...normalizeSelection(originRef.current, point) })
    }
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
    originRef.current = null
    try {
      const image = imageRef.current
      if (!image || !image.complete || image.naturalWidth === 0) throw new Error('截图底图未就绪')
      const displayed = image.getBoundingClientRect()
      const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
      const canvas = document.createElement('canvas')
      canvas.width = physical.w
      canvas.height = physical.h
      const context = canvas.getContext('2d')
      if (!context) throw new Error('当前环境拿不到画布')
      context.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, canvas.width, canvas.height)
      drawAnnotations(context, annotations, current, physical.w / current.w, physical.h / current.h)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error('截图编码失败')), 'image/png')
      })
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
      const image = imageRef.current
      if (!image || !image.complete || image.naturalWidth === 0) throw new Error('截图底图未就绪')
      const displayed = image.getBoundingClientRect()
      const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
      const canvas = document.createElement('canvas')
      canvas.width = physical.w
      canvas.height = physical.h
      const context = canvas.getContext('2d')
      if (!context) throw new Error('当前环境拿不到画布')
      context.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, canvas.width, canvas.height)
      drawAnnotations(context, annotations, current, physical.w / current.w, physical.h / current.h)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error('截图编码失败')), 'image/png')
      })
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
        if (textEditor) {
          setTextEditor(null)
          setTextDraft('')
        } else if (confirmed) {
          setConfirmed(false)
          setSelection(null)
          selectionRef.current = null
          setAnnotations([])
          setActiveTool('select')
        } else {
          close()
        }
      } else if (event.key === 'Enter' && textEditor) {
        event.preventDefault()
        commitText()
      } else if (event.key === 'Enter' && confirmed) {
        event.preventDefault()
        void finish()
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
    if (!dragging) return
    setDragging(false)
    originRef.current = null
    if (!confirmed) {
      if (selectionRef.current && isValidSelection(selectionRef.current)) setConfirmed(true)
      else {
        setSelection(null)
        selectionRef.current = null
      }
      return
    }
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
    originRef.current = null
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

  if (!session) return <main className="fixed inset-0 bg-ink" aria-busy="true" aria-label="正在准备截图" />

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

  return (
    <main className="fixed inset-0 select-none cursor-crosshair" onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onDoubleClick={onDoubleClick} aria-label="截图框选区域">
      <img ref={imageRef} src={session.shotUrl} onLoad={onImageLoad} onError={() => setError('截图解码失败')} alt="" draggable={false} className="absolute inset-0 h-full w-full object-fill pointer-events-none" />
      <div className="absolute inset-0 bg-ink/55 pointer-events-none" style={selection ? { clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${selection.x}px ${selection.y}px, ${selection.x}px ${selection.y + selection.h}px, ${selection.x + selection.w}px ${selection.y + selection.h}px, ${selection.x + selection.w}px ${selection.y}px, ${selection.x}px ${selection.y}px)` } : undefined} />
      {selection && <div className="pointer-events-none absolute border-2 border-cobalt" style={{ left: selection.x, top: selection.y, width: selection.w, height: selection.h }} />}
      {annotations.map(renderAnnotation)}
      {draft && renderAnnotation(draft)}
      {!selection && <div className="pointer-events-none absolute left-1/2 top-10 -translate-x-1/2 rounded-xl bg-ink/85 px-4 py-2 text-[13px] text-sheet">拖拽框选要识别的区域</div>}
      {textEditor && <div className="absolute z-50" style={{ left: textEditor.x, top: textEditor.y }} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}><Input ref={textInputRef} inputSize="sm" value={textDraft} onChange={(event) => setTextDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitText() } if (event.key === 'Escape') { setTextEditor(null); setTextDraft('') } }} placeholder="输入文字" aria-label="标注文字" /></div>}
      <div onMouseDown={(event) => event.stopPropagation()} onMouseMove={(event) => event.stopPropagation()} onMouseUp={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
        <FloatingDock placement="fixed" ariaLabel="截图工具栏" className="bottom-5 z-50 max-w-[calc(100vw-24px)] flex-wrap justify-center gap-1.5 !border-[var(--cf-line-strong)] !bg-[var(--cf-ink)] !text-sheet !backdrop-blur-none shadow-[0_12px_36px_rgba(0,0,0,.45)]">
          <div role="group" aria-label="标注工具" className="flex items-center gap-1">
            {tools.map(({ id, icon: Icon }) => <Button key={id} type="button" size="icon-sm" variant="ghost" onClick={() => setActiveTool(id)} aria-label={toolLabels[id]} aria-pressed={activeTool === id} title={toolLabels[id]} className={activeTool === id ? 'bg-cobalt text-sheet hover:bg-cobalt-light hover:text-sheet' : 'text-sheet/90 hover:bg-sheet/20 hover:text-sheet'}><Icon aria-hidden="true" /></Button>)}
          </div>
          <span role="separator" aria-orientation="vertical" className="h-5 w-px bg-sheet/25" />
          <div role="group" aria-label="标注颜色" className="flex items-center gap-1">
            {(Object.keys(colorVars) as AnnotationColor[]).map((item) => <Button key={item} type="button" size="icon-xs" variant="ghost" onClick={() => setColor(item)} aria-label={`${item}颜色`} aria-pressed={color === item} title={`${item}颜色`} className="text-sheet hover:bg-sheet/15 hover:text-sheet"><span className="size-3 rounded-full border border-sheet/60" style={{ backgroundColor: colorVars[item] }} /></Button>)}
          </div>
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
    </main>
  )
}
