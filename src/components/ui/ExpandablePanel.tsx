/*
 * 零跳动折叠面板（来自 tactile-ui 的 grid-template-rows 0fr -> 1fr 模式）。
 *
 * 为什么不用条件渲染 {open && <div />}：直接卸载/挂载会造成下方内容硬跳；
 * 用 CSS Grid 0fr -> 1fr 配合内层透明度与轻微模糊淡入，展开和收起完全顺滑、无高度估算误差。
 */
import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import './tactile.css'

export interface ExpandablePanelProps {
  /** 面板标题 */
  title: ReactNode
  /** 标题右侧辅助标签或简短说明 */
  meta?: ReactNode
  /** 展开后的内容 */
  children: ReactNode
  /** 受控展开态；不传则由组件内部管理 */
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}

export default function ExpandablePanel({
  title,
  meta,
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  className,
}: ExpandablePanelProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const isOpen = controlledOpen ?? innerOpen

  const toggle = () => {
    const next = !isOpen
    if (controlledOpen === undefined) setInnerOpen(next)
    onOpenChange?.(next)
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-[16px] border border-line bg-sheet/92 shadow-tile transition-colors',
        className,
      )}
    >
      <button
        type="button"
        data-no-ripple
        aria-expanded={isOpen}
        onClick={toggle}
        className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-wash/65 active:bg-wash/95 focus-visible:outline-none focus-visible:bg-wash/75"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-[13px] font-semibold text-ink">{title}</span>
          {meta && <span className="shrink-0 text-xs text-ink-muted">{meta}</span>}
        </div>
        <span
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-wash text-ink-muted transition-all duration-300 ease-[var(--spring)] group-active:scale-90',
            isOpen && 'rotate-180 bg-cobalt-wash text-cobalt',
          )}
        >
          <ChevronDown size={14} />
        </span>
      </button>

      <div className="tactile-collapse" data-open={isOpen ? 'true' : 'false'}>
        <div>
          <div className="border-t border-line-soft px-4 py-3 text-xs leading-relaxed text-ink-2">
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}
