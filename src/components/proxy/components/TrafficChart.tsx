/*
 * 实时上下行速率折线图（纯 SVG，不引图表库）。
 *
 * 两条面积线叠在同一坐标系里：上行是炭黑、下行是翠绿。采样点固定 60 个，
 * 纵轴按当前窗口里的最大值自适应 —— 速率跨度从几 KB 到几十 MB，固定刻度
 * 要么挤成一条直线、要么直接顶出画布。
 */
import { useMemo } from 'react'
import type { TrafficSample } from '../proxyTypes'

const WIDTH = 600
const HEIGHT = 160
const PAD_TOP = 8
const PAD_BOTTOM = 4
/** 上行用炭黑而不是主动作色：图表是背景信息，不该跟页面上的主按钮抢注意力 */
const UP_COLOR = '#1C1C1C'

function pathOf(values: number[], max: number): { line: string; area: string } {
  const step = values.length > 1 ? WIDTH / (values.length - 1) : WIDTH
  const usable = HEIGHT - PAD_TOP - PAD_BOTTOM
  const points = values.map((value, index) => {
    const x = index * step
    const y = PAD_TOP + usable * (1 - (max > 0 ? value / max : 0))
    return [x, y] as const
  })
  const line = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`
  return { line, area }
}

export default function TrafficChart({ samples }: { samples: TrafficSample[] }) {
  const { up, down, max } = useMemo(() => {
    const upValues = samples.map((sample) => sample.up)
    const downValues = samples.map((sample) => sample.down)
    const peak = Math.max(1, ...upValues, ...downValues)
    return { up: pathOf(upValues, peak), down: pathOf(downValues, peak), max: peak }
  }, [samples])

  if (samples.length < 2) {
    return (
      <div className="flex h-[160px] items-center justify-center text-[13px] text-notion-muted">
        等待速率采样…
      </div>
    )
  }

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`实时速率，峰值 ${Math.round(max)} 字节每秒`}
      className="h-[160px] w-full"
    >
      <defs>
        <linearGradient id="proxy-up-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={UP_COLOR} stopOpacity="0.2" />
          <stop offset="100%" stopColor={UP_COLOR} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="proxy-down-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--cf-jade)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--cf-jade)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((ratio) => (
        <line
          key={ratio}
          x1="0"
          x2={WIDTH}
          y1={PAD_TOP + (HEIGHT - PAD_TOP - PAD_BOTTOM) * ratio}
          y2={PAD_TOP + (HEIGHT - PAD_TOP - PAD_BOTTOM) * ratio}
          stroke="var(--cf-line-soft)"
          strokeWidth="1"
        />
      ))}
      <path d={down.area} fill="url(#proxy-down-fill)" />
      <path d={up.area} fill="url(#proxy-up-fill)" />
      <path d={down.line} fill="none" stroke="var(--cf-jade)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d={up.line} fill="none" stroke={UP_COLOR} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}
