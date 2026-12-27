/*
 * AstrolabeCanvas —— L1 仪式页专用云宫背景层。
 *
 * 严格遵循氛围分级约束：
 * - 仅用于 L1 仪式页（概览、共享、代理状态、空状态），L2 工作台与 L3 沉浸阅读页禁用；
 * - 组合极淡径向灵光、双轨反向旋转浑天仪星环与慢漂祥云剪影；
 * - 全部动画仅驱动 transform，自动响应 prefers-reduced-motion: reduce。
 */
import { cn } from '@/lib/utils'

export type AstrolabeIntensity = 'subtle' | 'ceremonial'

export interface AstrolabeCanvasProps {
  /** 是否铺设 44px 细网格底纹（默认 true） */
  showGrid?: boolean
  /** 是否渲染中央翡翠/鎏金径向灵光（默认 true） */
  showAura?: boolean
  /** 是否渲染双轨旋转浑天仪星环（默认 true） */
  showRings?: boolean
  /** 是否渲染左右慢漂祥云剪影（默认 true） */
  showClouds?: boolean
  /** 氛围强度：subtle 更收敛 / ceremonial 标准仪式感（默认） */
  intensity?: AstrolabeIntensity
  className?: string
}

export default function AstrolabeCanvas({
  showGrid = true,
  showAura = true,
  showRings = true,
  showClouds = true,
  intensity = 'ceremonial',
  className,
}: AstrolabeCanvasProps) {
  const isSubtle = intensity === 'subtle'

  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden select-none',
        showGrid && 'tg-celestial-grid',
        className,
      )}
    >
      {showAura && (
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[560px] w-[560px] max-w-[92%] max-h-[92%] rounded-full transition-opacity duration-700"
          style={{
            opacity: isSubtle ? 0.14 : 0.25,
            background:
              'radial-gradient(circle, var(--tg-jade) 0%, var(--tg-gold-soft) 36%, transparent 70%)',
          }}
        />
      )}

      {showRings && (
        <>
          <svg
            className="tg-ring-cw absolute top-1/2 left-1/2 h-[540px] w-[540px] max-w-[92%] max-h-[92%]"
            style={{ opacity: isSubtle ? 0.55 : 1 }}
            viewBox="0 0 500 500"
            fill="none"
          >
            <circle
              cx="250"
              cy="250"
              r="236"
              stroke="var(--tg-astrolabe)"
              strokeWidth="1"
              strokeDasharray="4 10"
            />
            <circle
              cx="250"
              cy="250"
              r="218"
              stroke="var(--tg-astrolabe-2)"
              strokeWidth="0.8"
            />
            <g stroke="var(--tg-gold)" strokeOpacity="0.35" strokeWidth="1.2">
              <line x1="250" y1="6" x2="250" y2="20" />
              <line x1="250" y1="480" x2="250" y2="494" />
              <line x1="6" y1="250" x2="20" y2="250" />
              <line x1="480" y1="250" x2="494" y2="250" />
            </g>
          </svg>

          <svg
            className="tg-ring-ccw absolute top-1/2 left-1/2 h-[380px] w-[380px] max-w-[74%] max-h-[74%]"
            style={{ opacity: isSubtle ? 0.55 : 1 }}
            viewBox="0 0 400 400"
            fill="none"
          >
            <circle
              cx="200"
              cy="200"
              r="186"
              stroke="var(--tg-astrolabe-2)"
              strokeWidth="1"
              strokeDasharray="14 8 2 8"
            />
            <circle
              cx="200"
              cy="200"
              r="154"
              stroke="var(--tg-astrolabe)"
              strokeWidth="0.7"
              strokeDasharray="2 6"
            />
          </svg>
        </>
      )}

      {showClouds && (
        <>
          <svg
            className="tg-cloud-a absolute bottom-[12%] -left-12 w-[440px] max-w-[65%]"
            style={{ opacity: isSubtle ? 0.45 : 0.8 }}
            viewBox="0 0 420 120"
            fill="none"
          >
            <path
              d="M10 95 C45 95, 55 62, 92 62 C110 62, 122 72, 134 72 C152 72, 165 40, 206 40 C244 40, 258 66, 286 66 C312 66, 326 52, 352 52 C382 52, 396 80, 412 95 Z"
              fill="var(--tg-cloud-fill)"
              stroke="var(--tg-cloud-stroke)"
              strokeWidth="1.2"
            />
          </svg>
          <svg
            className="tg-cloud-b absolute top-[14%] -right-10 w-[400px] max-w-[60%]"
            style={{ opacity: isSubtle ? 0.4 : 0.75 }}
            viewBox="0 0 420 120"
            fill="none"
          >
            <path
              d="M18 92 C48 92, 66 56, 108 56 C134 56, 146 70, 166 70 C188 70, 204 34, 246 34 C282 34, 298 64, 328 64 C354 64, 376 76, 404 92 Z"
              fill="var(--tg-cloud-fill)"
              stroke="var(--tg-cloud-stroke)"
              strokeWidth="1.2"
            />
          </svg>
        </>
      )}
    </div>
  )
}
