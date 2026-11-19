import type { ReactNode } from "react"
import { Plus, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"

/*
 * 全站统一二级/三级侧栏骨架（WorkspaceSidebar）：
 *
 * 尺寸与色彩标尺（见 docs/UI_UNIFICATION_PLAN.md）：
 * - 二级分类树（可选展开）：宽 208px，底色 #F3F3F1，右边框 #E6E6E3，顶栏 h-11 (44px) px-2.5
 * - 三级记录列表：自适应填满 ResizablePanel（flex-1 min-w-0），底色 #F9F9F8，
 *   顶栏 h-11 (44px) px-2.5，列表区 p-1.5，可选底栏 h-9 (36px) px-3 border-t #E6E6E3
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
        "bg-[#F3F3F1] border-r border-[#E6E6E3] flex flex-col h-full flex-shrink-0 overflow-hidden",
        open ? "opacity-100" : "w-0 opacity-0 border-r-0",
        className
      )}
    >
      <div className="h-11 px-2.5 border-b border-[#E6E6E3] flex items-center justify-between flex-shrink-0">
        <span className="font-bold text-xs text-[#191918] tracking-tight truncate">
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
        "flex-1 min-w-0 bg-[#F9F9F8] flex flex-col h-full overflow-hidden",
        className
      )}
    >
      <div className="h-11 px-2.5 border-b border-[#E6E6E3] flex items-center gap-1.5 flex-shrink-0">
        {header}
      </div>
      <div
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={cn("flex-1 overflow-y-auto p-1.5 space-y-1", bodyClassName)}
      >
        {children}
      </div>
      {footer && (
        <div className="min-h-9 px-3 py-1.5 border-t border-[#E6E6E3] bg-[#F9F9F8] flex items-center justify-between flex-shrink-0 text-[11px] text-[#787774]">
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
      <Search className="w-3 h-3 text-[#9A9996] absolute left-2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-6 pr-5 h-7 text-xs bg-black/[0.035] hover:bg-black/[0.05] focus:bg-white rounded-md outline-none text-[#191918] placeholder-[#9A9996] focus:ring-1 focus:ring-black/[0.12] transition-all border-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("")
            onClear?.()
          }}
          className="absolute right-1.5 text-[#9A9996] hover:text-[#191918] cursor-pointer"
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
        "h-7 px-2.5 bg-[#1C1C1C] hover:bg-neutral-800 text-white rounded-md text-xs font-medium flex items-center gap-1 flex-shrink-0 transition-colors cursor-pointer shadow-2xs",
        className
      )}
    >
      <Plus className="w-3 h-3" />
      <span>{label}</span>
    </button>
  )
}
