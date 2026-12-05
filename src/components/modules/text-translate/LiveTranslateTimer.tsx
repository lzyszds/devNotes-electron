import { memo, useEffect, useState } from 'react'

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/**
 * 单个数字滚筒（0~9 竖向轨道）。
 *
 * 高度固定为 1.2em、宽度固定为 1ch，配合 translateY(-digit * 10%) 做上下翻转；
 * 用 inline-flex + overflow-hidden 锁死视窗，保证所有位数与单位始终在一条水平线上。
 */
const DigitReel = memo(function DigitReel({ digit }: { digit: number }) {
  return (
    <span
      className="relative inline-block overflow-hidden align-middle"
      style={{ height: '1.25em', width: '1ch', lineHeight: '1.25em' }}
      aria-hidden="true"
    >
      <span
        className="flex flex-col will-change-transform motion-reduce:transition-none"
        style={{
          transform: `translateY(-${digit * 10}%)`,
          transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {DIGITS.map((n) => (
          <span
            key={n}
            className="block text-center"
            style={{ height: '1.25em', lineHeight: '1.25em' }}
          >
            {n}
          </span>
        ))}
      </span>
    </span>
  )
})

/**
 * 滚轮式毫秒数字（如 186ms）。
 *
 * 从右向左按位次给 key（个位=0、十位=1、百位=2…），进位时已有位保持挂载
 * 继续平滑上下翻滚，不会整串重置闪动。
 */
export const RollingMs = memo(function RollingMs({
  value,
  className = '',
}: {
  value: number
  className?: string
}) {
  const safe = Math.max(0, Math.round(value))
  const chars = String(safe).split('')
  return (
    <span
      className={`inline-flex items-center font-mono tabular-nums leading-[1.25] ${className}`}
      aria-label={`${safe}ms`}
    >
      {chars.map((ch, idx) => {
        const posFromRight = chars.length - 1 - idx
        return <DigitReel key={posFromRight} digit={Number(ch)} />
      })}
      <span className="ml-[1px] leading-[1.25]">ms</span>
    </span>
  )
})

export interface OcrTimingSnapshot {
  ocrMs: number
  translateMs?: number
  combinedMs?: number
}

export interface LiveTranslateTimerProps {
  isTranslating: boolean
  elapsed: number | null
  ocrTiming?: OcrTimingSnapshot | null
  /** compact 用于顶部灵动岛胶囊，只显示数字；full 用于译文区眉标，带状态点与分段耗时 */
  variant?: 'compact' | 'full'
}

/**
 * 翻译耗时实时动态计时器。
 *
 * 计时状态完全收在组件内部（memo 隔离）：翻译期间每 55ms 刷新一次本地毫秒数，
 * 驱动每位数字在一条水平线上平滑上下翻转；翻译结束后精准落定到真实 elapsed，
 * 不触发父级翻译页整页重渲染。
 */
const LiveTranslateTimer = memo(function LiveTranslateTimer({
  isTranslating,
  elapsed,
  ocrTiming,
  variant = 'full',
}: LiveTranslateTimerProps) {
  const [liveMs, setLiveMs] = useState(0)

  useEffect(() => {
    if (!isTranslating) return
    const startedAt = performance.now()
    setLiveMs(0)
    const timer = window.setInterval(() => {
      setLiveMs(Math.round(performance.now() - startedAt))
    }, 55)
    return () => window.clearInterval(timer)
  }, [isTranslating])

  // 紧凑模式：放进顶部灵动岛引擎胶囊里
  if (variant === 'compact') {
    if (isTranslating) {
      return <RollingMs value={liveMs} className="text-[10.5px] text-[var(--cf-ink)] dark:text-[var(--cf-wash)]" />
    }
    if (ocrTiming?.translateMs !== undefined) {
      const total = ocrTiming.combinedMs ?? ocrTiming.ocrMs + ocrTiming.translateMs
      return (
        <span
          title={`识别 ${Math.round(ocrTiming.ocrMs)}ms + 翻译 ${Math.round(ocrTiming.translateMs)}ms`}
          className="inline-flex items-center"
        >
          <RollingMs value={total} className="text-[10.5px] text-[var(--cf-muted)]" />
        </span>
      )
    }
    if (elapsed !== null) {
      return <RollingMs value={elapsed} className="text-[10.5px] text-[var(--cf-muted)]" />
    }
    return null
  }

  // 完整模式：放进译文区眉标右侧
  if (isTranslating) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cf-ink)] dark:text-[var(--cf-wash)]">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--cf-accent)] dark:bg-[var(--cf-wash)] animate-pulse shrink-0" />
        <span className="text-[var(--cf-muted)]">翻译中</span>
        <RollingMs value={liveMs} />
      </span>
    )
  }

  if (ocrTiming?.translateMs !== undefined) {
    const total = ocrTiming.combinedMs ?? ocrTiming.ocrMs + ocrTiming.translateMs
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
        <span className="inline-flex items-center gap-0.5" title="识别耗时">
          <span>识别</span>
          <RollingMs value={ocrTiming.ocrMs} />
        </span>
        <span className="opacity-40">·</span>
        <span className="inline-flex items-center gap-0.5" title="翻译耗时">
          <span>翻译</span>
          <RollingMs value={ocrTiming.translateMs} />
        </span>
        <span className="opacity-40">·</span>
        <span className="inline-flex items-center gap-0.5 font-semibold" title="合计耗时">
          <span>合计</span>
          <RollingMs value={total} />
        </span>
      </span>
    )
  }

  if (elapsed !== null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
        <span>耗时</span>
        <RollingMs value={elapsed} />
      </span>
    )
  }

  return null
})

export default LiveTranslateTimer
