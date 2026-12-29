/*
 * 底部悬浮双色波形服务条（FloatingWaveBar）：
 * 自动读取当前主题的 --us-wave-a / --us-wave-b 绘制实时双色正弦波形，
 * 适用于代理、局域共享、监控等需要持续呈现活态脉冲的页面。
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface FloatingWaveBarProps {
  eyebrow?: string
  value?: string
  /** 是否处于活跃律动状态 */
  active?: boolean
  /** 波形振幅倍数（默认 1） */
  intensity?: number
  rightSlot?: ReactNode
  className?: string
}

export function FloatingWaveBar({
  eyebrow,
  value,
  active = true,
  intensity = 1,
  rightSlot,
  className,
}: FloatingWaveBarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let phase = 0
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = canvas.clientWidth || 260
      const h = canvas.clientHeight || 32
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr
        canvas.height = h * dpr
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const styles = getComputedStyle(document.documentElement)
      const waveA = styles.getPropertyValue('--us-wave-a').trim() || '#059669'
      const waveB = styles.getPropertyValue('--us-wave-b').trim() || '#c98a1c'
      const amp = (active ? 6.0 : 1.1) * intensity

      const plot = (color: string, freq: number, shift: number, scale: number, width: number) => {
        ctx.beginPath()
        for (let x = 0; x <= w; x += 3) {
          const norm = x / w
          const env = Math.sin(norm * Math.PI)
          const y = h / 2 + Math.sin(norm * freq + phase + shift) * amp * scale * env
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.lineCap = 'round'
        ctx.stroke()
      }

      plot(waveB, 15, 1.3, 0.78, 1.4)
      plot(waveA, 11, 0, 1.0, 1.9)

      if (!prefersReduced) {
        phase += active ? 0.042 : 0.01
        rafId = requestAnimationFrame(render)
      }
    }

    render()
    return () => cancelAnimationFrame(rafId)
  }, [active, intensity])

  return (
    <div className={cn('us-wave-bar pointer-events-auto w-full max-w-[1040px]', className)}>
      {(eyebrow || value) && (
        <div className="shrink-0 min-w-[132px]">
          {eyebrow && (
            <div
              className="text-[10.5px] font-semibold tracking-wide"
              style={{ color: 'var(--us-orn)' }}
            >
              {eyebrow}
            </div>
          )}
          {value && (
            <div
              className="font-mono text-[12px] font-bold tabular-nums"
              style={{ color: 'var(--us-accent-ink)' }}
            >
              {value}
            </div>
          )}
        </div>
      )}
      <div className="h-8 min-w-[60px] flex-1">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  )
}
