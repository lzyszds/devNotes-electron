/*
 * 悬浮毛玻璃控制坞（来自 tactile-ui 的 Floating Glass Dock 模式）。
 *
 * 用于把页面级高频主操作（开关、模式切换、未保存的保存/放弃）收进底部居中的
 * 胶囊毛玻璃浮条里，避免把操作按钮塞满顶部工具栏或每个区块各放一套。
 *
 * 毛玻璃只用在这类小面积浮层上，不铺满大面积滚动列表，保证滚动帧率。
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './tactile.css'

export interface FloatingDockProps {
  children: ReactNode
  /** fixed：贴窗口底部居中；sticky：贴滚动容器底部；inline：展示页或局部内联预览 */
  placement?: 'fixed' | 'sticky' | 'inline'
  ariaLabel?: string
  className?: string
}

const PLACEMENT_CLASS: Record<NonNullable<FloatingDockProps['placement']>, string> = {
  fixed: 'fixed bottom-5 left-1/2 z-40 -translate-x-1/2',
  sticky: 'sticky bottom-4 z-30 mx-auto w-fit',
  inline: 'relative inline-flex',
}

export default function FloatingDock({
  children,
  placement = 'sticky',
  ariaLabel = '快捷控制坞',
  className,
}: FloatingDockProps) {
  return (
    <div
      role="toolbar"
      aria-label={ariaLabel}
      className={cn(
        'tactile-dock inline-flex items-center gap-2 rounded-full px-2.5 py-1.5 text-xs text-ink',
        PLACEMENT_CLASS[placement],
        className,
      )}
    >
      {children}
    </div>
  )
}
