/*
 * 统一装饰浮卡（OrnamentCard）：
 * 同一套 React 结构在 4 套主题下自动切换专属装饰工艺：
 * - tiangong-jade / tiangong-night：圆弧 L 角饰 + 激活态顶置微光菱印
 * - glass：虹彩顶边高光 + 直角光学取景准星 + 微圆点
 * - macaron：法式瓷白双层边 + 顶置粉彩糖霜胶囊印 + 温润实线圆弧角饰
 */
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface OrnamentCardProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode
  /** 激活态/连接态边框与角饰提亮 */
  linked?: boolean
  /** 马卡龙主题下的顶置糖霜胶囊配色 */
  cap?: 'butter' | 'mint' | 'blue' | 'blush'
  /** 是否渲染四角装饰（高密度滚动列表容器可关闭避免干扰） */
  corners?: boolean
  /** 紧凑卡片尺寸（小圆角 + 小角饰，适合状态小卡或速览条） */
  compact?: boolean
}

export function OrnamentCard({
  children,
  linked = false,
  cap,
  corners = true,
  compact = false,
  className,
  ...rest
}: OrnamentCardProps) {
  return (
    <section
      className={cn('us-card', linked && 'is-linked', compact && 'us-card-compact', className)}
      data-us-cap={cap}
      {...rest}
    >
      {corners && (
        <>
          <span className="us-corner us-c-tl" aria-hidden="true" />
          <span className="us-corner us-c-tr" aria-hidden="true" />
          <span className="us-corner us-c-bl" aria-hidden="true" />
          <span className="us-corner us-c-br" aria-hidden="true" />
        </>
      )}
      {children}
    </section>
  )
}
