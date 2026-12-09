/*
 * 策略组摘要卡（代理页「策略组」顶部那一排可横滑的小卡）。
 *
 * 以前这段 JSX 内联在 PoliciesView 里，展示页没法复用，AI 想再造一个「选一组」的
 * 卡片时就没有参照。抽出来后：
 * - 视觉（.px-pg 的悬停上浮、选中描边 + 投影、按下回弹）来自 ./tactile.css；
 * - 这里只管内容布局：组名 + 国旗/图标 + 类型徽章，第二行是当前节点与延迟胶囊。
 *
 * 延迟用 LatencyChip，和节点卡同一颗胶囊，不会出现同一页两种延迟样式。
 */
import type { ComponentType, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { CountryFlag } from './TagLabel'
import LatencyChip, { type LatencyState } from './LatencyChip'
import './tactile.css'

export interface PolicyGroupCardProps {
  /** 组名（已是可读文案，emoji 由调用方摘掉） */
  name: string
  /** 组的类型徽章文案：选择 / 自动 / 回落 … */
  typeLabel: string
  /** 当前选中的节点名 */
  selection: string
  latency?: LatencyState
  /** 地区码，提供时画小国旗，否则用 icon */
  regionCode?: string
  icon?: ComponentType<{ size?: number | string; className?: string }>
  selected?: boolean
  onClick?: () => void
  className?: string
}

export default function PolicyGroupCard({
  name,
  typeLabel,
  selection,
  latency,
  regionCode,
  icon: Icon,
  selected = false,
  onClick,
  className,
}: PolicyGroupCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn('px-pg flex snap-start flex-col', selected && 'is-on', className)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold text-ink">
          {regionCode ? (
            <CountryFlag code={regionCode} size={13} />
          ) : Icon ? (
            <Icon size={13} className="shrink-0 text-ink-muted" />
          ) : null}
          <span className="truncate">{name}</span>
        </span>
        <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
          {typeLabel}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-ink-muted">{selection}</span>
        <LatencyChip latency={latency} className="shrink-0" />
      </div>
    </button>
  )
}

/** 卡片里可放的小徽章（AUTO 等），统一圆角与字号 */
export function PolicyGroupBadge({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded bg-cobalt-wash px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cobalt">
      {children}
    </span>
  )
}
