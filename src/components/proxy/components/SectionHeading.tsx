/*
 * 区块标题：卡片外的「小节名 + 说明 + 右侧操作」。
 *
 * RulesView 直接写 <h3>、ProfilesView/MitmView 用 <span>，字号与间距各不相同。
 * 统一到这里，字号回到 13px 并统一字重与颜色，右侧 actions 右对齐。
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SectionHeadingProps {
  title: ReactNode
  meta?: ReactNode
  /** 标题右侧的计数等轻量信息，靠左紧跟标题 */
  count?: ReactNode
  /** 右对齐的操作按钮 */
  actions?: ReactNode
  className?: string
}

export default function SectionHeading({ title, meta, count, actions, className }: SectionHeadingProps) {
  return (
    <div className={cn('flex min-h-8 items-center justify-between gap-3', className)}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
        {meta && <span className="text-[12px] text-ink-muted">{meta}</span>}
        {count}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  )
}
