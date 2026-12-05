import type { ReactNode } from "react"
import { Plus, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"

/*
 * 全站统一二级/三级侧栏骨架（WorkspaceSidebar）：
 *
 * 尺寸与色彩标尺（冷白 · 玻璃 · 靛蓝）：
 * - 二级分类树（可选展开）：宽 208px，浅冷灰底，右侧 --cf-line 发丝线，顶栏 h-11 (44px) px-2.5
 * - 三级记录列表：自适应填满 ResizablePanel（flex-1 min-w-0），透明底让主画布的玻璃透出来，
 *   顶栏 h-11 (44px) px-2.5，列表区 p-1.5，可选底栏 h-9 (36px) px-3
 *
 * 这一层是「画布上的第二张纸」，不再自绘外框：它本来就贴在 .cf-sheet 玻璃瓷片内部，
 * 再画一条外框 / 换一种底色会和外壳的圆角、光斑打架。
 */

export function WorkspaceSidebar({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-row h-full w-full select-none overflow-hidden",
        className
      )}
    >
      {children}
    </div>
  )
}

export interface WorkspaceTreePanelProps {
  open: boolean
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}

export function WorkspaceTreePanel({
  open,
  title,
  action,
  children,
  className,
}: WorkspaceTreePanelProps) {
  return (
    <aside
      style={{ width: open ? 208 : 0 }}
      className={cn(
        "bg-[rgba(17,21,28,0.025)] border-r border-[var(--cf-line)] flex flex-col h-full flex-shrink-0 overflow-hidden",
        open ? "opacity-100" : "w-0 opacity-0 border-r-0",
        className
      )}
    >
      <div className="h-11 px-2.5 border-b border-[var(--cf-line-soft)] flex items-center justify-between flex-shrink-0">
        <span className="font-bold text-xs text-[var(--cf-ink)] tracking-tight truncate">
          {title}
        </span>
        {action}
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-1">
        {children}
      </div>
    </aside>
  )
}

export interface WorkspaceListPanelProps {
  header: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  onDragOver?: React.DragEventHandler<HTMLDivElement>
  onDrop?: React.DragEventHandler<HTMLDivElement>
}

export function WorkspaceListPanel({
  header,
  footer,
  children,
  className,
  bodyClassName,
  onDragOver,
  onDrop,
}: WorkspaceListPanelProps) {
  return (
    <section
      className={cn(
        "flex-1 min-w-0 bg-white/55 flex flex-col h-full overflow-hidden",
        className
      )}
    >

      {/* 列表头由调用方组合传进来（搜索框 / 标题 + 计数），这里只管版式位置 */}
      {header && (
        <div className="h-11 px-2.5 flex items-center flex-shrink-0">
          {header}
        </div>
      )}

      <div
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={cn("flex-1 overflow-y-auto p-1.5 space-y-1", bodyClassName)}
      >
        {children}
      </div>
      {footer && (
        <div className="min-h-9 px-3 py-1.5 border-t border-[var(--cf-line-soft)] flex items-center justify-between flex-shrink-0 text-[11px] text-[var(--cf-muted)] bg-white/45 backdrop-blur-md rounded-b-[inherit]">
          {footer}
        </div>
      )}
    </section>
  )
}

export interface WorkspaceSearchInputProps {
  value: string
  onChange: (value: string) => void
  onClear?: () => void
  placeholder?: string
  className?: string
}

export function WorkspaceSearchInput({
  value,
  onChange,
  onClear,
  placeholder = "搜索...",
  className,
}: WorkspaceSearchInputProps) {
  return (
    <div className={cn("relative flex-1 flex items-center min-w-0", className)}>
      <Search className="w-3 h-3 text-[var(--cf-faint)] absolute left-2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-6 pr-5 h-7 text-xs bg-white/70 hover:bg-white rounded-full outline-none text-[var(--cf-ink)] placeholder-[var(--cf-faint)] focus:ring-2 focus:ring-[var(--cf-accent)]/20 border border-[var(--cf-line)] transition-all"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("")
            onClear?.()
          }}
          className="absolute right-1.5 text-[var(--cf-faint)] hover:text-[var(--cf-ink)] cursor-pointer"
          title="清空"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  )
}

export function WorkspaceNewButton({
  onClick,
  label = "新增",
  title,
  className,
}: {
  onClick: () => void
  label?: string
  title?: string
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        "h-7 pl-2.5 pr-3 bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_58%,#2F49C4_100%)] hover:brightness-[1.06] active:scale-[0.98] text-white rounded-full text-xs font-semibold flex items-center gap-1 flex-shrink-0 transition-all cursor-pointer shadow-[0_1px_0_rgba(255,255,255,.28)_inset,0_6px_14px_-8px_rgba(59,91,217,.8)]",
        className
      )}
    >
      <Plus className="w-3 h-3" />
      <span>{label}</span>
    </button>
  )
}
