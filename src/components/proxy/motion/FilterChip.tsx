/*
 * 弹簧筛选芯片（设计稿的 Spring Filter Chips）：选中时对勾从 0 宽弹开。
 *
 * 对勾用 width 0 → 12px 的弹簧过渡而不是 display 切换，所以选中时整颗芯片会
 * 「长出一截」，文字不会被原地顶跳。
 * 地区 Chip 用 country 传地区码，内部渲染国旗（与原有地区 pill 一致）。
 */
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '../components/TagLabel'

export interface FilterChipProps {
  label: string
  count?: number
  active: boolean
  onClick: () => void
  /** ISO 地区码，传了就在文字前渲染国旗 */
  country?: string
}

export default function FilterChip({ label, count, active, onClick, country }: FilterChipProps) {
  return (
    <button
      type="button"
      className={cn('px-chip', active && 'is-on')}
      aria-pressed={active}
      onClick={onClick}
    >
      <span className="px-chip-ck" aria-hidden>
        <Check size={10} strokeWidth={3.2} />
      </span>
      {country && <CountryFlag code={country} size={13} />}
      <span className="ml-0.5">{label}</span>
      {count !== undefined && <span className="ml-1 font-mono text-[10px] opacity-55">{count}</span>}
    </button>
  )
}
