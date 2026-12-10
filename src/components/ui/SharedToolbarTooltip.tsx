/*
 * 工具栏丝滑跟随共享提示（SharedToolbarTooltip）。
 *
 * 传统工具栏每个按钮各自挂独立 Tooltip，指针在相邻按钮间横扫时会反复淡入淡出闪烁；
 * 这里改为「单气泡共享跟随」：首次悬停按弹簧浮现，指针滑向下一个按钮时，同一个提示气泡
 * 直接沿水平方向弹簧滑移并更新文案与快捷键，离开整条工具栏后再统一收起。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface SharedToolbarItem {
  id: string
  label: string
  shortcut?: string
  icon: ReactNode
  active?: boolean
  disabled?: boolean
  onClick?: () => void
}

export interface SharedToolbarTooltipProps {
  items: SharedToolbarItem[]
  /** 提示气泡弹出方向：默认在工具栏上方 */
  side?: 'top' | 'bottom'
  /** 离开工具栏后的收起缓冲（ms），防止掠过按钮间隙误收起 */
  closeDelay?: number
  className?: string
  ariaLabel?: string
}

export default function SharedToolbarTooltip({
  items,
  side = 'top',
  closeDelay = 90,
  className,
  ariaLabel = '工具栏',
}: SharedToolbarTooltipProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const closeTimerRef = useRef<number | null>(null)

  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [visible, setVisible] = useState(false)
  const [centerX, setCenterX] = useState(0)
  /** 首次打开定位时不滑移，避免气泡从最左侧 (0px) 飞过来 */
  const [glide, setGlide] = useState(false)

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  useEffect(() => clearCloseTimer, [])

  const measureCenter = useCallback((id: string) => {
    const bar = barRef.current
    const btn = btnRefs.current[id]
    if (!bar || !btn) return
    const barRect = bar.getBoundingClientRect()
    const btnRect = btn.getBoundingClientRect()
    setCenterX(btnRect.left - barRect.left + btnRect.width / 2)
  }, [])

  const activateItem = useCallback(
    (id: string) => {
      clearCloseTimer()
      const alreadyVisible = visible
      measureCenter(id)
      setHoveredId(id)
      setGlide(alreadyVisible)
      setVisible(true)
    },
    [measureCenter, visible],
  )

  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      setVisible(false)
      setGlide(false)
    }, closeDelay)
  }, [closeDelay])

  const activeItem = items.find((item) => item.id === hoveredId) ?? null

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={ariaLabel}
      data-side={side}
      onMouseLeave={scheduleClose}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          scheduleClose()
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          clearCloseTimer()
          setVisible(false)
          setGlide(false)
        }
      }}
      className={cn('stt-bar', className)}
    >
      {/* 共享提示气泡：通过 translate3d(centerX) 沿横轴丝滑跟随 */}
      <div
        role="tooltip"
        aria-hidden={!visible}
        data-open={visible ? 'true' : 'false'}
        data-glide={glide ? 'true' : 'false'}
        className="stt-tip-anchor"
        style={{ transform: `translate3d(${centerX}px, 0, 0)` }}
      >
        <div className="stt-tip">
          <span className="stt-tip-label">{activeItem?.label ?? ''}</span>
          {activeItem?.shortcut && <kbd className="stt-tip-kbd">{activeItem.shortcut}</kbd>}
        </div>
      </div>

      {items.map((item) => (
        <button
          key={item.id}
          ref={(el) => {
            btnRefs.current[item.id] = el
          }}
          type="button"
          data-no-ripple
          data-active={item.active ? 'true' : 'false'}
          disabled={item.disabled}
          aria-label={item.shortcut ? `${item.label}（${item.shortcut}）` : item.label}
          aria-pressed={item.active !== undefined ? item.active : undefined}
          onMouseEnter={() => activateItem(item.id)}
          onFocus={() => activateItem(item.id)}
          onClick={item.onClick}
          className="stt-btn"
        >
          {item.icon}
        </button>
      ))}
    </div>
  )
}
