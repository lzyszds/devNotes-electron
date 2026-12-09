/*
 * 展示页的三块共用外壳：DsSection / ShowcaseItem / DsRow。
 *
 * 为什么分三个组件而不是让各分组自己排版：七个分组由不同的人（或 agent）写，
 * 只要卡片外壳统一从这里取，各分组就天然长成一个样子 —— 这本身就是在演示
 * 「复用公共件」这件事的内容，而不是只写在文字里。
 *
 * 卡片里刻意不展示代码片段：用户要的是「长什么样 + 从哪导入 + 有哪些变体」，
 * 代码一贴，AI 就会去抄外面那份抄错的版本。
 */
import { useState, type ReactNode } from 'react'
import { Check, Copy, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { DS_COMPONENTS, type DsComponent, type DsGroupId } from './registry'

/* ------------------------------------------------------------------ */
/* 分组外壳                                                            */
/* ------------------------------------------------------------------ */

/**
 * 一个分组（基础 / 表单 / 操作 …）的标题区。
 * id 固定为 ds-<groupId>，DesignSystemLab 的吸顶导航靠它 scrollIntoView。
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
  // 分组数量直接从注册表数，省得每个分组自己维护一个数字（改注册表忘了改这里就会对不上）
  const count = DS_COMPONENTS.filter((item) => item.group === id).length
  return (
    <section
      id={`ds-${id}`}
      className="scroll-mt-4 flex flex-col gap-3 border-t border-line-soft pt-6 first:border-t-0 first:pt-0"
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
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 单个组件卡片                                                        */
/* ------------------------------------------------------------------ */

/** 导入路径的复制按钮：只复制导入路径本身，HUD 通知由 ToastProvider 负责 */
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

/**
 * 注册表条目的卡片外壳。
 * - stacked：演示区改成竖排（全宽表格、表格、弹窗触发器这类不适合横排的例子）
 * - className：透传到卡片根节点，允许分组给特别高的演示区留自定义高度
 */
export function ShowcaseItem({
  item,
  children,
  stacked = false,
  className,
}: {
  item: DsComponent
  children: ReactNode
  stacked?: boolean
  className?: string
}) {
  return (
    <article
      id={`ds-item-${item.key}`}
      className={cn(
        'flex scroll-mt-4 flex-col overflow-hidden rounded-lg border border-line bg-sheet',
        className,
      )}
    >
      <header className="flex flex-col gap-1.5 px-3.5 pt-3">
        {/* 名称行：左侧是导出名，右侧固定一枚「禁止自造」标记，扫一眼就知道这一卡对应的是公共件 */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold text-ink">{item.name}</h3>
          <span className="rounded-sm border border-line-soft bg-wash px-1.5 py-0.5 text-xs font-medium text-ink-muted">
            禁止自造
          </span>
          {item.variants && item.variants.length > 0 && (
            <ul className="flex min-w-0 flex-wrap items-center gap-1">
              {item.variants.map((variant) => (
                <li
                  key={variant}
                  className="rounded-sm bg-wash-strong/60 px-1.5 py-0.5 font-mono text-xs leading-none text-ink-2"
                >
                  {variant}
                </li>
              ))}
            </ul>
          )}
        </div>
        {/* 唯一导入路径：等宽字体 + 可复制，路径太长时换行而不是横向撑破卡片 */}
        <div className="flex min-w-0 items-center gap-1">
          <code className="min-w-0 break-all rounded-sm bg-sheet px-1.5 py-1 font-mono text-xs leading-snug text-cobalt-deep">
            {item.importPath}
          </code>
          <CopyImportPath value={item.importPath} />
        </div>
        <p className="text-xs leading-relaxed text-ink-muted">{item.summary}</p>
      </header>

      {/* 演示区：下沉一层暖灰告诉读者「这里就是活组件」，与卡片头部区分开 */}
      {/*
       * 默认横排：按钮、徽章这类小件一个挨一个最省垂直空间；
       * stacked 给全宽件（表格、表单、textarea）用，它们横排放不下或者会被压变形。
       */}
      <div
        className={cn(
          'mt-3 border-t border-line-soft bg-wash/60 px-3.5 py-3',
          stacked ? 'flex w-full flex-col gap-3' : 'flex flex-wrap items-center gap-3',
        )}
      >
        {children}
      </div>
    </article>
  )
}

/* ------------------------------------------------------------------ */
/* 演示行                                                              */
/* ------------------------------------------------------------------ */

/**
 * 演示行：自动换行、竖向居中，每个子元素标一次「说明」。
 * 分组里一个 ShowcaseItem 往往要演示多组（按钮六种变体 + 四种尺寸 + 禁用态），
 * 每组配一句小标题比堆在一起更易读。
 */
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
      {label && (
        <span className="font-mono text-xs tracking-wide text-faint">{label}</span>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}
