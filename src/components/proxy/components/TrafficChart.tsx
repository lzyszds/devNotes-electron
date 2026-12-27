/*
 * 实时上下行速率平滑样条曲线图（HiDPI Canvas，零第三方图表依赖）。
 *
 * 采样点固定最多 60 个（主进程每秒推一次）：
 * - 使用二次贝塞尔平滑样条插值 + 垂直线性渐变填充 + 实时发光末端点；
 * - 右侧附带自适应 Y 轴虚线网格与刻度（0 / 半 / 满），速率从几 KB 到几十 MB
 *   自动取整缩放，避免曲线贴底或顶出画布；
 * - 全部颜色从 .proxy-v2 语义变量读取，自动适配九霄玄墨 / 玉宇云白 / 玻璃 / 马卡龙。
 */
import { useEffect, useRef } from 'react'
import type { TrafficSample } from '../proxyTypes'

const MIN_POINTS = 24

function formatAxisRate(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return '0'
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)}B`
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)}K`
  return `${(bytesPerSec / 1024 / 1024).toFixed(1)}M`
}

function nicePeak(rawPeak: number): number {
  if (rawPeak <= 1024) return 1024
  const magnitude = 10 ** Math.floor(Math.log10(rawPeak))
  const scaled = rawPeak / magnitude
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10
  return step * magnitude
}

export default function TrafficChart({
  samples,
  running = true,
  height = 138,
}: {
  samples: TrafficSample[]
  running?: boolean
  height?: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cvs = canvasRef.current
    if (!cvs) return
    const ctx = cvs.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const rect = cvs.getBoundingClientRect()
      const cw = Math.max(160, Math.floor(rect.width))
      const ch = Math.max(80, Math.floor(rect.height))
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.floor(cw * dpr)
      const targetH = Math.floor(ch * dpr)
      if (cvs.width !== targetW || cvs.height !== targetH) {
        cvs.width = targetW
        cvs.height = targetH
      }

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, cw, ch)

      const hostEl = cvs.closest('.proxy-v2') ?? document.documentElement
      const cs = getComputedStyle(hostEl)
      const jade = cs.getPropertyValue('--px-jade').trim() || '#38f2b8'
      const jadeRgb = cs.getPropertyValue('--px-jade-rgb').trim() || '56, 242, 184'
      const gold = cs.getPropertyValue('--px-gold').trim() || '#f3c969'
      const goldRgb = cs.getPropertyValue('--px-gold-rgb').trim() || '243, 201, 105'
      const subtle = cs.getPropertyValue('--cf-faint').trim() || '#64748b'

      const padR = 42
      const padT = 12
      const padB = 10
      const plotW = cw - padR
      const plotH = ch - padT - padB

      const rawDown = samples.map((s) => (running ? s.down : 0))
      const rawUp = samples.map((s) => (running ? s.up : 0))
      const peak = nicePeak(Math.max(1024, ...rawDown, ...rawUp))

      // 补齐左侧占位，保证刚开始采样时曲线从右向左平滑铺开
      const padCount = Math.max(0, MIN_POINTS - rawDown.length)
      const downPts = [...Array<number>(padCount).fill(0), ...rawDown].map((v) => Math.min(1, v / peak))
      const upPts = [...Array<number>(padCount).fill(0), ...rawUp].map((v) => Math.min(1, v / peak))

      // Y 轴虚线参考网格 + 右侧刻度
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      const gridLines = [
        { frac: 0, lbl: formatAxisRate(peak) },
        { frac: 0.5, lbl: formatAxisRate(peak / 2) },
        { frac: 1, lbl: '0' },
      ]
      for (const g of gridLines) {
        const y = padT + g.frac * plotH
        ctx.beginPath()
        ctx.setLineDash([3, 5])
        ctx.moveTo(4, y)
        ctx.lineTo(plotW, y)
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = subtle
        ctx.fillText(g.lbl, cw - 4, y)
      }

      const drawSpline = (pts: number[], strokeCol: string, rgb: string, topAlpha: number) => {
        if (pts.length < 2) return
        const coords = pts.map((v, i) => ({
          x: 4 + (i / (pts.length - 1)) * (plotW - 8),
          y: padT + (1 - Math.max(running ? 0.015 : 0.01, v)) * plotH,
        }))

        ctx.beginPath()
        ctx.moveTo(coords[0].x, coords[0].y)
        for (let i = 1; i < coords.length - 1; i++) {
          const xc = (coords[i].x + coords[i + 1].x) / 2
          const yc = (coords[i].y + coords[i + 1].y) / 2
          ctx.quadraticCurveTo(coords[i].x, coords[i].y, xc, yc)
        }
        const last = coords[coords.length - 1]
        ctx.lineTo(last.x, last.y)

        ctx.strokeStyle = strokeCol
        ctx.lineWidth = 2
        ctx.stroke()

        // 垂直线性渐变填充
        ctx.lineTo(last.x, padT + plotH)
        ctx.lineTo(coords[0].x, padT + plotH)
        ctx.closePath()
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH)
        grad.addColorStop(0, `rgba(${rgb}, ${topAlpha})`)
        grad.addColorStop(1, `rgba(${rgb}, 0)`)
        ctx.fillStyle = grad
        ctx.fill()

        // 实时运行末端发光点
        if (running && samples.length > 0) {
          ctx.beginPath()
          ctx.arc(last.x, last.y, 5.5, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(${rgb}, 0.24)`
          ctx.fill()
          ctx.beginPath()
          ctx.arc(last.x, last.y, 2.6, 0, Math.PI * 2)
          ctx.fillStyle = strokeCol
          ctx.fill()
        }
      }

      drawSpline(upPts, gold, goldRgb, 0.14)
      drawSpline(downPts, jade, jadeRgb, 0.24)
      ctx.restore()
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(cvs)
    return () => observer.disconnect()
  }, [samples, running, height])

  return (
    <div
      className="px-deck-well relative w-full overflow-hidden rounded-[12px] px-1 pt-1"
      style={{ height }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="实时上下行速率采样曲线"
        className="block h-full w-full"
      />
    </div>
  )
}
