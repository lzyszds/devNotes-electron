import { useState, useEffect } from 'react'
import { ArrowRight, Calendar, Clock, Hash, History } from 'lucide-react'
import { useToolHistory } from '../../hooks/useToolHistory'
import { usePageVisible } from '../../hooks/usePageVisible'
import { useHistoryContextMenu } from '../../hooks/useHistoryContextMenu'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  BTN,
  BTN_ACTIVE,
  Input,
  SplitPane,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolHistoryOverlay,
  ToolShell,
  CopyButton,
  PreviewButton,
} from '../ui'

export default function TimestampTool({ isActive = true }: { isActive?: boolean }) {
  const [currentTime, setCurrentTime] = useState(new Date())
  const [inputTimestamp, setInputTimestamp] = useState('')
  const [inputDate, setInputDate] = useState('')
  const [timestampResult, setTimestampResult] = useState('')
  const [dateResult, setDateResult] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  // 时间戳/日期两条输入都是本地 state，有内容就别被 LRU 淘汰掉
  useToolDirty('timestamp', !!(inputTimestamp || inputDate))

  const { history, saveHistory, clearHistory, removeHistoryItem } = useToolHistory<string>('timestamp')
  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      // 带 - 或 T 的是日期串，其余按时间戳回填
      if (item.data.includes('-') || item.data.includes('T')) setInputDate(item.data)
      else setInputTimestamp(item.data)
      setShowHistory(false)
    },
    onRemove: removeHistoryItem,
  })

  // 同 IpGeoTool：切走或窗口隐藏就停表，避免后台每秒整页重渲染；回来立即对时
  const pageVisible = usePageVisible()
  useEffect(() => {
    if (!isActive || !pageVisible) return
    setCurrentTime(new Date())
    const timer = setInterval(() => setCurrentTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [isActive, pageVisible])

  const timestampToDate = () => {
    if (!inputTimestamp) return
    let ts = parseInt(inputTimestamp)
    if (isNaN(ts)) return
    // 10 位以内按秒算，其余按毫秒
    if (ts < 10000000000) ts *= 1000
    const result = new Date(ts).toLocaleString('zh-CN')
    setTimestampResult(result)
    saveHistory(inputTimestamp, `时间戳 → ${result}`)
  }

  const dateToTimestamp = () => {
    if (!inputDate) return
    const result = Math.floor(new Date(inputDate).getTime() / 1000).toString()
    setDateResult(result)
    saveHistory(inputDate, `日期 → ${result}`)
  }

  return (
    <ToolShell
      icon={Clock}
      title="时间戳转换中心"
      subtitle="秒、毫秒与人类可读时间的双向转换"
      badge={
        <ToolBadge tone="emerald" pulse className="hidden sm:flex">
          {currentTime.toLocaleTimeString('zh-CN', { hour12: false })}
        </ToolBadge>
      }
      actions={
        <button
          onClick={() => setShowHistory(!showHistory)}
          className={`${BTN.secondary} ${showHistory ? BTN_ACTIVE : ''}`}
        >
          <History size={15} />
          <span>转换日志</span>
        </button>
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="最近转换历史"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            if (item.data.includes('-') || item.data.includes('T')) setInputDate(item.data)
            else setInputTimestamp(item.data)
            setShowHistory(false)
          }}
          onItemContextMenu={openHistoryMenu}
        />
      }
    >
      {/* 实时系统时钟 */}
      <ToolCard fill={false}>
        <div className="px-5 py-4 flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[28px] font-semibold tracking-tight leading-none text-notion-ink tabular-nums">
                {currentTime.toLocaleTimeString('zh-CN', { hour12: false })}
              </div>
              <p className="text-[11px] text-notion-muted mt-1.5">
                {currentTime.toLocaleDateString('zh-CN', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                  weekday: 'short',
                })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="rounded-xl border border-notion-300 bg-notion-50 px-3.5 py-2">
              <p className="text-[11px] text-notion-muted mb-1">秒 (Epoch)</p>
              <p className="font-mono text-[13px] font-semibold text-notion-ink tabular-nums">
                {Math.floor(currentTime.getTime() / 1000)}
              </p>
            </div>
            <div className="rounded-xl border border-notion-300 bg-notion-50 px-3.5 py-2">
              <p className="text-[11px] text-notion-muted mb-1">毫秒 (Millis)</p>
              <p className="font-mono text-[13px] font-semibold text-notion-ink tabular-nums">
                {currentTime.getTime()}
              </p>
            </div>
          </div>
        </div>
      </ToolCard>

      {/* 两个方向的转换 */}
      <SplitPane
        storageKey="timestamp"
        className="tool-cascade gap-4"
        paneLabels={['转日期', '转时间戳']}
        left={
        <ToolCard>
          <ToolCardHeader title="时间戳 转 日期" icon={Hash} />

          <div className="flex-1 p-4 flex flex-col gap-3">
            <Input
              type="text"
              value={inputTimestamp}
              onChange={(e) => setInputTimestamp(e.target.value)}
              placeholder="例如: 1717315200"
              className="font-mono"
            />
            <button
              onClick={timestampToDate}
              disabled={!inputTimestamp}
              className={`${BTN.primary} w-full`}
            >
              <span>开始转换</span>
              <ArrowRight size={14} />
            </button>

            <div className="mt-auto">
              {timestampResult ? (
                <div className="p-3 rounded-xl bg-notion-50 border border-notion-300 flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] text-notion-muted mb-0.5">
                      本地时间
                    </span>
                    <span className="text-[13px] font-semibold text-notion-ink truncate">
                      {timestampResult}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <PreviewButton title="时间戳转换结果" content={() => timestampResult} source="本地时间" />
                    <CopyButton value={() => timestampResult} size={14} label="复制本地时间" />
                  </div>
                </div>
              ) : (
                <div className="h-[58px] border border-dashed border-notion-300 rounded-xl flex items-center justify-center text-[11px] text-notion-faint">
                  等待输入…
                </div>
              )}
            </div>
          </div>
        </ToolCard>
        }
        right={
        <ToolCard>
          <ToolCardHeader title="日期 转 时间戳" icon={Calendar} />

          <div className="flex-1 p-4 flex flex-col gap-3">
            <Input
              type="datetime-local"
              value={inputDate}
              onChange={(e) => setInputDate(e.target.value)}
            />
            <button
              onClick={dateToTimestamp}
              disabled={!inputDate}
              className={`${BTN.primary} w-full`}
            >
              <span>开始转换</span>
              <ArrowRight size={14} />
            </button>

            <div className="mt-auto">
              {dateResult ? (
                <div className="p-3 rounded-xl bg-notion-50 border border-notion-300 flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] text-notion-muted mb-0.5">
                      UNIX 时间戳
                    </span>
                    <span className="text-[13px] font-semibold text-notion-ink truncate">
                      {dateResult}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <PreviewButton title="日期转换结果" content={() => dateResult} source="UNIX 时间戳" />
                    <CopyButton value={() => dateResult} size={14} label="复制 UNIX 时间戳" />
                  </div>
                </div>
              ) : (
                <div className="h-[58px] border border-dashed border-notion-300 rounded-xl flex items-center justify-center text-[11px] text-notion-faint">
                  等待选择日期…
                </div>
              )}
            </div>
          </div>
        </ToolCard>
        }
      />
    </ToolShell>
  )
}
