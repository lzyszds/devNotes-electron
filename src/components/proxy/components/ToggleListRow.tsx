/*
 * 可切换的列表行：左侧开关/图标 + 主副文案 + 尾部操作。
 *
 * RulesView 的自定义规则行、MitmView 的 RewriteList 行结构和样式几乎逐字相同，
 * 各写一份还用了不同的边框 token。统一到这里，表面走语义 token（border-line /
 * bg-glass），两套主题下自动成立。
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface ToggleListRowProps {
  /** 左侧前导，一般是 Switch */
  leading?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  /** 主体可点击时传入（点整行触发） */
  onClick?: () => void
  /** 右侧操作按钮组 */
  trailing?: ReactNode
  /** 选中/高亮态（如当前命中项） */
  active?: boolean
  className?: string
}

export default function ToggleListRow({
  leading,
  title,
  subtitle,
  onClick,
  trailing,
  active = false,
  className,
}: ToggleListRowProps) {
  const content = (
    <div className="min-w-0 flex-1">
      <div className="min-w-0 truncate">{title}</div>
      {subtitle && <span className="block truncate text-[12px] text-ink-muted">{subtitle}</span>}
    </div>
  )

  return (
    <div
      className={cn(
        'flex min-h-11 items-center gap-2.5 rounded-xl border px-3.5 py-2 transition-colors',
        active ? 'border-cobalt bg-cobalt-wash' : 'border-line bg-glass hover:border-line-strong/80',
        className,
      )}
    >
      {/* leading（通常是 Switch）放在可点击主体外部，避免 <button> 嵌套 <button> 导致 DOM 报错与误触 */}
      {leading && <div className="shrink-0">{leading}</div>}
      {onClick ? (
        <button type="button" onClick={onClick} className="flex min-w-0 flex-1 cursor-pointer items-center text-left">
          {content}
        </button>
      ) : (
        content
      )}
      {trailing && <div className="flex shrink-0 items-center gap-1">{trailing}</div>}
    </div>
  )
}
