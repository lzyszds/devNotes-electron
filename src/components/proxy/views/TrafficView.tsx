/*
 * 流量统计：小时 / 日 / 周 / 月 / 年五个维度的上下行字节与峰值速率。
 *
 * 图表形态的选择（dataviz：先定形态，再定颜色）：
 * - 字节数用「分组柱」而不是堆叠柱：上行通常只有下行的零头，堆叠后上行会被压成
 *   贴在基线上的细条，两条序列就再也比不出来了；分组柱两条都从同一条基线长出来。
 * - 峰值速率用折线：它是「随时间变化的速率」，柱状会把 24 个瞬时值读成 24 份总量。
 * - 字节和速率单位不同，量级也差几个数量级 —— 绝不能塞进同一个坐标系（双轴是
 *   dataviz 明确点名的头号错误），所以拆成两张图，各自一条 y 轴。
 *
 * 配色（dataviz：颜色最后定，且必须跑校验器）：
 * 两条序列是「身份」而不是「量级」，所以用分类色。上行取项目主动作色 #3B5BD9，
 * 下行取项目语义色系里饱和度够的一档 #0E8A6E（--cf-jade 的 #1F7A68 彩度 0.088
 * 低于 0.10 的下限，会被读成灰），深色模式用各自重新取过的一档。
 * 两组都跑过 validate_palette.js：亮度带 / 彩度下限 / CVD 分离 / 常规视觉下限 /
 * 对比度全部 PASS（详见本文件末尾注释）。
 */
import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, BarChart3, Gauge, Table2 } from 'lucide-react'
import { Button, Segmented, StatTile, ToolCard, ToolCardHeader, ToolEmpty, ToolNotice } from '@/components/ui'
import { useProxyStore } from '../useProxyStore'
import { useTrafficStats } from '../hooks/useTrafficStats'
import type { TrafficPoint, TrafficRange } from '../proxyTypes'

const RANGE_OPTIONS = [
  { value: 'hour', label: '小时' },
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
] as const

/*
 * 图表配色令牌。只给图表自己用，不覆盖项目的 --cf-*：
 * 马卡龙皮肤把 --cf-accent 换成了炭黑 #1C1C1C，拿它当序列色会直接掉进「彩度为 0」
 * 的失败项里，两条序列也就分不开了。图表要的是稳定的身份色，不是主题色。
 */
const VIZ_STYLE = `
.proxy-traffic-viz {
  --viz-up: #3B5BD9;
  --viz-down: #0E8A6E;
  --viz-surface: #FFFFFF;
  --viz-grid: rgba(17, 21, 28, .08);
  --viz-cross: rgba(17, 21, 28, .28);
  --viz-band: rgba(17, 21, 28, .04);
}
.dark .proxy-traffic-viz {
  --viz-up: #6E8BFF;
  --viz-down: #35A88E;
  --viz-surface: #191919;
  --viz-grid: rgba(255, 255, 255, .12);
  --viz-cross: rgba(255, 255, 255, .38);
  --viz-band: rgba(255, 255, 255, .06);
}
`

/* ---------------- 画布几何 ---------------- */

const WIDTH = 640
const PLOT_TOP = 10
const PLOT_BOTTOM = 22
/** 左侧留给 y 轴刻度文字，右侧留 8px 让折线末端的圆点不被裁掉 */
const PAD_LEFT = 52
const PAD_RIGHT = 8

/* ---------------- 数值格式化 ---------------- */

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatRate(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`
  return `${(bytesPerSec / 1024 / 1024).toFixed(2)} MB/s`
}

/** 刻度文字：数量级跨度大时保留 1 位小数就够，太多位数在 52px 里挤不下 */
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

/** 坐标轴上限取整到 1 / 2 / 5 × 10^n：刻度落在整数上，读数不用心算 */
function niceMax(value: number): number {
  if (value <= 0) return 1024
  const base = 10 ** Math.floor(Math.log10(value))
  const scaled = value / base
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10
  return step * base
}

/** 柱子的圆角只加在数据端（顶部），基线一侧保持直角 —— 圆角贴基线会被读成「没到底」 */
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

/** 横轴只标 5 个刻度：24 个桶全标会糊成一片，刻度的作用是定位而不是读数 */
function tickIndices(count: number): number[] {
  if (count <= 5) return Array.from({ length: count }, (_, index) => index)
  const steps = [0, Math.round((count - 1) / 4), Math.round((count - 1) / 2), Math.round(((count - 1) * 3) / 4), count - 1]
  return Array.from(new Set(steps))
}

interface ChartProps {
  points: TrafficPoint[]
  range: TrafficRange
  height: number
  /** 当前高亮的桶下标；两张图共用一个下标，鼠标指在哪一格两张图一起响应 */
  active: number | null
  onActive: (index: number | null) => void
  /** 无障碍描述：两张图量的不是同一件事，读屏念的得是这张图自己的数 */
  describe: (point: TrafficPoint) => string
}

/** y 轴：三条实线发丝网格（0 / 半 / 满），刻度文字用文字色而不是序列色 */
function YAxis({ max, height }: { max: number; height: number }) {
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
              x={PAD_LEFT - 6}
              y={y + 3}
              textAnchor="end"
              className="fill-ink-muted text-[10px] tabular-nums dark:fill-notion-300"
            >
              {formatTick(value)}
            </text>
          </g>
        )
      })}
    </>
  )
}

/**
 * 高亮条 + 十字线 + 命中区。命中区比柱子宽得多，指针不用瞄 6px 的柱子。
 *
 * 键盘走「漫游 tabindex」：整张图只占一个 Tab 位，左右方向键在桶之间移动。
 * 24 个桶各占一个 Tab 位的话，光是路过图表就要按 24 次 Tab，比图本身还难用。
 */
function HitBands({ points, range, height, active, onActive, describe }: ChartProps) {
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const bands = useRef<Array<SVGRectElement | null>>([])
  // 默认把焦点停在最新一格：用户 Tab 进来先看到「现在」，再往回看历史
  const [focusIndex, setFocusIndex] = useState(points.length - 1)
  // 切维度后桶数会变（24 / 30 / 12 / 5）：不夹一下的话旧下标可能越界，
  // 结果是没有任何一格 tabIndex=0，整张图从键盘上消失了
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
                <rect x={x} y={PLOT_TOP} width={band} height={plotHeight} fill="var(--viz-band)" />
                <line
                  x1={x + band / 2}
                  x2={x + band / 2}
                  y1={PLOT_TOP}
                  y2={PLOT_TOP + plotHeight}
                  stroke="var(--viz-cross)"
                  strokeWidth="1"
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

/** 悬停读数：值在前、序列名在后（读者已经知道看的是谁，要的是数） */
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
  // 靠边时往里收，否则读数会被容器裁掉一半
  const left = Math.min(88, Math.max(12, center))
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-lg border border-line bg-white/95 px-2 py-1.5 text-[11px] shadow-lift dark:border-notion-300/20 dark:bg-[#191919]/95"
      style={{ left: `${left}%` }}
    >
      <p className="mb-1 text-[10.5px] text-ink-muted dark:text-notion-300">{formatFullLabel(points[active].t, range)}</p>
      {rows.map((row) => (
        <p key={row.key} className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="h-[2px] w-3 shrink-0 rounded-full"
            style={{ backgroundColor: row.key === 'up' ? 'var(--viz-up)' : 'var(--viz-down)' }}
          />
          <span className="font-semibold text-ink tabular-nums dark:text-notion-100">{row.value}</span>
          <span className="text-ink-muted dark:text-notion-300">{row.label}</span>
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
            className="fill-ink-muted text-[10px] tabular-nums dark:fill-notion-300"
          >
            {formatTickLabel(point.t, range)}
          </text>
        )
      })}
    </>
  )
}

/** 图例：两条序列必须有图例，文字用文字色，身份靠旁边的色块 */
function Legend({ mark }: { mark: 'bar' | 'line' }) {
  const keyClass = mark === 'bar' ? 'h-2 w-2 rounded-[2px]' : 'h-[2px] w-3 rounded-full'
  return (
    <span className="flex items-center gap-3 text-[11px] text-ink-muted dark:text-notion-300">
      <span className="inline-flex items-center gap-1">
        <i className={keyClass} style={{ backgroundColor: 'var(--viz-up)' }} />
        上行
      </span>
      <span className="inline-flex items-center gap-1">
        <i className={keyClass} style={{ backgroundColor: 'var(--viz-down)' }} />
        下行
      </span>
    </span>
  )
}

/** 流量：分组柱。柱宽封顶 24px —— 再宽就成色块了，柱间留白才是「细」 */
function BytesChart(props: ChartProps) {
  const { points, range, height, active } = props
  const plotHeight = height - PLOT_TOP - PLOT_BOTTOM
  const max = useMemo(() => niceMax(Math.max(1024, ...points.map((point) => Math.max(point.up, point.down)))), [points])
  const band = (WIDTH - PAD_LEFT - PAD_RIGHT) / points.length
  const barWidth = Math.max(2, Math.min(24, (band * 0.72 - 2) / 2))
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

/** 峰值速率：两条折线，2px、圆角连接；末端圆点带一圈表面色，压在线上也看得清 */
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
    points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(2)},${yOf(pick(point)).toFixed(2)}`).join(' ')

  const lastIndex = points.length - 1
  const last = points[lastIndex]

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} className="h-auto w-full" role="group" aria-label="上下行峰值速率折线图">
        <YAxis max={max} height={height} />
        <path
          d={lineOf((point) => point.peakDown)}
          fill="none"
          stroke="var(--viz-down)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={lineOf((point) => point.peakUp)}
          fill="none"
          stroke="var(--viz-up)"
          strokeWidth="2"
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
    <div className="proxy-traffic-viz flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-4 [scrollbar-gutter:stable]">
      <style>{VIZ_STYLE}</style>

      {/* 过滤器只有一行、放在所有图表之上：切维度时下面的数字和图一起换，不会各说各话 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={range}
          options={RANGE_OPTIONS}
          onChange={(next) => {
            setRange(next)
            // 维度的桶数不一样，旧下标在新序列里指的不是同一格
            setActive(null)
          }}
        />
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-[11.5px]"
          aria-pressed={showTable}
          onClick={() => setShowTable((value) => !value)}
        >
          <Table2 size={12} />
          {showTable ? '收起表格' : '表格视图'}
        </Button>
      </div>

      {!runtime.running && (
        <ToolNotice tone="warn" icon={Gauge}>
          代理未运行，统计已暂停。启动代理后流量会重新开始累计；历史数据保留。
        </ToolNotice>
      )}
      {runtime.running && data && !data.sampling && (
        <ToolNotice tone="warn" icon={Gauge}>
          内核接口暂时没有响应，采样恢复后会把这段流量补进当前小时。
        </ToolNotice>
      )}
      {error && <ToolNotice tone="error">{error}</ToolNotice>}

      {/*
       * 指标行：四个数用同一套标签色，不给标签上序列色 —— 文字穿数据色在浅色面板上
       * 读不清，身份由图例里的色块承担。
       */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="上行累计" value={formatBytes(totals.up)} />
        <StatTile label="下行累计" value={formatBytes(totals.down)} />
        <StatTile label="合计" value={formatBytes(totals.up + totals.down)} />
        <StatTile
          label="峰值速率"
          value={
            <span className="inline-flex items-center gap-2 text-[13px]">
              <span className="inline-flex items-center gap-0.5">
                <ArrowUp size={12} className="text-ink-muted" />
                {formatRate(totals.peakUp)}
              </span>
              <span className="inline-flex items-center gap-0.5">
                <ArrowDown size={12} className="text-ink-muted" />
                {formatRate(totals.peakDown)}
              </span>
            </span>
          }
        />
      </div>

      {points.length === 0 ? (
        <ToolCard fill={false}>
          <ToolEmpty icon={BarChart3} title="还没有统计数据" hint="代理跑起来之后，这里会按小时开始累计上下行流量。" />
        </ToolCard>
      ) : (
        <>
          <ToolCard fill={false} className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <ToolCardHeader title="流量" icon={BarChart3} meta={<Legend mark="bar" />} />
            <div className="px-2 pt-2 pb-1">
              <BytesChart
                points={points}
                range={range}
                height={190}
                active={active}
                onActive={setActive}
                describe={(point) => `上行 ${formatBytes(point.up)}，下行 ${formatBytes(point.down)}`}
              />
            </div>
          </ToolCard>

          <ToolCard fill={false} className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <ToolCardHeader title="峰值速率" icon={Gauge} meta={<Legend mark="line" />} />
            <div className="px-2 pt-2 pb-1">
              <RateChart
                points={points}
                range={range}
                height={170}
                active={active}
                onActive={setActive}
                describe={(point) => `上行峰值 ${formatRate(point.peakUp)}，下行峰值 ${formatRate(point.peakDown)}`}
              />
            </div>
          </ToolCard>
        </>
      )}

      {/*
       * 表格视图：图表的等价物。悬停读数只是「增强」，值必须有不靠鼠标也能拿到的路径
       * （dataviz：tooltip never gates）。行按时间倒序，最新的在最上面。
       */}
      {showTable && points.length > 0 && (
        <ToolCard fill={false}>
          <ToolCardHeader title="明细" icon={Table2} />
          <div
            tabIndex={0}
            role="region"
            aria-label="流量统计明细"
            className="max-h-[320px] overflow-auto px-1 pb-1"
          >
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="text-left text-ink-muted dark:text-notion-300">
                  <th scope="col" className="px-2 py-1.5 font-medium">时间</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">上行</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">下行</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">上行峰值</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">下行峰值</th>
                </tr>
              </thead>
              <tbody>
                {[...points].reverse().map((point) => (
                  <tr key={point.t} className="border-t border-line-soft dark:border-notion-300/20">
                    <th scope="row" className="px-2 py-1.5 text-left font-normal text-ink dark:text-notion-100">
                      {formatFullLabel(point.t, range)}
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums text-ink dark:text-notion-100">{formatBytes(point.up)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-ink dark:text-notion-100">{formatBytes(point.down)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted dark:text-notion-300">{formatRate(point.peakUp)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted dark:text-notion-300">{formatRate(point.peakDown)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ToolCard>
      )}

      <p className="text-[10.5px] text-faint">
        {hasData ? '数据按本地时区分桶；小时维度保留 35 天，更早的按天合并后保留 5 年。' : '暂无流量记录。'}
      </p>

      {/*
       * 配色校验记录（dataviz 要求跑脚本而不是凭眼看）：
       * node scripts/validate_palette.js "#3B5BD9,#0E8A6E" --mode light --surface "#FFFFFF"
       *   → 亮度带 / 彩度下限 / CVD 分离（最差 ΔE 21.2）/ 常规视觉（ΔE 23.8）/ 对比度 全部 PASS
       * 同上 --surface "#FBFBF8"（马卡龙纸面）→ 全部 PASS
       * node scripts/validate_palette.js "#6E8BFF,#35A88E" --mode dark --surface "#191919"
       *   → 全部 PASS（CVD 最差 ΔE 18.6，常规视觉 ΔE 21.5）
       */}
    </div>
  )
}
