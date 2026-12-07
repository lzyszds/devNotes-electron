/*
 * 代理页各视图顶部的搜索 / 输入条。
 *
 * 原来 Policies / Activity 各写一份「带边框包装 div + 无边框 input + Search 图标」，
 * Rules 又写成「直接带边框的 input」，三处外观和 key 行为都不一致。这里统一成一个
 * 组件：外壳用语义 token（border-line / bg-glass），前缀图标可换，右侧可塞额外控件
 * （如「仅看活跃」开关、计数）。input 带 data-proxy-search，供 ⌘K 聚焦。
 */
import type { ComponentType, ReactNode } from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ToolbarSearchProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  ariaLabel: string
  /** 右侧额外控件（开关、计数等） */
  extra?: ReactNode
  /** 左侧前缀图标，默认 Search */
  prefixIcon?: ComponentType<{ size?: number | string; className?: string }>
  className?: string
  inputRef?: React.Ref<HTMLInputElement>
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
