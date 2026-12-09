/*
 * 滚翻数字 / 文案（原代理页 Odometer 与状态胶囊文案共用一个机制，现提到公共件）。
 *
 * 旧的层朝离开方向滑出 + 淡出，新的层从 dir 方向滑入。连续触发时把上一轮
 * 还在退场的层直接扔掉，否则同一个视口里会叠出三四层文字互相穿帮。
 *
 * 只在「值真的变了」时才动画：代理页的延迟是按帧推送的，如果每帧都重建层，
 * 数字会一直在轻微抖动，反而更难看清。
 *
 * 样式在 ./roll.css，已从 .proxy-v2 作用域解出。
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import './roll.css'

interface Layer {
  id: number
  text: string
  color?: string
  dir: number
  phase: 'in' | 'out'
}

export interface RollingValueProps {
  text: string
  color?: string
  /** 1：新值自下而上；-1：自上而下。仅在文本真的变化时生效 */
  dir?: number
  /** 滚翻距离（px） */
  distance?: number
  align?: 'left' | 'center' | 'right'
  className?: string
}

let seq = 0

export default function RollingValue({
  text,
  color,
  dir = 1,
  distance = 16,
  align = 'right',
  className,
}: RollingValueProps) {
  const [layers, setLayers] = useState<Layer[]>(() => [{ id: ++seq, text, color, dir, phase: 'in' }])
  const currentRef = useRef({ text, color })
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const prev = currentRef.current
    if (prev.text === text && prev.color === color) return
    currentRef.current = { text, color }
    setLayers((old) => [
      ...old.filter((layer) => layer.phase === 'in').map((layer) => ({ ...layer, dir, phase: 'out' as const })),
      { id: ++seq, text, color, dir, phase: 'in' as const },
    ])
  }, [text, color, dir])

  useEffect(() => {
    if (!layers.some((layer) => layer.phase === 'out')) return
    timerRef.current = window.setTimeout(() => {
      setLayers((old) => old.filter((layer) => layer.phase !== 'out'))
    }, 420)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [layers])

  return (
    <span className={cn('px-odo', className)}>
      {layers.map((layer) => (
        <span
          key={layer.id}
          className={cn('px-roll', align === 'left' && 'is-left', align === 'center' && 'is-center')}
          data-state={layer.phase}
          style={
            {
              color: layer.color,
              '--px-roll-from': `${layer.dir * distance}px`,
              '--px-roll-to': `${-layer.dir * distance}px`,
            } as CSSProperties
          }
        >
          <span className="px-roll-tx">{layer.text}</span>
        </span>
      ))}
    </span>
  )
}

export interface NumericRollProps {
  /** 延迟毫秒数 */
  value: number
  /** 数字 → 文本（默认 `${value}ms`） */
  format?: (value: number) => string
  /** 数字 → 颜色；不传则沿用外层文字色 */
  color?: string | ((value: number) => string)
  align?: 'left' | 'center' | 'right'
  className?: string
}

/** 延迟数字外壳：数值变大从下滚入、变小从上滚入（与设计稿的 dir 规则一致） */
export function NumericRoll({ value, format, color, align = 'right', className }: NumericRollProps) {
  const prevRef = useRef(value)
  const dirRef = useRef(1)
  if (prevRef.current !== value) {
    dirRef.current = value > prevRef.current ? 1 : -1
    prevRef.current = value
  }
  const text = format ? format(value) : `${value}ms`
  const resolved = typeof color === 'function' ? color(value) : color
  return <RollingValue text={text} color={resolved} dir={dirRef.current} distance={16} align={align} className={className} />
}
