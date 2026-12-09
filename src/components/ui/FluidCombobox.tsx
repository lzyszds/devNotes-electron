/*
 * 模糊过滤下拉选择器（源自 MotionLab Studio · pro2-40-combobox）。
 *
 * 输入框聚焦即展开带高斯模糊 + 弹簧缩放的选项浮层，输入时实时过滤，
 * 支持方向键上下选择、回车确认与 ESC 收起。
 */
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface FluidComboboxOption {
  value: string
  label: string
}

export interface FluidComboboxProps {
  options: Array<string | FluidComboboxOption>
  value: string
  onChange: (value: string) => void
  placeholder?: string
  emptyText?: string
  className?: string
  ariaLabel?: string
}

export default function FluidCombobox({
  options,
  value,
  onChange,
  placeholder = '搜索或选择…',
  emptyText = '无匹配项',
  className,
  ariaLabel,
}: FluidComboboxProps) {
  const normalized = useMemo<FluidComboboxOption[]>(
    () => options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)),
    [options],
  )

  const selectedLabel = useMemo(
    () => normalized.find((o) => o.value === value)?.label ?? value,
    [normalized, value],
  )

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const blurTimerRef = useRef<number | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return normalized
    return normalized.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    )
  }, [normalized, query])

  const selectOption = (opt: FluidComboboxOption) => {
    onChange(opt.value)
    setQuery('')
    setOpen(false)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true)
      return
    }
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault()
      selectOption(filtered[activeIdx])
    } else if (e.key === 'Escape') {
      setOpen(false)
      setQuery('')
    }
  }

  return (
    <div data-open={open ? 'true' : 'false'} className={cn('fc-box-wrap', className)}>
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        value={open ? query : selectedLabel}
        placeholder={open ? selectedLabel || placeholder : placeholder}
        onFocus={() => {
          if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current)
          setQuery('')
          setActiveIdx(0)
          setOpen(true)
        }}
        onBlur={() => {
          blurTimerRef.current = window.setTimeout(() => {
            setOpen(false)
            setQuery('')
          }, 140)
        }}
        onChange={(e) => {
          setQuery(e.target.value)
          setActiveIdx(0)
          if (!open) setOpen(true)
        }}
        onKeyDown={handleKeyDown}
        className="fc-box-input"
      />
      <div role="listbox" className="fc-box-menu">
        {filtered.length === 0 ? (
          <div className="fc-box-empty">{emptyText}</div>
        ) : (
          filtered.map((opt, idx) => {
            const isSelected = opt.value === value
            const isActive = idx === activeIdx
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-active={isActive ? 'true' : undefined}
                onMouseDown={(e) => {
                  // 抢在 input blur 之前落选，避免浮层提前关闭吃掉点击
                  e.preventDefault()
                  selectOption(opt)
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                className="fc-box-opt"
              >
                <span className="truncate">{opt.label}</span>
                <Check
                  className={cn(
                    'w-3.5 h-3.5 shrink-0 fc-box-ck',
                    isSelected ? 'opacity-100 scale-100' : 'opacity-0 scale-75',
                  )}
                />
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
