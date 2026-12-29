/*
 * TiangongCard —— 云宫玻璃卡片（带可选 10px L 形细金角饰与通灵态发光描边）。
 *
 * 视觉参数严格取自 src/tiangong-tokens.css（对齐 docs/tiangong-reference.html）：
 * - 默认启用 20px 毛玻璃与顶部 1px 内高光；大面积长列表场景可传 glass={false} 保持流畅；
 * - 同心圆角三档：shell (24px) / card (18px) / inner (11px)；
 * - linked={true} 时切换为翡翠通灵描边与柔光投影，角饰同步转为翡翠色。
 */
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type TiangongCardRadius = 'shell' | 'card' | 'inner'

export interface TiangongCardProps extends HTMLAttributes<HTMLDivElement> {
  /** 是否渲染四角 10px L 形细金角饰（默认 true） */
  corners?: boolean
  /** 通灵 / 活跃连接态：切换为翡翠发光描边（默认 false） */
  linked?: boolean
  /** 是否启用毛玻璃滤镜（默认 true，长列表大面积卡片可关闭以控合成开销） */
  glass?: boolean
  /** 是否开启悬停轻抬弹簧反馈（默认 false） */
  interactive?: boolean
  /** 同心圆角档位：shell=24px、card=18px（默认）、inner=11px */
  radius?: TiangongCardRadius
  children?: ReactNode
}

const RADIUS_VAR: Record<TiangongCardRadius, string> = {
  shell: 'var(--tg-radius-shell)',
  card: 'var(--tg-radius-card)',
  inner: 'var(--tg-radius-inner)',
}

export default function TiangongCard({
  corners = true,
  linked = false,
  glass = true,
  interactive = false,
  radius = 'card',
  className,
  style,
  children,
  ...rest
}: TiangongCardProps) {
  return (
    <div
      data-linked={linked ? 'true' : undefined}
      data-interactive={interactive ? 'true' : undefined}
      className={cn('tg-card us-card', glass && 'tg-glass', linked && 'is-linked', className)}
      style={{ borderRadius: RADIUS_VAR[radius], ...style }}
      {...rest}
    >
      {corners && (
        <>
          <span aria-hidden className="us-corner us-c-tl" />
          <span aria-hidden className="us-corner us-c-tr" />
          <span aria-hidden className="us-corner us-c-bl" />
          <span aria-hidden className="us-corner us-c-br" />
        </>
      )}
      {children}
    </div>
  )
}
