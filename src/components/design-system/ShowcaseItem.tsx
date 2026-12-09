/*
 * 设计系统工作台的三块共用外壳：DsSection / DsItem / DsRow。
 *
 * 2026-12 全新重做（Tactile Bento Studio）：
 * 摒弃旧版「50 条折叠文字行」—— 打开设计页应该一眼看到所有活组件的真实质感、
 * 直接点按/拖拽/试手感，而不是先点开一堆折叠条才知道按钮长什么样。
 *
 * - DsSection：带图标徽章的分组头 + 自适应 Bento 网格（宽演示卡自动跨两列）；
 * - DsItem：每件组件是一张独立的触感卡片（顶部标题 + 一键复制导入路径，中间浅点阵画布
 *   直接渲染活组件，底部精简说明与变体标签）；
 * - 内置搜索过滤上下文（DsStudioContext），顶栏搜索框输入时实时筛选所有卡片。
 */
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Check, Copy, type LucideIcon } from 'lucide-react'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { DS_COMPONENTS, DS_GROUPS, type DsComponent, type DsGroupId } from './registry'

/* ------------------------------------------------------------------ */
/* 工作台上下文：搜索词 + 展示密度                                      */
/* ------------------------------------------------------------------ */

export interface DsStudioState {
  query: string
  compact: boolean
}

export const DsStudioContext = createContext<DsStudioState>({
  query: '',
  compact: false,
})

function matchesQuery(item: DsComponent, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    item.name,
    item.key,
    item.summary,
    item.importPath,
    ...(item.variants ?? []),
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(q)
}

/* ------------------------------------------------------------------ */
/* 分组外壳                                                            */
/* ------------------------------------------------------------------ */

export function DsSection({
  id,
  title,
  hint,
  icon,
  children,
}: {
  id: DsGroupId
  title: string
  hint?: string
  icon?: LucideIcon
  children: ReactNode
}) {
  const { query } = useContext(DsStudioContext)
  const groupMeta = DS_GROUPS.find((g) => g.id === id)
  const Icon = icon ?? groupMeta?.icon
  const groupItems = DS_COMPONENTS.filter((item) => item.group === id)
  const visibleCount = query.trim()
    ? groupItems.filter((item) => matchesQuery(item, query)).length
    : groupItems.length

  // 搜索模式下当前分组无匹配条目时直接隐藏，避免空标题占位
  if (query.trim() && visibleCount === 0 && id !== 'foundations') {
    return null
  }

  return (
    <section id={`ds-${id}`} className="scroll-mt-4 flex flex-col gap-3.5">
      <header className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2.5">
          {Icon && (
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-cobalt-line bg-cobalt-wash text-cobalt shadow-[0_1px_0_rgba(255,255,255,.85)_inset]">
              <Icon size={15} />
            </span>
          )}
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
              <span className="inline-flex h-5 items-center rounded-full bg-wash px-2 font-mono text-[11px] font-semibold text-ink-muted tabular-nums">
                {visibleCount}
              </span>
            </div>
            {(hint ?? groupMeta?.hint) && (
              <p className="text-xs leading-relaxed text-ink-muted">{hint ?? groupMeta?.hint}</p>
            )}
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:grid-flow-dense">{children}</div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 一键复制导入路径胶囊                                                 */
/* ------------------------------------------------------------------ */

function CopyImportPill({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={`点击复制：${value}`}
      aria-label={`复制导入路径 ${value}`}
      onClick={() => {
        void copyText(value).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
      className={cn(
        'inline-flex max-w-[240px] items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-all duration-150 active:scale-[0.97]',
        copied
          ? 'border-jade/30 bg-jade-wash text-jade'
          : 'border-line bg-wash/80 text-ink-2 hover:border-line-strong hover:bg-sheet hover:text-cobalt',
      )}
    >
      <span className="truncate">{copied ? '已复制导入路径' : value}</span>
      {copied ? <Check size={11} className="shrink-0" /> : <Copy size={11} className="shrink-0 opacity-65" />}
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* 单张 Bento 活组件卡                                                 */
/* ------------------------------------------------------------------ */

/**
 * 一张组件展示卡：直接渲染活组件，不再藏在折叠行里。
 * - stacked：宽幅/多行演示（表单、表格、策略卡、悬浮坞等），在宽屏下自动跨两列；
 * - thumb 保留为可选兼容参数，新卡片直接展示完整 body()。
 */
export function DsItem({
  item,
  body,
  stacked = false,
}: {
  item: DsComponent
  thumb?: ReactNode
  body: () => ReactNode
  stacked?: boolean
}) {
  const { query, compact } = useContext(DsStudioContext)
  if (!matchesQuery(item, query)) return null

  const first = item.firstChoice ?? item.variants?.[0]

  return (
    <article
      className={cn(
        'group flex flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 shadow-tile transition-[border-color,box-shadow] duration-200 hover:border-line-strong',
        stacked && 'xl:col-span-2',
      )}
    >
      {/* 顶部标题条：严格单行对齐，避免左右两张配对卡片因标题折行导致高度错位 */}
      <div className="flex flex-nowrap items-center justify-between gap-2 border-b border-line-soft px-4 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h3 className="truncate text-[13px] font-semibold text-ink" title={item.name}>
            {item.name}
          </h3>
          {first && (
            <span className="shrink-0 rounded-full border border-cobalt-line bg-cobalt-wash px-2 py-0.5 font-mono text-[10px] font-semibold leading-none text-cobalt-deep">
              {first}
            </span>
          )}
        </div>
        <CopyImportPill value={item.importPath} />
      </div>

      {/* 中央活组件画布：极淡点阵背景 + 真实可交互演示 */}
      <div
        className={cn(
          'relative flex-1 bg-[radial-gradient(rgba(17,21,28,0.045)_1px,transparent_1px)] [background-size:16px_16px] bg-desk/55',
          compact ? 'px-3.5 py-3.5' : 'px-5 py-5',
          stacked ? 'flex w-full flex-col gap-4' : 'flex flex-wrap items-center gap-3.5',
        )}
      >
        {body()}
      </div>

      {/* 底部元信息：一句话使用原则 + 变体胶囊 */}
      <div className="flex flex-col gap-2 border-t border-line-soft bg-sheet px-4 py-2.5">
        <p className="text-xs leading-relaxed text-ink-muted">{item.summary}</p>
        {!compact && item.variants && item.variants.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {item.variants.map((variant) => (
              <span
                key={variant}
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[10px] leading-none',
                  variant === first
                    ? 'bg-cobalt-wash font-semibold text-cobalt'
                    : 'bg-wash text-ink-muted',
                )}
              >
                {variant}
              </span>
            ))}
          </div>
        )}
      </div>
    </article>
  )
}

/* ------------------------------------------------------------------ */
/* 演示行                                                              */
/* ------------------------------------------------------------------ */

export function DsRow({
  label,
  children,
  className,
}: {
  label?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      {label && (
        <span className="font-mono text-[11px] font-medium tracking-wide text-faint">
          {label}
        </span>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">{children}</div>
    </div>
  )
}
