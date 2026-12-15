/*
 * 行内二次确认药丸（InlineConfirm）。
 *
 * 为什么用纯 CSS 三态叠层 + 单次几何量测而不是条件挂载或 framer-motion layout：
 * - 条件挂载会造成瞬间硬切；framer-motion layout 靠逆向 scaleX 投影会拉扁圆角与文字；
 * - 这里三张面（idle / armed / confirmed）始终住在同一网格槽里，只做 transform + opacity + blur
 *   景深切换，外层胶囊用 --spring 弹簧平滑形变到目标宽度，视觉干脆无拉伸畸变；
 * - 完整支持键盘交互（Enter / Space 触发，展开时自动聚焦确认键，Escape 随时取消）。
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import './inline-confirm.css'

export interface InlineConfirmProps {
  /** 初始触发文案，默认「删除」 */
  label?: string
  /** 确认按钮文案，默认「确认删除」 */
  confirmLabel?: string
  /** 取消按钮文案，默认「取消」 */
  cancelLabel?: string
  /** 二次确认后的短暂反馈文案，默认「已完成」 */
  confirmedLabel?: string
  /** 自定义前置图标；传 null 隐藏图标 */
  icon?: ReactNode
  /** 尺寸档位：xs (24px 列表行内) | sm (28px 工具栏，默认) | md (32px 表单/弹窗) */
  size?: 'xs' | 'sm' | 'md'
  /** 超时自动收起（毫秒），传 0 关闭自动收起 */
  autoResetMs?: number
  disabled?: boolean
  onConfirm: () => void
  className?: string
}

type ConfirmPhase = 'idle' | 'armed' | 'confirmed'

export default function InlineConfirm({
  label = '删除',
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  confirmedLabel = '已完成',
  icon,
  size = 'sm',
  autoResetMs = 4000,
  disabled = false,
  onConfirm,
  className,
}: InlineConfirmProps) {
  const [phase, setPhase] = useState<ConfirmPhase>('idle')
  const [shellWidth, setShellWidth] = useState<number | undefined>(undefined)

  const idleRef = useRef<HTMLDivElement>(null)
  const armedRef = useRef<HTMLDivElement>(null)
  const confirmedRef = useRef<HTMLDivElement>(null)
  const confirmBtnRef = useRef<HTMLButtonElement>(null)
  const triggerBtnRef = useRef<HTMLButtonElement>(null)

  // 只在状态、档位或文案变更时量一次目标面的真实宽度，外层胶囊用 --spring 平滑形变过去。
  // 额外用 ResizeObserver 兜底：工具页在 Keep-Alive 隐藏态挂载时 scrollWidth 为 0，
  // 切回可见态或字体加载完成后会自动重测，避免把 0 + 2 锁死成 width: 2px。
  useLayoutEffect(() => {
    const activeEl =
      phase === 'idle'
        ? idleRef.current
        : phase === 'armed'
          ? armedRef.current
          : confirmedRef.current
    if (!activeEl) return

    const measure = () => {
      const contentWidth = Math.ceil(activeEl.scrollWidth)
      if (contentWidth <= 0) {
        setShellWidth(undefined)
        return
      }
      // +2 补足左右各 1px 边框，避免 box-sizing: border-box 裁掉最后 2px
      setShellWidth(contentWidth + 2)
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(activeEl)
    return () => ro.disconnect()
  }, [phase, size, label, confirmLabel, cancelLabel, confirmedLabel])

  // 展开进入二次确认态时自动把焦点移到确认键，方便键盘连按 Enter 或按 Escape 取消
  useEffect(() => {
    if (phase === 'armed') {
      confirmBtnRef.current?.focus({ preventScroll: true })
    }
  }, [phase])

  // 确认态超时自动收起
  useEffect(() => {
    if (phase !== 'armed' || autoResetMs <= 0) return
    const timer = window.setTimeout(() => setPhase('idle'), autoResetMs)
    return () => window.clearTimeout(timer)
  }, [phase, autoResetMs])

  // 二次确认后的翡翠绿反馈停留片刻再平滑收回
  useEffect(() => {
    if (phase !== 'confirmed') return
    const timer = window.setTimeout(() => setPhase('idle'), 1050)
    return () => window.clearTimeout(timer)
  }, [phase])

  const handleCancel = () => {
    setPhase('idle')
    window.requestAnimationFrame(() => {
      triggerBtnRef.current?.focus({ preventScroll: true })
    })
  }

  const handleConfirm = () => {
    setPhase('confirmed')
    onConfirm()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && phase === 'armed') {
      e.preventDefault()
      handleCancel()
    }
  }

  const triggerIconSize = size === 'xs' ? 11 : size === 'sm' ? 12 : 13
  const actionIconSize = size === 'xs' ? 11 : 12

  return (
    <div
      data-phase={phase}
      data-size={size}
      data-disabled={disabled ? 'true' : undefined}
      onKeyDown={handleKeyDown}
      style={shellWidth ? { width: `${shellWidth}px` } : undefined}
      className={cn('ic-shell', className)}
    >
      <div className="ic-stage">
        {/* 面 1：初始触发态 */}
        <div
          ref={idleRef}
          className="ic-face"
          data-active={phase === 'idle' ? 'true' : 'false'}
          data-exit={phase !== 'idle' ? 'up' : undefined}
          aria-hidden={phase !== 'idle'}
        >
          <button
            ref={triggerBtnRef}
            type="button"
            data-no-ripple
            disabled={disabled}
            tabIndex={phase === 'idle' ? 0 : -1}
            onClick={() => setPhase('armed')}
            className="ic-trigger"
          >
            {icon === undefined ? <Trash2 size={triggerIconSize} /> : icon}
            <span>{label}</span>
          </button>
        </div>

        {/* 面 2：二次确认态 */}
        <div
          ref={armedRef}
          className="ic-face"
          data-active={phase === 'armed' ? 'true' : 'false'}
          data-exit={phase === 'confirmed' ? 'up' : undefined}
          aria-hidden={phase !== 'armed'}
        >
          <div role="group" aria-label="二次确认" className="ic-armed-group">
            <button
              ref={confirmBtnRef}
              type="button"
              data-no-ripple
              tabIndex={phase === 'armed' ? 0 : -1}
              onClick={handleConfirm}
              className="ic-confirm-btn"
            >
              <Check size={actionIconSize} strokeWidth={2.4} />
              <span>{confirmLabel}</span>
            </button>
            <button
              type="button"
              data-no-ripple
              tabIndex={phase === 'armed' ? 0 : -1}
              onClick={handleCancel}
              className="ic-cancel-btn"
            >
              <X size={actionIconSize} />
              <span>{cancelLabel}</span>
            </button>
          </div>
        </div>

        {/* 面 3：确认完成反馈态（SVG 勾号描边弹出） */}
        <div
          ref={confirmedRef}
          className="ic-face"
          data-active={phase === 'confirmed' ? 'true' : 'false'}
          aria-hidden={phase !== 'confirmed'}
        >
          <span role="status" aria-live="polite" className="ic-confirmed-body">
            <svg className="ic-check-svg" viewBox="0 0 16 16" aria-hidden="true">
              <path className="ic-check-path" d="M3.2 8.4L6.6 11.8L12.8 4.6" />
            </svg>
            <span>{confirmedLabel}</span>
          </span>
        </div>
      </div>
    </div>
  )
}
