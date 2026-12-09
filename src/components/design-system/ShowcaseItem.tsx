/*
 * 展示页的三块共用外壳：DsSection / DsItem / DsRow。
 *
 * 2026-12 重做：原先每张组件卡都把「名称 + 导入路径 + 说明 + 全部变体」一次摊开，
 * 七个分组几十张卡铺在一页里，第一眼看到的是密密麻麻的表格，反而找不到要的东西。
 * 现在改成折叠清单：
 * - 收起态只有一行：组件名 + 效果缩略 + 首选变体名，一屏能扫完一组；
 * - 点开才加载 importPath、说明、全部变体和真实可交互的演示；
 * - 演示体在展开时才调用，弹窗、计时器这类副作用不会在收起状态下偷偷跑。
 *
 * 同类组件只保留一张卡：每类的唯一首选标在 registry 的 firstChoice 上，
 * 其余形态收进 variants 用文字说明，不再每种形态各占一行 —— 那是「重复」观感的主要来源。
 */
import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, Copy, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { DS_COMPONENTS, type DsComponent, type DsGroupId } from './registry'

/* ------------------------------------------------------------------ */
/* 分组外壳                                                            */
/* ------------------------------------------------------------------ */

/**
 * 一个分组的标题区。id 固定为 ds-<groupId>，吸顶导航靠它定位。
 * 分组内只放折叠行的扁平列表，不再塞二级区块。
 */
export function DsSection({
  id,
  title,
  hint,
  icon: Icon,
  children,
}: {
  id: DsGroupId
  title: string
  hint?: string
  icon?: LucideIcon
  children: ReactNode
}) {
  const count = DS_COMPONENTS.filter((item) => item.group === id).length
  return (
    <section
      id={`ds-${id}`}
      className="scroll-mt-4 flex flex-col gap-2 border-t border-line-soft pt-6 first:border-t-0 first:pt-0"
    >
      <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        {Icon && (
          <span className="flex h-6 w-6 items-center justify-center self-center rounded-md bg-cobalt-wash text-cobalt">
            <Icon size={13} />
          </span>
        )}
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <span className="rounded-md bg-wash px-1.5 py-0.5 font-mono text-xs text-ink-muted tabular-nums">
          {count}
        </span>
        {hint && <p className="w-full text-xs leading-relaxed text-ink-muted">{hint}</p>}
      </header>
      <ul className="flex flex-col gap-1">{children}</ul>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 复制导入路径                                                        */
/* ------------------------------------------------------------------ */

function CopyImportPath({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`复制导入路径 ${value}`}
      className="h-6 w-6 shrink-0 text-faint hover:text-ink"
      onClick={() => {
        void copyText(value).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1400)
        })
      }}
    >
      {copied ? <Check size={12} className="text-jade" /> : <Copy size={12} />}
    </Button>
  )
}

/* ------------------------------------------------------------------ */
/* 单条折叠行                                                          */
/* ------------------------------------------------------------------ */

/**
 * 一条组件：收起时一行，点开后是「导入路径 / 说明 / 变体 / 活的演示」。
 * - thumb：收起态右侧那一小块效果缩略（一颗真的按钮、一个开关），
 *   不展开也知道它长什么样；不传就退回一句话说明。
 * - body：演示体，只有展开时才调用，避免收起状态下也挂一堆弹窗 / 滑动条。
 */
export function DsItem({
  item,
  thumb,
  body,
  stacked = false,
}: {
  item: DsComponent
  thumb?: ReactNode
  body: () => ReactNode
  /** 演示区改成竖排（表格、多行表单这类横排放不下的） */
  stacked?: boolean
}) {
  const [open, setOpen] = useState(false)
  const first = item.firstChoice ?? item.variants?.[0]
  return (
    <li className="overflow-hidden rounded-md border border-line bg-sheet">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-wash"
      >
        <ChevronDown
          size={13}
          className={cn('shrink-0 text-faint transition-transform', open && 'rotate-180')}
        />
        <span className="w-44 shrink-0 truncate text-sm font-medium text-ink">{item.name}</span>
        <span className="min-w-0 flex-1 overflow-hidden">
          {thumb ?? <span className="truncate text-xs text-ink-muted">{item.summary}</span>}
        </span>
        {first && (
          <span className="shrink-0 rounded-sm bg-wash px-1.5 py-0.5 font-mono text-xs leading-none text-ink-2">
            {first}
          </span>
        )}
      </button>

      {open && (
        <div className="border-t border-line-soft">
          <div className="flex flex-col gap-1.5 px-3.5 pb-2.5 pt-2.5">
            <div className="flex min-w-0 items-center gap-1">
              <code className="min-w-0 break-all rounded-sm bg-wash px-1.5 py-0.5 font-mono text-xs leading-snug text-cobalt-deep">
                {item.importPath}
              </code>
              <CopyImportPath value={item.importPath} />
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">{item.summary}</p>
            {item.variants && item.variants.length > 0 && (
              <ul className="flex flex-wrap items-center gap-1">
                {item.variants.map((variant) => (
                  <li
                    key={variant}
                    className={cn(
                      'rounded-sm px-1.5 py-0.5 font-mono text-xs leading-none',
                      variant === first ? 'bg-cobalt-wash text-cobalt' : 'bg-wash-strong/60 text-ink-2',
                    )}
                  >
                    {variant}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div
            className={cn(
              'border-t border-line-soft bg-wash/60 px-3.5 py-3',
              stacked ? 'flex w-full flex-col gap-3' : 'flex flex-wrap items-center gap-3',
            )}
          >
            {body()}
          </div>
        </div>
      )}
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* 演示行                                                              */
/* ------------------------------------------------------------------ */

/** 演示行：自动换行、竖向居中，每个子元素标一次小标题 */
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
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label && <span className="font-mono text-xs tracking-wide text-faint">{label}</span>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}
