import { useEffect, useRef, type ComponentType, type ReactNode } from 'react'
import { useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'

/*
 * 呼吸式空状态：
 * 三张卡片（虚线线框 / 磨砂 / 发光的中心磁贴）以不同相位上下浮动、轻微摆动，
 * 中心磁贴与指针反向偏移，形成「一叠纸在呼吸」的层次感。
 *
 * 实现取舍：
 * - 变换直接用 rAF 写 style.transform，不经 React state（每帧 setState 会拖垮列表页）；
 * - 页面不可见时 rAF 自然停摆，不需要额外的 IntersectionObserver；
 * - 尊重 prefers-reduced-motion：静态摆放，不浮动、不跟随指针；
 * - 颜色全走 --cf-*，中心磁贴用主题主动作色，图标由调用方传入。
 */

export interface BreathingEmptyStateProps {
  title: ReactNode
  hint?: ReactNode
  /** 中心磁贴里的图标（默认是四角星） */
  icon?: ComponentType<{ size?: number | string; className?: string; strokeWidth?: number }>
  /** 主操作按钮；点击时中心磁贴会「脉冲」一下 */
  action?: ReactNode
  className?: string
  /** 紧凑版：给列表、侧栏这类窄容器用，不画线框与准星 */
  compact?: boolean
}

export function BreathingEmptyState({
  title,
  hint,
  icon: Icon,
  action,
  className,
  compact = false,
}: BreathingEmptyStateProps) {
  const reducedMotion = useReducedMotion()
  const cardRef = useRef<HTMLDivElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  const centerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (reducedMotion) return
    const card = cardRef.current
    if (!card || !leftRef.current || !rightRef.current || !centerRef.current) return
    let px = 0
    let py = 0
    let curX = 0
    let curY = 0
    let phase = 0
    let raf = 0
    let last = performance.now()

    const onMove = (event: PointerEvent) => {
      const rect = card.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      px = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      py = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    const onLeave = () => {
      px = 0
      py = 0
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      phase += dt * 1.45
      curX += (px - curX) * Math.min(1, dt * 7)
      curY += (py - curY) * Math.min(1, dt * 7)

      const yLeft = Math.sin(phase) * 5.5
      const rLeft = -9.5 + Math.cos(phase * 0.85) * 1.1
      leftRef.current!.style.transform =
        `translate3d(${(curX * -4).toFixed(2)}px, ${(yLeft + curY * -3).toFixed(2)}px, 0) rotate(${rLeft.toFixed(2)}deg)`

      const yRight = Math.sin(phase + 1.35) * 5.5
      const rRight = 8.5 + Math.sin(phase * 0.85 + 0.6) * 1.1
      rightRef.current!.style.transform =
        `translate3d(${(curX * -3).toFixed(2)}px, ${(yRight + curY * -3).toFixed(2)}px, 0) rotate(${rRight.toFixed(2)}deg)`

      const yCenter = Math.sin(phase + 2.55) * 6.5
      const sCenter = 1 + Math.sin(phase + 2.55) * 0.018
      centerRef.current!.style.transform =
        `translate3d(${(curX * 5).toFixed(2)}px, ${(yCenter + curY * 4).toFixed(2)}px, 0) scale(${sCenter.toFixed(4)})`

      raf = requestAnimationFrame(tick)
    }

    card.addEventListener('pointermove', onMove)
    card.addEventListener('pointerleave', onLeave)
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      card.removeEventListener('pointermove', onMove)
      card.removeEventListener('pointerleave', onLeave)
    }
  }, [reducedMotion])

  return (
    <div
      ref={cardRef}
      className={cn(
        'cf-breath relative flex w-full flex-col items-center overflow-hidden rounded-[22px] border border-line-soft bg-white/85 px-6 text-center',
        compact ? 'py-5' : 'max-w-[420px] py-8 mx-auto',
        className,
      )}
    >
      {!compact && (
        <div aria-hidden="true" className="cf-breath-rig relative mb-5 flex h-[150px] w-[220px] items-center justify-center">
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 220 150" fill="none">
            <line x1="16" y1="75" x2="204" y2="75" stroke="var(--cf-line-strong)" strokeWidth="1" strokeDasharray="3 4" />
            <line x1="110" y1="10" x2="110" y2="140" stroke="var(--cf-line-strong)" strokeWidth="1" strokeDasharray="3 4" />
            <circle cx="110" cy="75" r="58" stroke="var(--cf-line-strong)" strokeWidth="1" strokeDasharray="4 5" />
            <circle cx="110" cy="75" r="39" stroke="color-mix(in srgb, var(--cf-accent) 28%, transparent)" strokeWidth="1" strokeDasharray="2 4" />
          </svg>

          <div
            ref={leftRef}
            className="absolute left-[34px] top-[32px] flex h-[84px] w-[70px] flex-col justify-end gap-[6px] rounded-[13px] border-[1.5px] border-dashed border-line-strong bg-white/45 px-[11px] pb-[13px] shadow-[0_8px_20px_-12px_rgba(48,44,36,0.3)]"
          >
            <span className="h-[5px] rounded-full bg-line-strong/60" />
            <span className="h-[5px] w-[62%] rounded-full bg-line-strong/60" />
          </div>

          <div
            ref={rightRef}
            className="absolute right-[34px] top-[34px] flex h-[84px] w-[70px] flex-col justify-between rounded-[13px] border border-line-soft bg-white/55 p-[11px] shadow-[0_10px_24px_-14px_rgba(48,44,36,0.32)] backdrop-blur-[6px]"
          >
            <span className="h-[20px] w-[26px] self-end rounded-[6px] bg-line-strong/35" />
            <span className="h-[5px] w-[74%] rounded-full bg-line-strong/45" />
          </div>

          <div
            ref={centerRef}
            className="absolute z-10 flex h-[64px] w-[64px] items-center justify-center rounded-[18px] border border-cobalt/40 bg-cobalt-wash/80 text-cobalt shadow-[inset_0_1px_1px_rgba(255,255,255,0.9),0_14px_30px_-10px_var(--cf-accent)]"
          >
            {Icon ? <Icon size={24} strokeWidth={1.8} /> : <SparkGlyph />}
          </div>
        </div>
      )}

      <p className="text-[14px] font-semibold tracking-tight text-ink">{title}</p>
      {hint && <p className="mt-1 max-w-[280px] text-[12px] leading-relaxed text-ink-muted">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

function SparkGlyph() {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="none" aria-hidden="true">
      <path
        d="M12 2.2C12.9 7.3 16.7 11.1 21.8 12C16.7 12.9 12.9 16.7 12 21.8C11.1 16.7 7.3 12.9 2.2 12C7.3 11.1 11.1 7.3 12 2.2Z"
        fill="currentColor"
      />
    </svg>
  )
}

export default BreathingEmptyState
