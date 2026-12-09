/*
 * 复制图标变形与粒子微闪按钮（源自 MotionLab Studio · copy-morph）。
 *
 * 点击后复制文本到剪贴板，复制图标旋转模糊淡出、勾号弹簧旋入，
 * 同时向四周迸发 6 颗翡翠绿微闪粒子（WAAPI 驱动，动画完自动销毁 DOM）。
 */
import { useEffect, useRef, useState } from 'react'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface CopyMorphButtonProps {
  /** 要复制的实际文本（支持同步或异步按需生成） */
  value: string | (() => string | Promise<string>)
  /** 按钮展示文案，不传则直接显示 value（value 为函数时必传 label） */
  label?: string
  /** 复制成功后的短暂提示文案，默认「已复制到剪贴板」 */
  copiedLabel?: string
  /** 是否用等宽字体展示文案（适合命令 / Token / 链接） */
  mono?: boolean
  disabled?: boolean
  className?: string
}

export default function CopyMorphButton({
  value,
  label,
  copiedLabel = '已复制到剪贴板',
  mono = true,
  disabled = false,
  className,
}: CopyMorphButtonProps) {
  const [ok, setOk] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const spawnSparks = () => {
    const btn = btnRef.current
    if (!btn) return
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) return

    for (let i = 0; i < 6; i++) {
      const sp = document.createElement('span')
      sp.className = 'cm-spark'
      btn.appendChild(sp)
      const ang = ((Math.PI * 2) / 6) * i + Math.random() * 0.3
      const dist = 24 + Math.random() * 14
      const anim = sp.animate(
        [
          { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
          {
            transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0)`,
            opacity: 0,
          },
        ],
        { duration: 480, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      )
      anim.onfinish = () => sp.remove()
    }
  }

  const handleClick = async () => {
    if (disabled) return
    const text = typeof value === 'function' ? await value() : value
    if (!text) return
    const copied = await copyText(text)
    if (!copied) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    setOk(true)
    spawnSparks()
    timerRef.current = window.setTimeout(() => {
      setOk(false)
      timerRef.current = null
    }, 1400)
  }

  return (
    <button
      ref={btnRef}
      type="button"
      data-no-ripple
      data-ok={ok ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => void handleClick()}
      className={cn('cm-btn', className)}
    >
      <span className="cm-ic" aria-hidden="true">
        <svg className="cm-ic-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <svg
          className="cm-ic-ok"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
      </span>
      <span className={cn(mono && 'font-mono text-[11.5px]')}>
        {ok ? copiedLabel : (label ?? (typeof value === 'string' ? value : '复制'))}
      </span>
    </button>
  )
}
