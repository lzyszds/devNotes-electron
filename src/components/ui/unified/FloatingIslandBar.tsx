/*
 * 悬浮玻璃药丸岛顶栏（FloatingIslandBar）：
 * 取代满大街横贯左右的传统硬通栏，提供：
 * - center：居中胶囊分段切换槽
 * - left / right：左右两侧悬浮玻璃药丸岛
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface FloatingIslandBarProps {
  center?: ReactNode
  left?: ReactNode
  right?: ReactNode
  className?: string
}

export function FloatingIslandBar({ center, left, right, className }: FloatingIslandBarProps) {
  return (
    <div className={cn('relative z-10 flex shrink-0 flex-col gap-2 px-4 pt-3 pb-1.5 md:px-5', className)}>
      {center && <div className="flex justify-center">{center}</div>}
      {(left || right) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{left}</div>
          <div className="flex flex-wrap items-center gap-2">{right}</div>
        </div>
      )}
    </div>
  )
}

export function GlassIsland({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return <div className={cn('us-island', className)}>{children}</div>
}
