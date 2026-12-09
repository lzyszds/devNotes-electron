/*
 * 零偏移模糊交叉淡入骨架屏（源自 MotionLab Studio · pro-22-skeleton-fade）。
 *
 * 骨架层与真实内容层绝对定位叠放在同一固定高度容器内，
 * 切换时同步做 opacity + scale + blur 交叉过渡，容器高度零跳变。
 */
import type { KeyboardEvent, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface SkeletonCrossfadeProps {
  loaded: boolean
  /** 自定义骨架占位层；省略时渲染默认头像+两行文本骨架 */
  skeleton?: ReactNode
  children: ReactNode
  /** 传入后整个卡片可点击/回车切换状态，适合演示或手动刷新 */
  onToggle?: () => void
  className?: string
  height?: number | string
}

export default function SkeletonCrossfade({
  loaded,
  skeleton,
  children,
  onToggle,
  className,
  height = 74,
}: SkeletonCrossfadeProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onToggle) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onToggle()
    }
  }

  return (
    <div
      data-loaded={loaded ? 'true' : 'false'}
      data-interactive={onToggle ? 'true' : undefined}
      role={onToggle ? 'button' : undefined}
      tabIndex={onToggle ? 0 : undefined}
      aria-busy={!loaded}
      onClick={onToggle}
      onKeyDown={handleKeyDown}
      style={{ height }}
      className={cn('sk-fade-card', className)}
    >
      <div className="sk-fade-layer sk-fade-sk" aria-hidden={loaded}>
        {skeleton ?? (
          <>
            <div className="sk-fade-avatar sk-shimmer" />
            <div className="sk-fade-lines">
              <div className="sk-fade-line sk-shimmer" style={{ width: '62%' }} />
              <div className="sk-fade-line sk-fade-line-sm sk-shimmer" style={{ width: '84%' }} />
            </div>
          </>
        )}
      </div>
      <div className="sk-fade-layer sk-fade-real" aria-hidden={!loaded}>
        {children}
      </div>
    </div>
  )
}
