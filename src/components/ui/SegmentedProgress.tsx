/*
 * 分段步进进度条（源自 MotionLab Studio · segmented-progress）。
 *
 * 多阶段任务进度：已完成段实心填满，进行中段带柔和流光扫描，支持点击单段跳转。
 */
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface SegmentedProgressProps {
  /** 总段数（如 4） */
  total: number
  /** 当前已完成/所处步骤（0 到 total） */
  current: number
  /** 当前阶段标题（可选） */
  label?: string
  /** 点击某一段时的回调（index 从 1 开始） */
  onStepClick?: (step: number) => void
  className?: string
}

export default function SegmentedProgress({
  total,
  current,
  label,
  onStepClick,
  className,
}: SegmentedProgressProps) {
  const safeTotal = Math.max(1, total)
  const clamped = Math.max(0, Math.min(safeTotal, current))
  const pct = Math.round((clamped / safeTotal) * 100)

  return (
    <div className={cn('flex w-full flex-col gap-2', className)}>
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold text-ink">
          {label ?? `步骤 ${clamped}/${safeTotal}`}
        </span>
        <span className="font-mono text-ink-muted tabular-nums">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={safeTotal}
        aria-valuenow={clamped}
        className="sp-bar"
        style={{ gridTemplateColumns: `repeat(${safeTotal}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: safeTotal }, (_, i) => {
          const step = i + 1
          const state =
            step < clamped
              ? 'done'
              : step === clamped
                ? clamped === safeTotal
                  ? 'done'
                  : 'current'
                : 'todo'
          return (
            <button
              key={step}
              type="button"
              data-no-ripple
              data-state={state}
              aria-label={`跳到第 ${step} 步`}
              disabled={!onStepClick}
              onClick={() => onStepClick?.(step)}
              className="sp-seg"
            >
              <div
                className="sp-fill"
                style={{ transform: state === 'todo' ? 'scaleX(0)' : 'scaleX(1)' }}
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}
