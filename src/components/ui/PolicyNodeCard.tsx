/*
 * 策略组里的节点卡（可选中、带地区徽章 / 协议 / 延迟检索的一张小卡）。
 *
 * 和 PolicyGroupCard 的区别：那个是「选一组」，这个是「组里选一个节点」。
 * 两者共用同一套 tactile 外观（./tactile.css 的 .px-node / .px-pg）、同一种延迟胶囊。
 *
 * 测速按钮的点击必须 stopPropagation：不拦的话点测速会顺带把节点选中并跳走。
 */
import type { ReactNode } from 'react'
import { AlertCircle, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'
import { iconButtonClass } from './ToolKit'
import { RegionBadge } from './TagLabel'
import LatencyChip, { type LatencyState } from './LatencyChip'
import './tactile.css'

export interface PolicyNodeCardProps {
  name: string
  protocol: string
  server: string
  port: number | string
  latency?: LatencyState
  /** 地区码，提供时画地区小徽章 */
  regionCode?: string
  selected?: boolean
  /** 正在测速：延迟胶囊低头，测速按钮转圈 */
  testing?: boolean
  /** true 时延迟胶囊弹一下（刚测完） */
  latencyPop?: boolean
  /** 右上角额外的控制（复制、菜单等），渲染在测速按钮前 */
  extra?: ReactNode
  onClick?: () => void
  onTest?: () => void
  className?: string
}

export default function PolicyNodeCard({
  name,
  protocol,
  server,
  port,
  latency,
  regionCode,
  selected = false,
  testing = false,
  latencyPop = false,
  extra,
  onClick,
  onTest,
  className,
}: PolicyNodeCardProps) {
  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onClick()
              }
            }
          : undefined
      }
      className={cn('px-node select-none group relative z-[1]', selected && 'is-sel', className)}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {regionCode && <RegionBadge code={regionCode} />}
          <span className="truncate text-[12.5px] font-bold text-ink" title={name}>
            {name}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {(latency?.state === 'fail' || latency?.state === 'timeout' || latency?.state === 'error') && latency.error && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`查看 ${name} 测速错误详情`}
                  title="查看错误详情"
                  onClick={(event) => event.stopPropagation()}
                  className={iconButtonClass('neutral', 'text-danger hover:text-danger')}
                >
                  <AlertCircle size={12} />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="w-64 p-3 text-[12px]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="mb-1 flex items-center justify-between gap-2 font-semibold text-danger">
                  <span>测速失败详情</span>
                  {latency.kind && (
                    <span className="rounded bg-wash px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                      {latency.kind === 'tcp' ? 'TCP 握手' : '真实代理'}
                    </span>
                  )}
                </div>
                <p className="break-words font-mono text-[11px] leading-relaxed text-ink-muted">
                  {latency.error}
                </p>
              </PopoverContent>
            </Popover>
          )}
          <LatencyChip
            latency={latency}
            pop={latencyPop}
            className={cn('shrink-0', testing && 'opacity-70')}
          />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10.5px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="rounded bg-wash px-1.5 py-0.5 font-mono font-semibold text-ink-muted">
            {protocol.toUpperCase()}
          </span>
          <span className="truncate font-mono text-faint">
            {server}:{port}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {extra}
          {selected ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-cobalt-wash px-2 py-0.5 text-[10.5px] font-semibold text-cobalt">
              <span className="h-1.5 w-1.5 rounded-full bg-cobalt" />
              生效中
            </span>
          ) : (
            <span className="text-[10.5px] font-medium text-faint opacity-0 transition-opacity group-hover:opacity-100">
              切换
            </span>
          )}
          {onTest && (
            <button
              type="button"
              aria-label={`测试 ${name} 延迟`}
              title="测试节点延迟"
              onClick={(event) => {
                event.stopPropagation()
                onTest()
              }}
              className={iconButtonClass('neutral', testing ? 'pointer-events-none' : '')}
            >
              <Zap size={12} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
