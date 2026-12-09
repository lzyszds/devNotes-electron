/*
 * 零偏移行内点击编辑（源自 MotionLab Studio · inline-edit）。
 *
 * 静止态与普通标题完全一致（零位置跳动），悬停显现淡边框，点击后原地聚焦全选并
 * 弹簧弹出「↵ 保存」提示；Enter 提交，Escape 还原旧值，空文本自动回退 fallback。
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface InlineEditProps {
  value: string
  onChange: (next: string) => void
  /** 提交时若文本为空，自动回退的兜底文案 */
  fallback?: string
  hint?: string
  ariaLabel?: string
  className?: string
}

export default function InlineEdit({
  value,
  onChange,
  fallback = '未命名文档',
  hint = '↵ 保存',
  ariaLabel = '点击编辑标题',
  className,
}: InlineEditProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) setDraft(value)
  }, [value, editing])

  const enterEdit = () => {
    if (editing) return
    setDraft(value)
    setEditing(true)
    window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }

  const commit = () => {
    if (!editing) return
    const next = draft.trim() || fallback
    setEditing(false)
    setDraft(next)
    if (next !== value) onChange(next)
  }

  const cancel = () => {
    setEditing(false)
    setDraft(value)
    inputRef.current?.blur()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!editing && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      enterEdit()
      return
    }
    if (editing && e.key === 'Enter') {
      e.preventDefault()
      commit()
    } else if (editing && e.key === 'Escape') {
      e.preventDefault()
      cancel()
    }
  }

  return (
    <div
      data-editing={editing ? 'true' : 'false'}
      onClick={enterEdit}
      className={cn('ie-wrap', className)}
    >
      <input
        ref={inputRef}
        type="text"
        readOnly={!editing}
        aria-label={ariaLabel}
        value={editing ? draft : value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className="ie-input"
      />
      <span className="ie-hint" aria-hidden={!editing}>
        {hint}
      </span>
    </div>
  )
}
