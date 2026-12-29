/*
 * 统一舞台外壳（UnifiedStageShell）：
 * 承载全站 4 套主题各自专属的底纹与动态背景艺术层：
 * - tiangong-jade / tiangong-night：经纬细网格 + 旋转星盘与祥云
 * - glass：蓝图点阵 + 斜向棱镜光带与光学十字光圈
 * - macaron：暖奶油微点阵 + 粉彩双环星盘与哑光软云
 * 通过 intensity 控制背景存在感，高密度编辑/表单页使用 whisper 或 subtle，总控页使用 full。
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface UnifiedStageShellProps {
  children: ReactNode
  className?: string
  /** 是否渲染舞台底纹网格/点阵 */
  showGrid?: boolean
  /** 背景动态艺术层强度 */
  intensity?: 'full' | 'subtle' | 'whisper' | 'none'
  /** 底部悬浮层插槽（如 FloatingWaveBar 或悬浮控制坞） */
  bottomSlot?: ReactNode
}

export function UnifiedStageShell({
  children,
  className,
  showGrid = false,
  intensity = 'subtle',
  bottomSlot,
}: UnifiedStageShellProps) {
  return (
    <div className={cn('us-stage', showGrid ? 'us-stage-grid' : 'us-stage-plain', className)}>
      {intensity !== 'none' && (
        <div className="us-bg-art" data-intensity={intensity} aria-hidden="true">
          {/* 玉宇云白 / 九霄玄墨：旋转星轨罗盘 + 祥云 */}
          <div className="us-art-layer us-art-tiangong">
            <svg className="us-astrolabe" viewBox="0 0 680 680" fill="none">
              <g className="us-ring-cw">
                <circle cx="340" cy="340" r="310" stroke="var(--us-ring-b)" strokeWidth="1" strokeDasharray="5 9" />
                <circle cx="340" cy="340" r="262" stroke="var(--us-ring-a)" strokeWidth="1" />
                <line x1="340" y1="20" x2="340" y2="42" stroke="var(--us-ring-b)" strokeWidth="1.5" />
                <line x1="340" y1="638" x2="340" y2="660" stroke="var(--us-ring-b)" strokeWidth="1.5" />
              </g>
              <g className="us-ring-ccw">
                <circle cx="340" cy="340" r="214" stroke="var(--us-ring-b)" strokeWidth="1" strokeDasharray="3 7" />
                <circle cx="340" cy="340" r="168" stroke="var(--us-ring-a)" strokeWidth="1" />
                <circle cx="508" cy="340" r="3.5" fill="var(--us-orn)" opacity="0.6" />
                <circle cx="172" cy="340" r="3" fill="var(--us-accent-bright)" opacity="0.65" />
              </g>
            </svg>
            <svg className="us-cloud us-cloud-a" viewBox="0 0 360 96">
              <path d="M12,86 C48,86 64,46 112,48 C144,50 154,18 202,22 C244,26 254,54 294,54 C324,54 338,68 354,86 Z" />
            </svg>
            <svg className="us-cloud us-cloud-b" viewBox="0 0 380 96">
              <path d="M8,88 C36,64 68,54 104,56 C142,58 158,24 206,28 C248,32 264,58 312,62 C340,64 356,74 372,88 Z" />
            </svg>
          </div>

          {/* 毛玻璃：柔和棱镜斜向光带 + 极细光学同心环（去掉粗重三角形与十字准星，保持冷白通透感） */}
          <div className="us-art-layer us-art-glass">
            <div className="us-prism-beam us-prism-beam-a" />
            <div className="us-prism-beam us-prism-beam-b" />
            <svg className="us-astrolabe" viewBox="0 0 680 680" fill="none">
              <g className="us-ring-cw">
                <circle cx="340" cy="340" r="306" stroke="rgba(59,91,217,0.10)" strokeWidth="0.9" strokeDasharray="3 11" />
                <circle cx="340" cy="340" r="248" stroke="rgba(91,123,240,0.11)" strokeWidth="0.9" strokeDasharray="56 22" />
              </g>
              <g className="us-ring-ccw">
                <circle cx="340" cy="340" r="192" stroke="rgba(122,85,210,0.10)" strokeWidth="0.85" strokeDasharray="10 10" />
                <circle cx="532" cy="340" r="3" fill="#3b5bd9" opacity="0.32" />
                <circle cx="148" cy="340" r="2.8" fill="#7a55d2" opacity="0.30" />
              </g>
            </svg>
          </div>

          {/* 马卡龙：法式奶油双环星盘 + 哑光奶白软云 */}
          <div className="us-art-layer us-art-macaron">
            <svg className="us-astrolabe" viewBox="0 0 680 680" fill="none">
              <g className="us-ring-cw">
                <circle cx="340" cy="340" r="304" stroke="rgba(186,148,86,0.20)" strokeWidth="1" />
                <circle cx="340" cy="340" r="258" stroke="rgba(116,156,128,0.18)" strokeWidth="1" strokeDasharray="36 14" />
                <circle cx="340" cy="36" r="5" fill="#f3e5bc" stroke="#ffffff" strokeWidth="1.8" />
                <circle cx="340" cy="644" r="5" fill="#f2dcdf" stroke="#ffffff" strokeWidth="1.8" />
              </g>
              <g className="us-ring-ccw">
                <circle cx="340" cy="340" r="206" stroke="rgba(132,162,194,0.20)" strokeWidth="1" />
                <circle cx="340" cy="340" r="164" stroke="rgba(196,154,166,0.16)" strokeWidth="1" strokeDasharray="18 12" />
                <circle cx="546" cy="340" r="4.5" fill="#d8e5f1" stroke="#ffffff" strokeWidth="1.8" />
                <circle cx="134" cy="340" r="4.5" fill="#dde8de" stroke="#ffffff" strokeWidth="1.8" />
              </g>
            </svg>
            <svg
              className="us-cloud us-cloud-a"
              viewBox="0 0 360 96"
              style={{ fill: 'rgba(255,254,250,0.72)', stroke: 'rgba(218,196,152,0.34)', strokeWidth: 1.1 }}
            >
              <path d="M12,86 C48,86 64,46 112,48 C144,50 154,18 202,22 C244,26 254,54 294,54 C324,54 338,68 354,86 Z" />
            </svg>
            <svg
              className="us-cloud us-cloud-b"
              viewBox="0 0 380 96"
              style={{ fill: 'rgba(255,254,250,0.68)', stroke: 'rgba(168,194,218,0.34)', strokeWidth: 1.1 }}
            >
              <path d="M8,88 C36,64 68,54 104,56 C142,58 158,24 206,28 C248,32 264,58 312,62 C340,64 356,74 372,88 Z" />
            </svg>
          </div>
        </div>
      )}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>

      {bottomSlot && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3">
          {bottomSlot}
        </div>
      )}
    </div>
  )
}
