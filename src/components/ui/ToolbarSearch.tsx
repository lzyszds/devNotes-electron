/*
 * 工具 / 工作区顶部的搜索条（原代理页 ToolbarSearch）。
 *
 * 全应用同一种「带边框外壳 + 无边框 input + 前缀图标 + 右侧额外控件」的搜索条。
 * 以前 Policies / Activity / Rules 各写一份，三处外观和 key 行为都不一致。
 *
 * data-proxy-search 是 ⌘K 聚焦的锚点，代理页的快捷键逻辑依赖它，改名要同步改那边。
 */
import type { ComponentType, ReactNode, Ref } from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ToolbarSearchProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** 读屏名称；输入框没有可见 label */
  ariaLabel: string
  /** 右侧额外控件（开关、计数等） */
  extra?: ReactNode
  /** 左侧前缀图标，默认 Search */
  prefixIcon?: ComponentType<{ size?: number | string; className?: string }>
  className?: string
  inputRef?: Ref<HTMLInputElement>
}

export default function ToolbarSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  extra,
  prefixIcon: Prefix = Search,
  className,
  inputRef,
}: ToolbarSearchProps) {
  return (
    <div className={cn('flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-glass px-3', className)}>
      <Prefix size={15} className="shrink-0 text-faint" aria-hidden />
      <input
        ref={inputRef}
        data-proxy-search
        value={value}
        onChange={(event) => {
          // 只在值真正变化时回写：程序化聚焦 / 全选不该冲掉正在输入的内容
          if (event.target.value !== value) onChange(event.target.value)
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full min-w-0 bg-transparent text-[13px] text-ink placeholder:text-faint focus:outline-none"
      />
      {extra}
    </div>
  )
}
