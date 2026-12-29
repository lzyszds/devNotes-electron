import type { ComponentType, ReactNode } from 'react'
import { buttonVariants } from './shadcn/button'
import SpringSegmented, { type SegmentMotion } from './SpringSegmented'

/*
 * 工具页的公共零件：冷白 · 玻璃 · 靛蓝（设计稿见 .oil-ui/cold-glass）。
 * 全站工具共用同一套表面、标题条、按钮和状态样式。
 *
 * 卡片不再「白底 + 灰框」：在玻璃瓷片里再套白卡会显得一层层叠框（lint 的
 * 「用边框分组过多」）。改成浅白玻璃填充 + 发丝线，靠色差和圆角分组。
 */

type IconComponent = ComponentType<{ size?: number | string; className?: string }>

/* ---------------- 表面与文本 ---------------- */

/** 卡片容器：接入四主题统一装饰底座（毛玻璃虹彩顶边/马卡龙瓷白双层边/云宫玉金描边） */
export const CARD =
  'us-card us-card-compact bg-sheet/92 rounded-[18px] border border-line shadow-tile flex flex-col'

/** 卡片标题条：冰雾浅白玻璃工作条，左侧粗体标题 + 标签，右侧操作 */
const CARD_HEAD =
  'relative flex items-center justify-between gap-2 px-3.5 h-[40px] rounded-t-[17px] shrink-0 border-b border-line-soft bg-glass-fill'

/** 卡片底栏 */
const CARD_FOOT =
  'relative flex items-center justify-between gap-3 px-3.5 h-8 rounded-b-[17px] shrink-0 border-t border-line-soft bg-glass-fill text-[10px] font-medium text-faint tabular-nums'

/** 卡片正文区的内边距 */
export const CARD_BODY = 'flex-1 min-h-0 p-4 flex flex-col bg-white/40'

/** 正文文本域：卡片内部直接铺满的无边框输入 */
export const BODY_TEXTAREA =
  'w-full flex-1 bg-transparent resize-none outline-none font-mono text-[13px] leading-6 text-ink placeholder:text-faint/70 disabled:cursor-not-allowed'

/** 只读结果区 */
export const BODY_OUTPUT =
  'flex-1 min-h-0 overflow-y-auto select-text whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-ink'

/** 卡片内的次要说明文字 */
export const META = 'text-[11px] text-ink-muted'

/** 等宽数值（字符数、计数等） */
export const META_MONO = 'font-mono text-[11px] text-ink-muted'

/** 卡内小标题（分组用） */
export const SECTION_LABEL =
  'text-[11px] font-semibold text-ink-muted'

/* ---------------- 按钮（底层复用 shadcn Button 唯一规范） ---------------- */

export const BTN = {
  primary: buttonVariants({ variant: 'default', size: 'sm' }),
  secondary: buttonVariants({ variant: 'outline', size: 'sm' }),
  ghost: buttonVariants({ variant: 'ghost', size: 'sm' }),
  danger: buttonVariants({ variant: 'destructive', size: 'sm' }),
} as const

export type ButtonVariant = keyof typeof BTN

export function buttonClass(variant: ButtonVariant, extra = '') {
  return `${BTN[variant]} ${extra}`
}

/** 顶栏「当前正在查看」类按钮的选中态：浅靛蓝底 + 靛蓝字，比实心按钮轻，不抢主操作 */
export const BTN_ACTIVE =
  'border-cobalt/25 bg-cobalt-wash text-cobalt hover:bg-cobalt-wash'

/* ---------------- 图标按钮 ---------------- */

const ICON_TONES = {
  neutral:
    'text-ink-muted hover:bg-wash hover:text-ink',
  brand:
    'text-ink hover:bg-wash hover:text-cobalt',
  danger:
    'text-danger hover:bg-danger-wash hover:text-danger',
  emerald:
    'text-jade bg-jade-wash hover:brightness-[0.97]',
} as const

export type IconTone = keyof typeof ICON_TONES

/** 卡片标题条上的小图标按钮（复制、清空、下载…） */
export function iconButtonClass(tone: IconTone = 'neutral', extra = '') {
  return `inline-flex items-center justify-center h-7 w-7 rounded-lg transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer ${ICON_TONES[tone]} ${extra}`
}

/* ---------------- 分段控件 ---------------- */

export interface SegmentOption<T extends string> {
  value: T
  label: ReactNode
  icon?: IconComponent
}

interface SegmentedProps<T extends string> {
  value: T
  options: readonly SegmentOption<T>[]
  onChange: (value: T) => void
  motion?: SegmentMotion
  className?: string
}

/**
 * 分段控件：统一委托给 SpringSegmented（紧凑胶囊档），支持 spring 弹簧滑移与 liquid 液态粘滞。
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  motion = 'spring',
  className = '',
}: SegmentedProps<T>) {
  return (
    <SpringSegmented
      value={value}
      options={options}
      onChange={onChange}
      motion={motion}
      size="sm"
      className={className}
    />
  )
}

/* ---------------- 语言/筛选用胶囊 ---------------- */

export function pillClass(active: boolean, extra = '') {
  // 胶囊形：全站筛选类按钮统一走这一套，改圆角只改这里
  return `inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] transition-all duration-150 shrink-0 cursor-pointer ${active
    ? 'font-semibold bg-cobalt-wash text-cobalt-deep border border-cobalt-line shadow-[0_1px_2px_rgba(59,91,217,.12)]'
    : 'font-medium text-ink-muted border border-transparent hover:bg-sheet/80 hover:text-ink'
    } ${extra}`
}

/* ---------------- 小标签 ---------------- */

const TAG_TONES = {
  brand: 'bg-cobalt-wash text-cobalt',
  emerald: 'bg-jade-wash text-jade',
  amber: 'bg-ochre-wash text-ochre',
  slate: 'bg-wash text-ink-muted',
} as const

export type TagTone = keyof typeof TAG_TONES

export function ToolTag({
  tone = 'slate',
  className = '',
  children,
}: {
  tone?: TagTone
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 h-5 px-1.5 rounded-md text-[10px] font-semibold shrink-0 ${TAG_TONES[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

/* ---------------- 空状态 ---------------- */

interface ToolEmptyProps {
  icon: IconComponent
  title: string
  hint?: string
  className?: string
}

export function ToolEmpty({ icon: Icon, title, hint, className = '' }: ToolEmptyProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-2.5 px-6 py-9 text-center ${className}`}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-line bg-sheet text-cobalt/80 shadow-tile">
        <Icon size={19} />
      </span>
      <p className="text-[13px] font-semibold text-ink">{title}</p>
      {hint && (
        <p className="max-w-[280px] break-words text-xs leading-relaxed text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  )
}

/* ---------------- 提示条 ---------------- */

const NOTICE_TONES = {
  error: 'border-danger/25 bg-danger-wash/85 text-danger',
  warn: 'border-ochre/25 bg-ochre-wash/85 text-ochre',
  info: 'border-cobalt-line bg-cobalt-wash/75 text-cobalt-deep',
} as const

export type NoticeTone = keyof typeof NOTICE_TONES

interface ToolNoticeProps {
  tone?: NoticeTone
  icon?: IconComponent
  children: ReactNode
  className?: string
}

export function ToolNotice({ tone = 'info', icon: Icon, children, className = '' }: ToolNoticeProps) {
  return (
    <div
      className={`flex shrink-0 items-start gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-xs leading-relaxed shadow-[0_2px_8px_-4px_rgba(17,21,28,0.08)] ${NOTICE_TONES[tone]} ${className}`}
    >
      {Icon && <Icon size={14} className="mt-0.5 shrink-0" />}
      <div className="min-w-0 flex-1 font-medium">{children}</div>
    </div>
  )
}

/* ---------------- 卡片与标题条 ---------------- */

interface ToolCardProps {
  children: ReactNode
  className?: string
  fill?: boolean
  /** 是否渲染四主题专属四角装饰（默认开启） */
  corners?: boolean
}

export function ToolCard({ children, className = '', fill = true, corners = true }: ToolCardProps) {
  return (
    <div className={`${CARD} ${fill ? 'flex-1' : ''} ${className}`}>
      {corners && (
        <>
          <span className="us-corner us-c-tl" aria-hidden="true" />
          <span className="us-corner us-c-tr" aria-hidden="true" />
          <span className="us-corner us-c-bl" aria-hidden="true" />
          <span className="us-corner us-c-br" aria-hidden="true" />
        </>
      )}
      {children}
    </div>
  )
}

interface ToolCardHeaderProps {
  title: ReactNode
  icon?: ComponentType<{ size?: number | string; className?: string }>
  sublabel?: ReactNode
  meta?: ReactNode
  tag?: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  className?: string
}

export function ToolCardHeader({
  title,
  icon: Icon,
  sublabel,
  meta,
  tag,
  badge,
  actions,
  className = '',
}: ToolCardHeaderProps) {
  return (
    <div className={`${CARD_HEAD} ${className}`}>
      <div className="flex items-center gap-2 min-w-0">
        {Icon && <Icon size={14} className="text-cobalt shrink-0" />}
        <span className="text-xs font-bold text-ink truncate flex items-center gap-1.5">
          {title}
          {sublabel && <span className="text-[10px] text-faint font-normal font-mono">{sublabel}</span>}
        </span>
        {meta && <span className="text-[11px] text-ink-muted font-normal truncate">{meta}</span>}
        {tag}
        {badge}
      </div>
      {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
    </div>
  )
}

interface ToolCardFooterProps {
  children: ReactNode
  className?: string
}

export function ToolCardFooter({ children, className = '' }: ToolCardFooterProps) {
  return <div className={`${CARD_FOOT} ${className}`}>{children}</div>
}

/* ---------------- 底部动作条 ---------------- */

interface ToolActionBarProps {
  info?: ReactNode
  children: ReactNode
  className?: string
}

export function ToolActionBar({ info, children, className = '' }: ToolActionBarProps) {
  return (
    <div
      className={`bg-glass rounded-2xl border border-line shadow-tile px-4 py-2 min-h-[44px] flex items-center justify-between gap-x-3 gap-y-2 flex-wrap shrink-0 ${className}`}
    >
      {info && (
        <div className="text-[11px] text-ink-muted min-w-0 flex items-center gap-2.5">
          {info}
        </div>
      )}
      <div className={`flex items-center gap-2 ${info ? 'ml-auto' : ''}`}>{children}</div>
    </div>
  )
}

/* ---------------- 统计小格 ---------------- */

interface StatTileProps {
  label: string
  value: ReactNode
  tone?: 'neutral' | 'emerald' | 'rose' | 'amber' | 'brand'
}

const STAT_TONES = {
  neutral: 'text-ink-muted',
  emerald: 'text-jade',
  rose: 'text-danger',
  amber: 'text-ochre',
  brand: 'text-cobalt',
} as const

export function StatTile({ label, value, tone = 'neutral' }: StatTileProps) {
  return (
    <div className="bg-glass rounded-2xl border border-line px-4 py-3 shadow-tile">
      <p className={`text-[11px] font-medium mb-0.5 ${STAT_TONES[tone]}`}>{label}</p>
      <p className="text-xl font-bold text-ink tabular-nums leading-tight">
        {value}
      </p>
    </div>
  )
}
