import { useEffect, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import Tooltip from '../../ui/Tooltip'
import {
  getZoom,
  resetZoom,
  stepZoom,
  subscribeZoom,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from '../../../utils/editorZoom'

/**
 * 画面缩放控件：`− 100% +`。
 *
 * 摆在笔记页编辑器自己的工具栏上 —— 缩放只作用于正文，放在应用顶栏会让人
 * 以为整窗都在缩放。中间的百分比本身就是「复位」按钮：这个位置用户最自然会去点。
 */
export default function EditorZoom() {
  const [zoom, setLocalZoom] = useState(getZoom)

  useEffect(() => subscribeZoom(setLocalZoom), [])

  const atMin = zoom <= ZOOM_MIN
  const atMax = zoom >= ZOOM_MAX

  return (
    <div className="flex flex-shrink-0 items-center gap-0.5 rounded-full bg-[rgba(17,21,28,0.045)] p-0.5  ">
      <Tooltip content={`缩小 (⌘-)`}>
        <button
          type="button"
          onClick={() => stepZoom(-ZOOM_STEP)}
          disabled={atMin}
          aria-label="缩小"
          className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--cf-faint)] transition-colors hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)] disabled:pointer-events-none disabled:opacity-35  "
        >
          <Minus className="h-3 w-3" />
        </button>
      </Tooltip>

      <Tooltip content="恢复 100% (⌘0)">
        <button
          type="button"
          onClick={resetZoom}
          aria-label={`当前缩放 ${zoom}%，点击恢复 100%`}
          className={`w-7 rounded-md py-0.5 text-center font-mono text-[10.5px] tabular-nums transition-colors hover:bg-[var(--cf-wash)]  ${
            zoom === 100
              ? 'text-[var(--cf-faint)] '
              : 'font-semibold text-[var(--cf-accent)] '
          }`}
        >
          {zoom}%
        </button>
      </Tooltip>

      <Tooltip content={`放大 (⌘=)`}>
        <button
          type="button"
          onClick={() => stepZoom(ZOOM_STEP)}
          disabled={atMax}
          aria-label="放大"
          className="flex h-5 w-5 items-center justify-center rounded-md text-[var(--cf-faint)] transition-colors hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)] disabled:pointer-events-none disabled:opacity-35  "
        >
          <Plus className="h-3 w-3" />
        </button>
      </Tooltip>
    </div>
  )
}
