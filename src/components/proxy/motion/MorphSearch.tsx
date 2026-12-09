/*
 * 变形搜索胶囊（设计稿的 Morphing Search Pill）：32px 圆点，点开弹成输入框。
 *
 * 收起时宽度走弹簧，输入框延迟 60ms 淡入，避免文字在窄胶囊里被裁一半。
 * 空值失焦自动收回；有内容时保持展开。
 *
 * `alwaysOpen` 关掉这套变形，直接渲染常驻输入框：列表页的搜索框平时就得看得见，
 * 藏成圆点反而要多点一下。常驻时 root 仍带 data-proxy-search，⌘K 聚焦逻辑不变。
 */
import { useEffect, useRef, useState, type Ref } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface MorphSearchProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  inputRef?: Ref<HTMLInputElement>
  className?: string
  /** 一直展开：不折叠成圆点，失焦也不会收回 */
  alwaysOpen?: boolean
}

export default function MorphSearch({
  value,
  onChange,
  placeholder = '搜索…',
  ariaLabel,
  open: openProp,
  onOpenChange,
  inputRef,
  className,
  alwaysOpen = false,
}: MorphSearchProps) {
  const [openState, setOpenState] = useState(false)
  const innerRef = useRef<HTMLInputElement | null>(null)
  const open = alwaysOpen || (openProp ?? openState)

  // 受控展开时（⌘K 从外面拉起来）等宽度弹开再聚焦，否则光标会挤在还没展开的胶囊里。
  // 常驻模式一挂载就是开着的，抢焦点会让页面一跳上来光标就在搜索框里，所以不自动聚焦。
  useEffect(() => {
    if (!open || alwaysOpen) return
    const timer = window.setTimeout(() => innerRef.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [open, alwaysOpen])

  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next)
    onOpenChange?.(next)
  }

  return (
    <div
      className={cn('px-search', open && 'is-open', alwaysOpen && 'is-pinned', className)}
      title={alwaysOpen ? undefined : ariaLabel}
      onClick={() => {
        // 常驻模式的空壳是宽的，点圆点以外的空白也把焦点交给输入框
        if (!open) setOpen(true)
        else innerRef.current?.focus()
      }}
      role="presentation"
      data-always-open={alwaysOpen || undefined}
    >
      <Search size={14} className="shrink-0 text-ink-muted" aria-hidden />
      <input
        ref={(node) => {
          innerRef.current = node
          if (typeof inputRef === 'function') inputRef(node)
          else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node
        }}
        data-proxy-search
        type="text"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          // 外部正在强制展开时（⌘K）不要自己收回去；常驻模式永不收起
          if (!value && openProp === undefined && !alwaysOpen) setOpen(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value) {
            event.stopPropagation()
            onChange('')
          }
        }}
      />
      <button
        type="button"
        className={cn('px-search-clr', value.length > 0 && 'is-on')}
        aria-label="清空搜索"
        onClick={(event) => {
          event.stopPropagation()
          onChange('')
          innerRef.current?.focus()
        }}
      >
        <X size={9} strokeWidth={3} aria-hidden />
      </button>
    </div>
  )
}
