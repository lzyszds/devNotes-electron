import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useReducedMotion } from 'framer-motion'
import { Check, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * 液态吸附拖放区（dropzone）：
 * 从 minimal-motion-lab 的设计稿搬过来，核心是「边框不是一个圆角矩形，
 * 而是一条可以变形的贝塞尔曲线」—— 悬停/拖入时四条边的中点向内收，
 * 鼠标靠近哪边哪边收得多，松手时再带一个过冲回弹，像液体把文件吸进去。
 *
 * 实现取舍：
 * - 路径用下采样（每帧直接 setAttribute('d')，不经过 React state），React 只负责状态与文案；
 * - 物理用欠阻尼弹簧（pinch），60fps rAF，页面不可见时暂停；
 * - 尊重 prefers-reduced-motion：不跑弹簧与涟漪，只做状态切换；
 * - 深色适配走 data-app-theme / .dark，颜色全部用项目已有的暖灰阶令牌，不再引入冷蓝。
 */

export type DropzoneState = 'standby' | 'locked' | 'absorbing' | 'done'

export interface LiquidDropzoneProps {
  /** 主标题（standby 状态） */
  title: string
  /** 副标题（等宽小字） */
  hint?: string
  /** 锁定态（拖入文件悬停）主副文案，缺省沿用通用导入文案 */
  lockedTitle?: string
  lockedHint?: string
  /** 吸收中前缀文案，缺省「正在导入」 */
  absorbingLabel?: string
  /** 文件筛选 */
  accept?: string
  multiple?: boolean
  disabled?: boolean
  /** 外部容器已检测到文件拖入（例如浮层模式）：挂载即进入内凹锁定态 */
  externalActive?: boolean
  /** 外部容器同步过来的视口指针坐标，用于驱动边框向指针方向凹陷 */
  externalPointer?: { x: number; y: number } | null
  /** 拖入/选中文件；返回 Promise 时，dropzone 会在完成前保持「吸收中」动画 */
  onFiles: (files: File[]) => void | Promise<void>
  /** 吸收完成后展示的提示（如「已导入 3 个文件」） */
  doneLabel?: string
  /** 完成态停留时长（毫秒），默认 1300 */
  doneDurationMs?: number
  /** 完成态结束并复位回 standby 时的回调（浮层模式可用来收起遮罩） */
  onDone?: () => void
  className?: string
  /** 生效时占据父容器的全部高度（工具页中央展台场景） */
  fill?: boolean
}

const RING_COUNT = 3

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** 带「腰身」的圆角矩形路径：四条边中点可按 pinch 与指针方向向内收 */
function buildLiquidPath(w: number, h: number, r: number, pinch: number, px: number, py: number): string {
  const pad = 3
  const x0 = pad
  const y0 = pad
  const x1 = Math.max(x0 + 2, w - pad)
  const y1 = Math.max(y0 + 2, h - pad)
  const cx = w * 0.5
  const cy = h * 0.5

  const topDip = pinch * 16 + py * pinch * 5
  const botDip = pinch * 16 - py * pinch * 5
  const leftDip = pinch * 20 + px * pinch * 6
  const rightDip = pinch * 20 - px * pinch * 6
  const mxTop = cx + px * pinch * 18
  const mxBot = cx + px * pinch * 18
  const myLeft = cy + py * pinch * 14
  const myRight = cy + py * pinch * 14
  const cTop = (x1 - x0 - 2 * r) * 0.34
  const cSide = (y1 - y0 - 2 * r) * 0.34

  return [
    `M ${x0 + r} ${y0}`,
    `C ${x0 + r + cTop * 0.7} ${y0}, ${mxTop - cTop * 0.65} ${y0 + topDip}, ${mxTop} ${y0 + topDip}`,
    `C ${mxTop + cTop * 0.65} ${y0 + topDip}, ${x1 - r - cTop * 0.7} ${y0}, ${x1 - r} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `C ${x1} ${y0 + r + cSide * 0.7}, ${x1 - rightDip} ${myRight - cSide * 0.65}, ${x1 - rightDip} ${myRight}`,
    `C ${x1 - rightDip} ${myRight + cSide * 0.65}, ${x1} ${y1 - r - cSide * 0.7}, ${x1} ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `C ${x1 - r - cTop * 0.7} ${y1}, ${mxBot + cTop * 0.65} ${y1 - botDip}, ${mxBot} ${y1 - botDip}`,
    `C ${mxBot - cTop * 0.65} ${y1 - botDip}, ${x0 + r + cTop * 0.7} ${y1}, ${x0 + r} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `C ${x0} ${y1 - r - cSide * 0.7}, ${x0 + leftDip} ${myLeft + cSide * 0.65}, ${x0 + leftDip} ${myLeft}`,
    `C ${x0 + leftDip} ${myLeft - cSide * 0.65}, ${x0} ${y0 + r + cSide * 0.7}, ${x0} ${y0 + r}`,
    `Q ${x0} ${y0} ${x0 + r} ${y0}`,
    'Z',
  ].join(' ')
}

function filterFiles(list: FileList | null | undefined, accept?: string): File[] {
  const accepted = accept?.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean) ?? []
  const files = Array.from(list ?? [])
  if (!accepted.length) return files
  return files.filter((file) => {
    const name = file.name.toLowerCase()
    const type = file.type.toLowerCase()
    return accepted.some((rule) => {
      if (rule.startsWith('.')) return name.endsWith(rule)
      if (rule.endsWith('/*')) return type.startsWith(rule.slice(0, -1))
      return type === rule
    })
  })
}

export function LiquidDropzone({
  title,
  hint,
  lockedTitle,
  lockedHint,
  absorbingLabel,
  accept,
  multiple = false,
  disabled = false,
  externalActive = false,
  externalPointer = null,
  onFiles,
  doneLabel,
  doneDurationMs = 1300,
  onDone,
  className,
  fill = false,
}: LiquidDropzoneProps) {
  const reducedMotion = useReducedMotion()
  const rootRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const fillPathRef = useRef<SVGPathElement>(null)
  const borderPathRef = useRef<SVGPathElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const ripplesRef = useRef<HTMLDivElement>(null)

  const [state, setState] = useState<DropzoneState>(externalActive ? 'locked' : 'standby')
  const [pendingName, setPendingName] = useState('')
  const [rejected, setRejected] = useState(false)
  // 涟漪只在「吸收中」的那一帧回放：用递增的 key 重挂三个环，由 CSS 动画跑到结束
  const [rippleKey, setRippleKey] = useState(0)

  // 弹簧与指针状态放 ref：每帧读写，不走 React 渲染
  const physics = useRef({
    pinch: 0,
    pinchVel: 0,
    pinchTarget: externalActive ? 1 : 0,
    px: 0,
    py: 0,
    targetPx: 0,
    targetPy: 0,
  })
  // 悬停时给的「轻微被吸」量：待机 0.2，拖入锁定 1，离开回落 0
  const hoverPinch = useRef(externalActive ? 1 : 0.2)
  const size = useRef({ w: 0, h: 0 })
  const stateRef = useRef<DropzoneState>(externalActive ? 'locked' : 'standby')
  stateRef.current = state

  const setVisualState = (next: DropzoneState) => setState(next)

  const resetToStandby = () => {
    hoverPinch.current = 0.2
    physics.current.pinchTarget = 0
    physics.current.targetPx = 0
    physics.current.targetPy = 0
    setPendingName('')
    setVisualState('standby')
  }

  // 外部浮层模式：随 externalActive 切入/退出锁定内凹态，但不打断正在播放的吸收/完成动画
  useEffect(() => {
    if (externalActive) {
      if (stateRef.current === 'standby' || stateRef.current === 'done') {
        setVisualState('locked')
      }
      hoverPinch.current = 1
      physics.current.pinchTarget = 1
    } else if (stateRef.current === 'locked') {
      resetToStandby()
    }
  }, [externalActive])

  // 外部指针坐标驱动：浮层刚出现时鼠标可能还没在 dropzone 上触发 dragOver，也能立刻朝指针方向凹陷
  useEffect(() => {
    if (!externalPointer || !rootRef.current) return
    const rect = rootRef.current.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    physics.current.targetPx = Math.max(-1, Math.min(1, ((externalPointer.x - rect.left) / rect.width - 0.5) * 2))
    physics.current.targetPy = Math.max(-1, Math.min(1, ((externalPointer.y - rect.top) / rect.height - 0.5) * 2))
  }, [externalPointer])

  // 尺寸跟随：ResizablePanel 拖拽、窗口缩放都会改变盒子大小
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => {
      const rect = root.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      size.current = { w: rect.width, h: rect.height }
      svgRef.current?.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // 弹簧循环：悬停/锁定才有动作，其余时刻不占帧
  useEffect(() => {
    if (reducedMotion) {
      // 减少动态：直接把 pinch 定为锁定值，路径只画静态矩形
      physics.current.pinch = state === 'locked' ? 1 : state === 'absorbing' ? 0 : 0
      physics.current.pinchVel = 0
      physics.current.px = 0
      physics.current.py = 0
      const path = buildLiquidPath(size.current.w, size.current.h, 26, 0, 0, 0)
      fillPathRef.current?.setAttribute('d', path)
      borderPathRef.current?.setAttribute('d', path)
      return
    }
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const p = physics.current
      const stiffness = 190
      const damping = 15.5
      p.pinchVel += ((p.pinchTarget - p.pinch) * stiffness - p.pinchVel * damping) * dt
      p.pinch += p.pinchVel * dt
      p.px += (p.targetPx - p.px) * Math.min(1, dt * 10)
      p.py += (p.targetPy - p.py) * Math.min(1, dt * 10)
      if (size.current.w > 0) {
        const d = buildLiquidPath(size.current.w, size.current.h, 26, p.pinch, p.px, p.py)
        fillPathRef.current?.setAttribute('d', d)
        borderPathRef.current?.setAttribute('d', d)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [reducedMotion, state])

  const absorb = async (files: File[]) => {
    const name = files.length > 1 ? `${files[0].name} 等 ${files.length} 个文件` : files[0]?.name ?? ''
    const meta = files.reduce((sum, file) => sum + file.size, 0)
    setPendingName(`${name}${meta ? ` · ${formatBytes(meta)}` : ''}`)
    physics.current.pinch = Math.max(physics.current.pinch, 1)
    physics.current.pinchVel = 12.5
    physics.current.pinchTarget = 0
    physics.current.targetPx = 0
    physics.current.targetPy = 0
    setRippleKey((key) => key + 1)
    setVisualState('absorbing')
    try {
      await Promise.all([onFiles(files), new Promise((resolve) => window.setTimeout(resolve, 520))])
      setVisualState('done')
      window.setTimeout(() => {
        resetToStandby()
        onDone?.()
      }, doneDurationMs)
    } catch {
      resetToStandby()
      onDone?.()
    }
  }

  const handleFiles = (list: FileList | null | undefined, source: 'pick' | 'drop') => {
    const files = filterFiles(list, accept)
    if (!files.length) {
      if (source === 'drop') {
        setRejected(true)
        window.setTimeout(() => setRejected(false), 1600)
      }
      return
    }
    void absorb(multiple ? files : files.slice(0, 1))
  }

  const updatePull = (event: DragEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    physics.current.targetPx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2))
    physics.current.targetPy = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2))
  }

  // 原生拖入拖出计数：子元素之间移动会连续触发 enter/leave
  const dragDepth = useRef(0)
  const eventAllowDrop = (event: DragEvent) => {
    if (disabled) return
    if (event.dataTransfer?.types && !Array.from(event.dataTransfer.types).includes('Files')) return
    event.preventDefault()
  }

  const tone = state === 'done' ? 'done' : rejected ? 'rejected' : state === 'standby' ? 'idle' : 'active'

  return (
    <div
      ref={rootRef}
      className={cn(
        'cf-dropzone relative isolate select-none',
        fill ? 'h-full w-full' : 'w-full',
        state !== 'standby' && state !== 'done' && 'cf-dropzone--active',
        state === 'done' && 'cf-dropzone--done',
        rejected && 'cf-dropzone--rejected',
        disabled && 'pointer-events-none opacity-60',
        className,
      )}
      onDragEnter={(event) => {
        eventAllowDrop(event)
        if (disabled) return
        dragDepth.current += 1
        if (stateRef.current === 'standby' || stateRef.current === 'done') setVisualState('locked')
        hoverPinch.current = 1
        physics.current.pinchTarget = 1
        updatePull(event)
      }}
      onDragOver={(event) => {
        eventAllowDrop(event)
        if (disabled) return
        physics.current.pinchTarget = 1
        updatePull(event)
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!externalActive) {
          hoverPinch.current = 0.2
          if (dragDepth.current === 0 && stateRef.current === 'locked') resetToStandby()
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dragDepth.current = 0
        if (disabled) return
        if (stateRef.current === 'absorbing') return
        handleFiles(event.dataTransfer?.files, 'drop')
      }}
      onPointerMove={(event) => {
        // 悬停时也有轻微的「被吸」感：指针靠近哪边，哪边就收一点
        if (disabled || reducedMotion) return
        if (event.pointerType === 'touch') return
        const rect = event.currentTarget.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        const px = ((event.clientX - rect.left) / rect.width - 0.5) * 2
        const py = ((event.clientY - rect.top) / rect.height - 0.5) * 2
        physics.current.targetPx = Math.max(-1, Math.min(1, px))
        physics.current.targetPy = Math.max(-1, Math.min(1, py))
        if (stateRef.current === 'standby' || stateRef.current === 'done') physics.current.pinchTarget = hoverPinch.current
      }}
      onPointerLeave={() => {
        if (stateRef.current === 'locked' || stateRef.current === 'absorbing') return
        physics.current.pinchTarget = 0
        physics.current.targetPx = 0
        physics.current.targetPy = 0
      }}
    >
      <svg ref={svgRef} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        <path ref={fillPathRef} className="cf-dropzone-fill" d="" />
        <path ref={borderPathRef} className="cf-dropzone-border" d="" />
      </svg>

      <span aria-hidden="true" className="cf-dropzone-corner cf-dropzone-corner--tl" />
      <span aria-hidden="true" className="cf-dropzone-corner cf-dropzone-corner--tr" />
      <span aria-hidden="true" className="cf-dropzone-corner cf-dropzone-corner--bl" />
      <span aria-hidden="true" className="cf-dropzone-corner cf-dropzone-corner--br" />

      <div ref={ripplesRef} aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
        {rippleKey > 0 && Array.from({ length: RING_COUNT }).map((_, index) => (
          <span key={`${rippleKey}-${index}`} className="cf-dropzone-ring" style={{ animationDelay: `${index * 95}ms` }} />
        ))}
      </div>

      <button
        type="button"
        className="cf-dropzone-content"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        aria-label={`${title}${hint ? `，${hint}` : ''}`}
      >
        <span className={cn('cf-dropzone-icon', tone === 'done' && 'cf-dropzone-icon--done')}>
          {tone === 'done' ? <Check size={22} strokeWidth={2.2} /> : <Upload size={22} strokeWidth={1.9} />}
        </span>
        <DropzoneBody
          state={state}
          rejected={rejected}
          title={title}
          hint={hint}
          lockedTitle={lockedTitle}
          lockedHint={lockedHint}
          absorbingLabel={absorbingLabel}
          pendingName={pendingName}
          doneLabel={doneLabel}
        />
      </button>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          handleFiles(event.target.files, 'pick')
          // 清空 value，否则连续选择同一个文件不会再触发 change
          event.target.value = ''
        }}
      />
    </div>
  )
}

function DropzoneBody({
  state,
  rejected,
  title,
  hint,
  lockedTitle,
  lockedHint,
  absorbingLabel,
  pendingName,
  doneLabel,
}: {
  state: DropzoneState
  rejected: boolean
  title: string
  hint?: string
  lockedTitle?: string
  lockedHint?: string
  absorbingLabel?: string
  pendingName: string
  doneLabel?: string
}): ReactNode {
  if (state === 'done') {
    return (
      <>
        <p className="cf-dropzone-title">{doneLabel ?? '已导入'}</p>
        {pendingName && <p className="cf-dropzone-hint">{pendingName} · 已完成</p>}
      </>
    )
  }
  if (state === 'absorbing') {
    return (
      <>
        <p className="cf-dropzone-title">{absorbingLabel ?? '正在导入'} {pendingName || '文件'}…</p>
        <p className="cf-dropzone-hint">吸收中</p>
      </>
    )
  }
  if (state === 'locked') {
    return (
      <>
        <p className="cf-dropzone-title">{rejected ? '这个文件类型不支持' : (lockedTitle ?? '松开即可导入')}</p>
        <p className="cf-dropzone-hint">{rejected ? '换一个文件试试' : (lockedHint ?? '已锁定 · 就绪')}</p>
      </>
    )
  }
  return (
    <>
      <p className="cf-dropzone-title">{title}</p>
      {hint && <p className="cf-dropzone-hint">{hint}</p>}
    </>
  )
}

export default LiquidDropzone
