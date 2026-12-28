/*
 * 流量统计（极简清透布局）：
 * - 顶部一行：SpringSegmented 时间维度（小时 / 日 / 周 / 月 / 年）+ 明细表格开关；
 * - 4 格单层指标卡（下行累计 / 上行累计 / 合计 / 峰值速率），纯中文标签、零英文装饰；
 * - 宽屏双列并排的分组柱状图（字节）与折线图（峰值速率），联动十字准星，全面适配四套主题。
 */
import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, BarChart3, Gauge, Table2 } from 'lucide-react'
import { Button, SpringSegmented, ToolEmpty, ToolNotice } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useProxyStore } from '../useProxyStore'
import { useTrafficStats } from '../hooks/useTrafficStats'
import { formatBytes, formatRate } from '../components/proxyFormat'
import type { TrafficPoint, TrafficRange } from '../proxyTypes'

const RANGE_OPTIONS = [
  { value: 'hour', label: '小时' },
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
] as const

const VIZ_STYLE = `
.proxy-traffic-viz {
  --viz-up: #3B5BD9;
  --viz-down: #0E8A6E;
  --viz-surface: var(--cf-sheet);
  --viz-grid: color-mix(in srgb, var(--cf-ink) 8%, transparent);
  --viz-cross: color-mix(in srgb, var(--cf-ink) 28%, transparent);
  --viz-band: color-mix(in srgb, var(--cf-ink) 5%, transparent);
}
.dark .proxy-traffic-viz {
  --viz-up: #6E8BFF;
  --viz-down: #35A88E;
  --viz-grid: color-mix(in srgb, var(--cf-ink) 12%, transparent);
  --viz-cross: color-mix(in srgb, var(--cf-ink) 36%, transparent);
  --viz-band: color-mix(in srgb, var(--cf-ink) 7%, transparent);
}
`

const WIDTH = 640
const PLOT_TOP = 12
const PLOT_BOTTOM = 24
const PAD_LEFT = 62
const PAD_RIGHT = 10

function formatTick(value: number): string {
  if (value === 0) return '0'
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(0)} MB`
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`
}

function formatTickLabel(t: number, range: TrafficRange): string {
  const date = new Date(t)
  switch (range) {
    case 'hour':
      return `${pad2(date.getHours())}:00`
    case 'day':
    case 'week':
      return `${date.getMonth() + 1}/${date.getDate()}`
    case 'month':
      return `${date.getMonth() + 1}月`
    case 'year':
      return `${date.getFullYear()}`
  }
}

function formatFullLabel(t: number, range: TrafficRange): string {
  const date = new Date(t)
  const md = `${date.getMonth() + 1}月${date.getDate()}日`
  switch (range) {
    case 'hour':
      return `${md} ${pad2(date.getHours())}:00`
    case 'day':
      return md
    case 'week':
      return `${md} 当周`
    case 'month':
      return `${date.getFullYear()}年${date.getMonth() + 1}月`
    case 'year':
      return `${date.getFullYear()}年`
  }
}

function niceMax(value: number): number {
  if (value <= 0) return 1024
  const base = 10 ** Math.floor(Math.log10(value))
  const scaled = value / base
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10
  return step * base
}

function barPath(x: number, y: number, width: number, height: number): string {
  if (height <= 0 || width <= 0) return ''
  const radius = Math.min(4, width / 2, height)
  const bottom = y + height
  return [
    `M${x.toFixed(2)},${bottom.toFixed(2)}`,
    `V${(y + radius).toFixed(2)}`,
    `Q${x.toFixed(2)},${y.toFixed(2)} ${(x + radius).toFixed(2)},${y.toFixed(2)}`,
    `H${(x + width - radius).toFixed(2)}`,
    `Q${(x + width).toFixed(2)},${y.toFixed(2)} ${(x + width).toFixed(2)},${(y + radius).toFixed(2)}`,
    `V${bottom.toFixed(2)}`,
    'Z',
  ].join(' ')
}

function tickIndices(count: number): number[] {
  if (count <= 5) return Array.from({ length: count }, (_, index) => index)
  const steps = [
    0,
    Math.round((count - 1) / 4),
    Math.round((count - 1) / 2),
    Math.round(((count - 1) * 3) / 4),
    count - 1,
  ]
  return Array.from(new Set(steps))
}

interface ChartProps {
  points: TrafficPoint[]
  range: TrafficRange
  height: number
  active: number | null
  onActive: (index: number | null) => void
  describe: (point: TrafficPoint) => string
}

function YAxis({ max, height, suffix = '' }: { max: number; height: number; suffix?: string }) {
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const ticks = [0, max / 2, max]
  return (
    <>
      {ticks.map((value) => {
        const y = PLOT_TOP + plotHeight * (1 - value / max)
        return (
          <g key={value}>
            <line
              x1={PAD_LEFT}
              x2={WIDTH - PAD_RIGHT}
              y1={y}
              y2={y}
              stroke="var(--viz-grid)"
              strokeWidth="1"
              shapeRendering="crispEdges"
            />
            <text
              x={PAD_LEFT - 8}
              y={y + 3}
              textAnchor="end"
              className="fill-ink-muted font-mono text-[10px] tabular-nums"
            >
              {value === 0 ? '0' : `${formatTick(value)}${suffix}`}
            </text>
          </g>
        )
      })}
    </>
  )
}

function HitBands({ points, range, height, active, onActive, describe }: ChartProps) {
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const bands = useRef<Array<SVGRectElement | null>>([])
  const [focusIndex, setFocusIndex] = useState(points.length - 1)
  const tabStop = Math.min(focusIndex, points.length - 1)

  return (
    <>
      {points.map((point, index) => {
        const x = PAD_LEFT + band * index
        const isActive = active === index
        return (
          <g key={point.t}>
            {isActive && (
              <>
                <rect x={x} y={PLOT_TOP} width={band} height={plotHeight} fill="var(--viz-band)" rx={4} />
                <line
                  x1={x + band / 2}
                  x2={x + band / 2}
                  y1={PLOT_TOP}
                  y2={PLOT_TOP + plotHeight}
                  stroke="var(--viz-cross)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              </>
            )}
            <rect
              ref={(node) => {
                bands.current[index] = node
              }}
              x={x}
              y={PLOT_TOP}
              width={band}
              height={plotHeight}
              fill="transparent"
              tabIndex={index === tabStop ? 0 : -1}
              role="img"
              aria-label={`${formatFullLabel(point.t, range)}：${describe(point)}`}
              onPointerEnter={() => onActive(index)}
              onPointerLeave={() => onActive(null)}
              onFocus={() => {
                setFocusIndex(index)
                onActive(index)
              }}
              onBlur={() => onActive(null)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                event.preventDefault()
                const next = Math.min(points.length - 1, Math.max(0, index + (event.key === 'ArrowRight' ? 1 : -1)))
                bands.current[next]?.focus()
              }}
              className="cursor-crosshair outline-none"
            />
          </g>
        )
      })}
    </>
  )
}

function Readout({
  points,
  range,
  active,
  rows,
}: {
  points: TrafficPoint[]
  range: TrafficRange
  active: number | null
  rows: Array<{ key: 'up' | 'down'; label: string; value: string }>
}) {
  if (active === null || !points[active]) return null
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const center = ((PAD_LEFT + band * (active + 0.5)) / WIDTH) * 100
  const left = Math.min(86, Math.max(14, center))
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-xl border border-line bg-sheet/95 px-2.5 py-1.5 text-[11px] shadow-lift"
      style={{ left: `${left}%` }}
    >
      <p className="mb-1 font-mono text-[10px] text-faint">{formatFullLabel(points[active].t, range)}</p>
      {rows.map((row) => (
        <p key={row.key} className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="h-[2.5px] w-3 shrink-0 rounded-full"
            style={{ backgroundColor: row.key === 'up' ? 'var(--viz-up)' : 'var(--viz-down)' }}
          />
          <span className="font-mono font-semibold text-ink tabular-nums">{row.value}</span>
          <span className="text-ink-muted">{row.label}</span>
        </p>
      ))}
    </div>
  )
}

function XAxis({ points, range, height }: { points: TrafficPoint[]; range: TrafficRange; height: number }) {
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  return (
    <>
      {tickIndices(points.length).map((index) => {
        const point = points[index]
        if (!point) return null
        return (
          <text
            key={point.t}
            x={PAD_LEFT + band * (index + 0.5)}
            y={height - 6}
            textAnchor="middle"
            className="fill-ink-muted font-mono text-[10px] tabular-nums"
          >
            {formatTickLabel(point.t, range)}
          </text>
        )
      })}
    </>
  )
}

function Legend({ mark }: { mark: 'bar' | 'line' }) {
  const keyClass = mark === 'bar' ? 'h-2 w-2 rounded-[2px]' : 'h-[2px] w-3 rounded-full'
  return (
    <span className="flex items-center gap-3 text-[11px] text-ink-muted">
      <span className="inline-flex items-center gap-1.5">
        <i className={keyClass} style={{ backgroundColor: 'var(--viz-up)' }} />
        上行
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className={keyClass} style={{ backgroundColor: 'var(--viz-down)' }} />
        下行
      </span>
    </span>
  )
}

function BytesChart(props: ChartProps) {
  const { points, range, height, active } = props
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const max = useMemo(
    () => niceMax(Math.max(1024, ...points.map((point) => Math.max(point.up, point.down)))),
    [points],
  )
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const barWidth = Math.max(2, Math.min(22, (band * 0.7 - 2) / 2))
  const groupWidth = barWidth * 2 + 2
  const baseline = PLOT_TOP + plotHeight

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} className="h-auto w-full" role="group" aria-label="上下行流量柱状图">
        <YAxis max={max} height={height} />
        {points.map((point, index) => {
          const left = PAD_LEFT + band * index + (band - groupWidth) / 2
          const upHeight = plotHeight * (point.up / max)
          const downHeight = plotHeight * (point.down / max)
          return (
            <g key={point.t}>
              <path d={barPath(left, baseline - upHeight, barWidth, upHeight)} fill="var(--viz-up)" />
              <path
                d={barPath(left + barWidth + 2, baseline - downHeight, barWidth, downHeight)}
                fill="var(--viz-down)"
              />
            </g>
          )
        })}
        <XAxis points={points} range={range} height={height} />
        <HitBands {...props} />
      </svg>
      <Readout
        points={points}
        range={range}
        active={active}
        rows={[
          { key: 'up', label: '上行', value: formatBytes(points[active ?? 0]?.up ?? 0) },
          { key: 'down', label: '下行', value: formatBytes(points[active ?? 0]?.down ?? 0) },
        ]}
      />
    </div>
  )
}

function RateChart(props: ChartProps) {
  const { points, range, height, active } = props
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const max = useMemo(
    () => niceMax(Math.max(1024, ...points.map((point) => Math.max(point.peakUp, point.peakDown)))),
    [points],
  )
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const xOf = (index: number) => PAD_LEFT + band * (index + 0.5)
  const yOf = (value: number) => PLOT_TOP + plotHeight * (1 - value / max)

  const lineOf = (pick: (point: TrafficPoint) => number) =>
    points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(2)},${yOf(pick(point)).toFixed(2)}`)
      .join(' ')

  const lastIndex = points.length - 1
  const last = points[lastIndex]

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} className="h-auto w-full" role="group" aria-label="上下行峰值速率折线图">
        <YAxis max={max} height={height} suffix="/s" />
        <path
          d={lineOf((point) => point.peakDown)}
          fill="none"
          stroke="var(--viz-down)"
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={lineOf((point) => point.peakUp)}
          fill="none"
          stroke="var(--viz-up)"
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {last && (
          <>
            <circle cx={xOf(lastIndex)} cy={yOf(last.peakDown)} r="4" fill="var(--viz-down)" stroke="var(--viz-surface)" strokeWidth="2" />
            <circle cx={xOf(lastIndex)} cy={yOf(last.peakUp)} r="4" fill="var(--viz-up)" stroke="var(--viz-surface)" strokeWidth="2" />
          </>
        )}
        <XAxis points={points} range={range} height={height} />
        <HitBands {...props} />
      </svg>
      <Readout
        points={points}
        range={range}
        active={active}
        rows={[
          { key: 'up', label: '上行峰值', value: formatRate(points[active ?? 0]?.peakUp ?? 0) },
          { key: 'down', label: '下行峰值', value: formatRate(points[active ?? 0]?.peakDown ?? 0) },
        ]}
      />
    </div>
  )
}

export default function TrafficView() {
  const runtime = useProxyStore((s) => s.runtime)
  const [range, setRange] = useState<TrafficRange>('hour')
  const [showTable, setShowTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const { data, loading, error } = useTrafficStats(range)

  const points = data?.points ?? []
  const totals = data?.totals ?? { up: 0, down: 0, peakUp: 0, peakDown: 0 }
  const hasData = points.some((point) => point.up > 0 || point.down > 0)

  return (
    <div className="proxy-traffic-viz px-view-in flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-1 pb-16 [scrollbar-gutter:stable]">
      <style>{VIZ_STYLE}</style>

      {/* 顶部控制条 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <SpringSegmented
          size="sm"
          value={range}
          options={RANGE_OPTIONS}
          ariaLabel="统计时间维度"
          onChange={(next) => {
            setRange(next)
            setActive(null)
          }}
        />
        <Button
          variant="outline"
          size="sm"
          aria-pressed={showTable}
          onClick={() => setShowTable((value) => !value)}
        >
          <Table2 size={13} />
          {showTable ? '收起明细' : '明细表格'}
        </Button>
      </div>

      {!runtime.running && (
        <ToolNotice tone="warn" icon={Gauge}>
          代理未运行，实时采样已暂停；历史统计数据保持完整，启动代理后自动续记。
        </ToolNotice>
      )}
      {runtime.running && data && !data.sampling && (
        <ToolNotice tone="warn" icon={Gauge}>
          内核接口暂时没有响应，采样恢复后会把这段流量补进当前小时。
        </ToolNotice>
      )}
      {error && <ToolNotice tone="error">{error}</ToolNotice>}

      {/* 4 格清透指标行 */}
      <div className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-line bg-sheet/88 px-4 py-3 shadow-tile">
          <div className="text-[11.5px] text-ink-muted">下行累计</div>
          <div className="mt-1 font-mono text-[19px] leading-tight font-bold text-ink tabular-nums">
            {formatBytes(totals.down)}
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-sheet/88 px-4 py-3 shadow-tile">
          <div className="text-[11.5px] text-ink-muted">上行累计</div>
          <div className="mt-1 font-mono text-[19px] leading-tight font-bold text-ink tabular-nums">
            {formatBytes(totals.up)}
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-sheet/88 px-4 py-3 shadow-tile">
          <div className="text-[11.5px] text-ink-muted">总计流量</div>
          <div className="mt-1 font-mono text-[19px] leading-tight font-bold text-ink tabular-nums">
            {formatBytes(totals.up + totals.down)}
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-sheet/88 px-4 py-3 shadow-tile">
          <div className="text-[11.5px] text-ink-muted">峰值速率</div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-[13px] font-bold text-ink tabular-nums">
            <span className="inline-flex items-center gap-0.5">
              <ArrowDown size={11} className="text-jade" />
              {formatRate(totals.peakDown)}
            </span>
            <span className="inline-flex items-center gap-0.5">
              <ArrowUp size={11} className="text-cobalt" />
              {formatRate(totals.peakUp)}
            </span>
          </div>
        </div>
      </div>

      {/* 图表区 */}
      {points.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-10">
          <ToolEmpty icon={BarChart3} title="还没有统计数据" hint="代理运行之后，这里会按小时自动累计上下行流量与峰值速率。" />
        </div>
      ) : (
        <div className="grid shrink-0 grid-cols-1 gap-3.5 xl:grid-cols-2">
          <section
            className={cn(
              'rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile transition-opacity',
              loading && 'opacity-60',
            )}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">流量分布</span>
              <Legend mark="bar" />
            </div>
            <BytesChart
              points={points}
              range={range}
              height={196}
              active={active}
              onActive={setActive}
              describe={(point) => `上行 ${formatBytes(point.up)}，下行 ${formatBytes(point.down)}`}
            />
          </section>

          <section
            className={cn(
              'rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile transition-opacity',
              loading && 'opacity-60',
            )}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">峰值速率趋势</span>
              <Legend mark="line" />
            </div>
            <RateChart
              points={points}
              range={range}
              height={196}
              active={active}
              onActive={setActive}
              describe={(point) => `上行峰值 ${formatRate(point.peakUp)}，下行峰值 ${formatRate(point.peakDown)}`}
            />
          </section>
        </div>
      )}

      {/* 明细表格：加 shrink-0 避免被外层 flex-col 压扁，取消内层嵌套限高随页面自然滚动 */}
      {showTable && points.length > 0 && (
        <section className="shrink-0 overflow-hidden rounded-2xl border border-line bg-sheet/88 shadow-tile">
          <div className="flex items-center justify-between border-b border-line-soft px-4 py-2">
            <span className="text-[12.5px] font-semibold text-ink">分桶明细</span>
            <span className="font-mono text-[11px] text-faint tabular-nums">{points.length} 条记录</span>
          </div>
          <div tabIndex={0} role="region" aria-label="流量统计明细" className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line-soft text-left text-[11px] text-ink-muted">
                  <th scope="col" className="px-4 py-2 font-medium">时间</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">上行</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">下行</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">上行峰值</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">下行峰值</th>
                </tr>
              </thead>
              <tbody>
                {[...points].reverse().map((point) => (
                  <tr key={point.t} className="border-t border-line-soft/70 transition-colors hover:bg-wash/50">
                    <th scope="row" className="px-4 py-2 text-left font-mono font-normal text-ink">
                      {formatFullLabel(point.t, range)}
                    </th>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-ink">{formatBytes(point.up)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-ink">{formatBytes(point.down)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-ink-muted">{formatRate(point.peakUp)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-ink-muted">{formatRate(point.peakDown)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="shrink-0 text-[11px] text-faint">
        {hasData ? '按本地时区分桶统计；小时粒度保留 35 天，更早记录按天聚合后保留 5 年。' : '暂无流量记录。'}
      </p>
    </div>
  )
}
