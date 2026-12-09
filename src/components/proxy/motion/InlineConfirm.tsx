/*
 * 行内确认变形（设计稿的 Inline Confirm Morph）：52px 的「删除」原地长成 128px 的
 * 「确认 / 取消」。
 *
 * 用它替掉删除规则 / 卸载节点时的 confirmAction() 弹窗：同一行里两步完成，
 * 不用把注意力从列表上拽走，也不会因为 Esc 之外的手滑误删。
 */
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface InlineConfirmProps {
  label?: string
  confirmLabel?: string
  onConfirm: () => void
  /** 确认键的无障碍名称，如「删除规则 anthropic.com」 */
  ariaLabel?: string
}

export default function InlineConfirm({
  label = '删除',
  confirmLabel = '确认',
  onConfirm,
  ariaLabel,
}: InlineConfirmProps) {
  const [open, setOpen] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)

  // 展开后点别处 / 按 Esc 收回；收回不触发删除
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!shellRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={shellRef} className={cn('px-ic', open && 'is-open')}>
      <button type="button" className="px-ic-init" onClick={() => setOpen(true)} aria-label={ariaLabel}>
        {label}
      </button>
      <div className="px-ic-acts">
        <button
          type="button"
          className="h-5 flex-1 cursor-pointer rounded-full border-0 bg-danger text-[10px] font-bold text-white"
          onClick={() => {
            setOpen(false)
            onConfirm()
          }}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className="grid h-5 w-5 cursor-pointer place-items-center rounded-full border-0 bg-black/10 text-ink"
          aria-label="取消"
          onClick={() => setOpen(false)}
        >
          <X size={9} strokeWidth={3} aria-hidden />
        </button>
      </div>
    </div>
  )
}
