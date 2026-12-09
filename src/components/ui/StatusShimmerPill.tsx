/*
 * 状态胶囊（原代理页的 Thought Pill）：锥形流光描边 + 圆点 + 滚翻状态文案。
 *
 * 从 src/components/proxy/motion/ 抽到公共件：它是「开关 / 状态」这类高频控件的
 * 唯一形态，代理页左上角开关代理用的就是它，展示页也要摆同一颗，不能在两处长出
 * 两个版本。样式在 ./shimmer.css，已从 .proxy-v2 作用域里解出来。
 *
 * 宽度按内容定宽（设计稿写死 78px，中文两字状态会拖出空白）；换文案时宽度跟新
 * 文案走同一根弹簧，胶囊自己呼吸一下，而不是突然跳宽。
 *
 * 文案是原地交叉滚翻，不是里程表：旧字往上走、新字从下面进来，不按宽度分列。
 *
 * 流光只在有动作时亮（运行中 / 启动中 / 处理中），停止和出错退回静态细边：
 * 一条一直在转的光会让人以为后台还在干活。
 *
 * 外层是 span；传了 onClick 才变成可点的 div[role=button] —— 它常被放进另一个按钮
 * 里（「节点信息」按钮），原生 button 套 button 是非法嵌套，点击和键盘都会乱。
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './shimmer.css'

export interface StatusShimmerPillProps {
  text: string
  /** 描边流光与圆点颜色（语义色，如 var(--cf-jade)） */
  color: string
  /** 是否跑流光 */
  busy?: boolean
  disabled?: boolean
  title?: string
  onClick?: () => void
}

interface Layer {
  key: number
  text: string
  phase: 'in' | 'out'
}

let layerSeq = 0

const SWAP_MS = 300

function useFontSettled() {
  const [settled, setSettled] = useState(0)
  useEffect(() => {
    const bump = () => setSettled((n) => n + 1)
    // 字体在挂载后加载完的那一次
    document.fonts.ready.then(bump).catch(() => {})
    // 之后切换字体 / 主题字号时的重新加载与增删
    document.fonts.addEventListener('loadingdone', bump)
    return () => document.fonts.removeEventListener('loadingdone', bump)
  }, [])
  return settled
}

export default function StatusShimmerPill({
  text,
  color,
  busy = false,
  disabled = false,
  title,
  onClick,
}: StatusShimmerPillProps) {
  const [layers, setLayers] = useState<Layer[]>(() => [{ key: ++layerSeq, text, phase: 'in' }])
  const [revealed, setRevealed] = useState(false)
  // 字体可能晚于首帧加载，加载完重测一次，否则首帧按回退字体量出的宽度会一直留着
  const fontSettled = useFontSettled()
  const timers = useRef<number[]>([])
  const vpRef = useRef<HTMLSpanElement | null>(null)
  const probeRef = useRef<HTMLSpanElement | null>(null)

  // 首帧不上过渡：胶囊刚挂载时不该从 0 宽长出来
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => setRevealed(true))
    timers.current.push(raf)
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), [])

  // 文案变了：还在退场的旧层直接扔掉，避免快速切换时叠出三四层字
  useEffect(() => {
    if (layers.some((layer) => layer.text === text && layer.phase === 'in')) return
    setLayers((old) => [
      ...old.filter((layer) => layer.phase === 'in').map((layer) => ({ ...layer, phase: 'out' as const })),
      { key: ++layerSeq, text, phase: 'in' },
    ])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  // 一次进场只排一次清理，层数不对时清不掉
  useEffect(() => {
    if (!layers.some((layer) => layer.phase === 'out')) return
    const id = window.setTimeout(() => {
      setLayers((old) => old.filter((layer) => layer.phase !== 'out'))
    }, SWAP_MS)
    timers.current.push(id)
    return () => window.clearTimeout(id)
  }, [layers])

  const interactive = typeof onClick === 'function'
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      onClick?.()
    }
  }

  // 文字宽度实测：中文字宽和 1ch（数字宽）差很多，按字数估会裁字或留白。
  // 换文案只量新层，量板离屏、和视口同样式；测量放在 rAF 之后，避免和本轮布局互相触发。
  useLayoutEffect(() => {
    const vp = vpRef.current
    const probe = probeRef.current
    if (!vp || !probe) return
    const measure = () => {
      // 量所有层取最宽：退场层还在视口里，胶囊不能先缩窄再让旧字被裁
      probe.textContent = ''
      const widths = layers.map((layer) => {
        probe.textContent = layer.text
        return Math.ceil(probe.getBoundingClientRect().width)
      })
      probe.textContent = ''
      const width = Math.max(0, ...widths)
      if (width > 0) vp.style.minWidth = `${width}px`
    }
    const raf = requestAnimationFrame(measure)
    return () => cancelAnimationFrame(raf)
  }, [layers, fontSettled])

  return (
    <span
      role={interactive ? 'button' : undefined}
      tabIndex={interactive && !disabled ? 0 : undefined}
      aria-disabled={interactive ? disabled : undefined}
      aria-label={interactive ? `${text}${title ? `，${title}` : ''}` : undefined}
      className={cn(
        'px-shimmer',
        busy && 'is-live',
        !interactive && 'is-static',
        disabled && 'is-disabled'
      )}
      style={{ '--px-shim-c': color } as CSSProperties}
      title={title}
      onClick={
        interactive && !disabled
          ? (event) => {
              // 外层「节点信息」按钮会切到策略组视图，这里只负责启停，别让点击冒泡过去
              event.preventDefault()
              event.stopPropagation()
              onClick?.()
            }
          : undefined
      }
      onKeyDown={interactive ? onKeyDown : undefined}
    >
      <span className="px-shimmer-in">
        <span
          className="px-shimmer-dot"
          style={{ background: color, boxShadow: busy ? `0 0 8px ${color}88` : 'none' }}
        />
        <span ref={vpRef} className={cn('px-shimmer-vp', revealed && 'is-revealed')} aria-hidden>
          {layers.map((layer) => (
            <span key={layer.key} className="px-shimmer-tx" data-phase={layer.phase}>
              {layer.text}
            </span>
          ))}
          <span ref={probeRef} className="px-shimmer-probe" />
        </span>
      </span>
    </span>
  )
}
