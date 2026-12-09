/*
 * 弹性标签输入框（源自 MotionLab Studio · tag-input）。
 *
 * 按 Enter 或逗号新增标签（带缩放模糊弹簧入场），空输入按 Backspace 或点 × 移除标签，自动去重。
 */
import { useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface TagInputProps {
  value: readonly string[]
  onChange: (next: string[]) => void
  placeholder?: string
  maxTags?: number
  ariaLabel?: string
  className?: string
}

export default function TagInput({
  value,
  onChange,
  placeholder = '输入标签后按回车…',
  maxTags = 12,
  ariaLabel = '标签输入',
  className,
}: TagInputProps) {
  const [draft, setDraft] = useState('')

  const addTag = (raw: string) => {
    const clean = raw.trim()
    if (!clean) return
    if (value.includes(clean) || value.length >= maxTags) {
      setDraft('')
      return
    }
    onChange([...value, clean])
    setDraft('')
  }

  const removeTag = (tag: string) => {
    onChange(value.filter((t) => t !== tag))
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addTag(draft)
    } else if (e.key === 'Backspace' && !draft && value.length > 0) {
      removeTag(value[value.length - 1])
    }
  }

  return (
    <div className={cn('ti-box', className)}>
      {value.map((tag) => (
        <span key={tag} className="ti-tag">
          <span>{tag}</span>
          <button
            type="button"
            data-no-ripple
            aria-label={`移除标签 ${tag}`}
            onClick={() => removeTag(tag)}
            className="ti-rm"
          >
            <X size={10} strokeWidth={2.5} />
          </button>
        </span>
      ))}
      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={value.length < maxTags ? placeholder : ''}
        aria-label={ariaLabel}
        className="ti-input"
      />
    </div>
  )
}
