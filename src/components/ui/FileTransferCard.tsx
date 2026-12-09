/*
 * 可暂停/继续文件传输进度卡（源自 MotionLab Studio · pro2-45-transfer-card）。
 *
 * 紧凑型任务卡片：展示文件名、实时百分比与速率（或已暂停 / 传输完成状态）、
 * 圆形暂停/继续按钮与圆角平滑进度条。
 */
import { Check, Pause, Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface FileTransferCardProps {
  fileName: string
  /** 0 到 100 的百分比 */
  progress: number
  speedText?: string
  paused?: boolean
  onTogglePause?: () => void
  completedText?: string
  className?: string
}

export default function FileTransferCard({
  fileName,
  progress,
  speedText = '18.4 MB/s',
  paused = false,
  onTogglePause,
  completedText = '传输完成',
  className,
}: FileTransferCardProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)))
  const done = clamped >= 100

  const subtitle = done
    ? completedText
    : paused
      ? `${clamped}% · 已暂停`
      : `${clamped}% · ${speedText}`

  return (
    <div
      data-paused={paused ? 'true' : undefined}
      data-done={done ? 'true' : undefined}
      className={cn('ft-card', className)}
    >
      <div className="ft-head">
        <div className="min-w-0 flex-1">
          <div className="ft-name">{fileName}</div>
          <div className="ft-sub">{subtitle}</div>
        </div>
        {done ? (
          <span className="ft-done-badge" aria-label={completedText}>
            <Check className="w-3.5 h-3.5" />
          </span>
        ) : (
          <button
            type="button"
            onClick={onTogglePause}
            aria-label={paused ? '继续传输' : '暂停传输'}
            className="ft-btn"
          >
            {paused ? <Play className="w-3 h-3 translate-x-[0.5px]" /> : <Pause className="w-3 h-3" />}
          </button>
        )}
      </div>
      <div className="ft-track" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
        <div className="ft-bar" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  )
}
