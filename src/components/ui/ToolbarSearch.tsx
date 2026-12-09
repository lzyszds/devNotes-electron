/*
 * 工具 / 工作区顶部的搜索胶囊（Tactile Search Pill）。
 *
 * 特点：
 * - 全胶囊圆角 + 轻度内陷底影 + 聚焦时靛蓝光环与图标高亮；
 * - 有内容时右侧自动浮现一键清空按钮；
 * - data-proxy-search 是 ⌘K 聚焦的锚点，代理页的快捷键逻辑依赖它。
 */
import type { ComponentType, ReactNode, Ref } from 'react'
import { Search, X } from 'lucide-react'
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
    <div
      className={cn(
        'group flex min-w-0 items-center gap-2 rounded-full border border-line bg-sheet/95 px-3 shadow-[inset_0_1px_2px_rgba(17,21,28,0.045),0_1px_0_rgba(255,255,255,0.92)] transition-all duration-200 ease-[var(--ease)] hover:border-line-strong focus-within:border-cobalt focus-within:bg-sheet focus-within:ring-2 focus-within:ring-cobalt/18',
        extra ? 'h-9 pr-1.5' : 'h-8',
        className,
      )}
    >
      <Prefix
        size={14}
        className="shrink-0 text-faint transition-colors duration-150 group-focus-within:text-cobalt"
        aria-hidden
      />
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
        className="w-full min-w-0 bg-transparent text-xs text-ink placeholder:text-faint focus:outline-none"
      />
      {value && (
        <button
          type="button"
          data-no-ripple
          aria-label="清空搜索"
          onClick={() => onChange('')}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-wash-strong text-ink-muted transition-colors hover:bg-cobalt-wash hover:text-cobalt"
        >
          <X size={10} strokeWidth={2.5} />
        </button>
      )}
      {extra}
    </div>
  )
}
