/*
 * ServiceBar —— 云宫底部薄荷翡翠常驻服务条。
 *
 * 严格遵循云宫交互红线：
 * 底部常驻状态 / 服务条统一采用「薄荷翡翠半透明底 + 细翡翠描边 + 翡翠拨动开关」范式，
 * 复用 CelestialPill 表达托管状态，复用 JadeSwitch 承担主开关，右侧支持插入次级操作按钮。
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import CelestialPill from './CelestialPill'
import JadeSwitch from './JadeSwitch'

export interface ServiceBarProps {
  /** 服务名称（如「系统常驻服务」） */
  title: string
  /** 状态胶囊文案（默认随 enabled 在「托管运行中 / 已暂停」之间切换） */
  statusText?: string
  /** 补充说明文案（窄屏自动折叠隐藏） */
  description?: string
  /** 服务开关当前状态 */
  enabled: boolean
  /** 开关变更回调 */
  onToggle: (next: boolean) => void
  /** 开关左侧短标签（默认「托管」） */
  toggleLabel?: string
  /** 是否禁用开关 */
  disabled?: boolean
  /** 右侧附加轻操作（如「重载服务」按钮） */
  actions?: ReactNode
  className?: string
}

export default function ServiceBar({
  title,
  statusText,
  description,
  enabled,
  onToggle,
  toggleLabel = '托管',
  disabled = false,
  actions,
  className,
}: ServiceBarProps) {
  const pillLabel = statusText ?? (enabled ? '托管运行中' : '已暂停')

  return (
    <div
      className={cn(
        'tg-service-bar tg-glass flex flex-wrap items-center justify-between gap-2.5 rounded-[16px] px-4 py-2.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
        <span className="font-bold" style={{ color: 'var(--tg-jade-ink)' }}>
          {title}
        </span>
        <CelestialPill tone={enabled ? 'jade' : 'neutral'} dot={enabled} size="xs">
          {pillLabel}
        </CelestialPill>
        {description && (
          <span
            className="hidden md:inline text-[11.5px]"
            style={{ color: 'var(--tg-ink-muted)' }}
          >
            {description}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        {actions}
        <div className="flex items-center gap-2">
          <span
            className="text-[11.5px] font-medium"
            style={{ color: 'var(--tg-ink-muted)' }}
          >
            {toggleLabel}
          </span>
          <JadeSwitch
            checked={enabled}
            disabled={disabled}
            onChange={onToggle}
            ariaLabel={`${title}${toggleLabel}开关`}
          />
        </div>
      </div>
    </div>
  )
}
