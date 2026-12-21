/*
 * 延迟胶囊：注册表里的 .px-lat + 滚翻数字，代理页策略组卡 / 节点卡共用这一颗。
 *
 * 为什么抽成组件：策略组摘要卡和节点卡各自内联了一遍「解析延迟 → 选色 → 滚翻」
 * 逻辑，两边对「测试中 / 超时 / 未测」的文案和颜色稍有出入。收在一处后，
 * 展示页展示的就是页面里真实的那一颗。
 *
 * 样式在 ./tactile.css，已从 .proxy-v2 作用域解出，所以展示页不带 .proxy-v2 外壳也能用。
 */
import { cn } from '@/lib/utils'
import { NumericRoll } from './RollingValue'
import './tactile.css'

/*
 * 形状对齐代理 store 的 NodeLatency（testing / ok / fail），额外容忍 null / 其它失败态，
 * 这样页面不需要每次往组件里再包一层映射。
 */
export type LatencyState =
  | { state: 'ok'; ms?: number | null; kind?: 'real' | 'tcp'; error?: string }
  | { state: 'testing' }
  | { state: 'fail'; kind?: 'real' | 'tcp'; error?: string }
  | { state: 'timeout'; kind?: 'real' | 'tcp'; error?: string }
  | { state: 'error'; kind?: 'real' | 'tcp'; error?: string }
  | undefined

export interface LatencyChipProps {
  latency?: LatencyState
  /** 数值旁边的小弹跳：刚测完时传 true 让胶囊弹一下 */
  pop?: boolean
  className?: string
}

/* 三档阈值沿用代理页：200ms 内算快、500ms 内算中、再往上算慢 */
export function latencyTone(ms: number): 'fast' | 'mid' | 'slow' {
  if (ms < 200) return 'fast'
  if (ms < 500) return 'mid'
  return 'slow'
}

export function latencyText(latency?: LatencyState): string {
  if (!latency) return '未测'
  if (latency.state === 'testing') return '…'
  if (latency.state === 'ok') {
    if (latency.ms == null) return '失败'
    return latency.kind === 'tcp' ? `TCP ${latency.ms}ms` : `${latency.ms}ms`
  }
  return latency.kind === 'tcp' ? 'TCP 失败' : '失败'
}

export function latencyClass(latency?: LatencyState): 'fast' | 'mid' | 'slow' | 'idle' {
  if (!latency || latency.state !== 'ok' || latency.ms == null) return 'idle'
  return latencyTone(latency.ms)
}

/* 节点卡上的流光 / 数字色，需要和胶囊底色成套，所以单独给一个取值函数 */
export function latencyColorOf(latency?: LatencyState): string {
  const tone = latencyClass(latency)
  if (tone === 'fast') return 'var(--cf-jade)'
  if (tone === 'mid') return 'var(--cf-ochre)'
  if (tone === 'slow') return 'var(--cf-danger)'
  return 'var(--cf-muted)'
}

export default function LatencyChip({ latency, pop = false, className }: LatencyChipProps) {
  const ms = latency?.state === 'ok' ? latency.ms ?? -1 : -1
  const tip =
    latency?.state === 'ok'
      ? latency.kind === 'tcp'
        ? '仅 TCP 握手延迟（代理未运行，不代表实际可用）'
        : '真实代理握手延迟'
      : latency && latency.state !== 'testing' && latency.error
        ? `测速失败：${latency.error}`
        : undefined
  return (
    <span className={cn('px-lat', latencyClass(latency), pop && 'pop', className)} title={tip}>
      <NumericRoll
        value={ms}
        format={() => latencyText(latency)}
        align="center"
        className="px-lat-pill-odo"
      />
    </span>
  )
}
