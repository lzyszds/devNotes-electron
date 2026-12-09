import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Calendar, Clock, Hash, History, RotateCcw } from 'lucide-react'
import { useToolHistory } from '../../hooks/useToolHistory'
import { usePageVisible } from '../../hooks/usePageVisible'
import { useHistoryContextMenu } from '../../hooks/useHistoryContextMenu'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  BTN_ACTIVE,
  Button,
  CopyButton,
  CopyMorphButton,
  DatePicker,
  OdometerStepper,
  PasteField,
  PreviewButton,
  SplitPane,
  SpringSegmented,
  StatusShimmerPill,
  TimePicker,
  ToolCard,
  ToolCardHeader,
  ToolHistoryOverlay,
  ToolShell,
} from '../ui'

type TimestampUnit = 's' | 'ms'

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function toDateKey(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function toTimeKey(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 格式化相对当前时间的人类可读描述 */
function formatRelativeFromNow(ms: number): string {
  const diffSec = Math.round((ms - Date.now()) / 1000)
  const abs = Math.abs(diffSec)
  const suffix = diffSec >= 0 ? '后' : '前'
  if (abs < 5) return '刚刚'
  if (abs < 60) return `${abs} 秒${suffix}`
  if (abs < 3600) return `${Math.round(abs / 60)} 分钟${suffix}`
  if (abs < 86400) return `${Math.round(abs / 3600)} 小时${suffix}`
  return `${Math.round(abs / 86400)} 天${suffix}`
}

export default function TimestampTool({ isActive = true }: { isActive?: boolean }) {
  const [currentTime, setCurrentTime] = useState(() => new Date())
  const [inputTimestamp, setInputTimestamp] = useState('')
  const [selectedDate, setSelectedDate] = useState(() => toDateKey(new Date()))
  const [selectedTime, setSelectedTime] = useState(() => toTimeKey(new Date()))
  const [selectedSecond, setSelectedSecond] = useState(() => new Date().getSeconds())
  const [outputUnit, setOutputUnit] = useState<TimestampUnit>('s')
  const [showHistory, setShowHistory] = useState(false)

  useToolDirty('timestamp', !!inputTimestamp)

  const { history, saveHistory, clearHistory, removeHistoryItem } =
    useToolHistory<string>('timestamp')

  const applyHistoryItem = (raw: string) => {
    // 兼容 YYYY-MM-DD HH:mm:ss 或 YYYY-MM-DDTHH:mm 格式
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/.exec(raw.trim())
    if (m) {
      setSelectedDate(m[1])
      setSelectedTime(m[2])
      setSelectedSecond(m[3] ? Number(m[3]) : 0)
    } else {
      setInputTimestamp(raw)
    }
    setShowHistory(false)
  }

  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => applyHistoryItem(item.data),
    onRemove: removeHistoryItem,
  })

  // 切走或窗口隐藏就停表，避免后台每秒重渲染；回来立即对时
  const pageVisible = usePageVisible()
  useEffect(() => {
    if (!isActive || !pageVisible) return
    setCurrentTime(new Date())
    const timer = setInterval(() => setCurrentTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [isActive, pageVisible])

  /** 左侧实时解析：10 位以内按秒算，其余按毫秒 */
  const parsedFromTs = useMemo(() => {
    const trimmed = inputTimestamp.trim()
    if (!trimmed) return null
    const num = Number(trimmed)
    if (!Number.isFinite(num)) return null
    const ms = Math.abs(num) < 1e11 ? num * 1000 : num
    const d = new Date(ms)
    if (Number.isNaN(d.getTime())) return null
    return {
      local: d.toLocaleString('zh-CN', { hour12: false }),
      iso: d.toISOString(),
      relative: formatRelativeFromNow(ms),
      detectedUnit: Math.abs(num) < 1e11 ? '秒 (10 位)' : '毫秒 (13 位)',
    }
  }, [inputTimestamp])

  /** 右侧实时根据 DatePicker + TimePicker + 秒步进器计算时间戳 */
  const computedFromDate = useMemo(() => {
    const [y, mo, da] = selectedDate.split('-').map(Number)
    const [hh, mm] = (selectedTime || '00:00').split(':').map(Number)
    if (!y || !mo || !da) return null
    const d = new Date(y, mo - 1, da, hh || 0, mm || 0, selectedSecond)
    if (Number.isNaN(d.getTime())) return null
    const ms = d.getTime()
    return {
      seconds: Math.floor(ms / 1000).toString(),
      millis: ms.toString(),
      formatted: `${selectedDate} ${selectedTime}:${pad2(selectedSecond)}`,
    }
  }, [selectedDate, selectedTime, selectedSecond])

  const recordTsHistory = () => {
    if (!parsedFromTs || !inputTimestamp.trim()) return
    saveHistory(inputTimestamp.trim(), `时间戳 → ${parsedFromTs.local}`)
  }

  const recordDateHistory = () => {
    if (!computedFromDate) return
    const val = outputUnit === 's' ? computedFromDate.seconds : computedFromDate.millis
    saveHistory(computedFromDate.formatted, `日期 → ${val}`)
  }

  const resetDateToNow = () => {
    const now = new Date()
    setSelectedDate(toDateKey(now))
    setSelectedTime(toTimeKey(now))
    setSelectedSecond(now.getSeconds())
  }

  const nowSec = Math.floor(currentTime.getTime() / 1000).toString()
  const nowMs = currentTime.getTime().toString()
  const nowClock = currentTime.toLocaleTimeString('zh-CN', { hour12: false })

  return (
    <ToolShell
      icon={Clock}
      title="时间戳转换"
      badge={
        <StatusShimmerPill
          text={nowClock}
          color="var(--cf-jade)"
          busy
        />
      }
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowHistory(!showHistory)}
          className={showHistory ? BTN_ACTIVE : undefined}
        >
          <History size={14} />
          <span>转换日志</span>
        </Button>
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="最近转换历史"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => applyHistoryItem(item.data)}
          onItemContextMenu={openHistoryMenu}
        />
      }
    >
      {/* 实时系统时钟 */}
      <ToolCard fill={false}>
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full rounded-full bg-jade opacity-50 animate-ping" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-jade" />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[28px] font-semibold tracking-tight leading-none text-ink tabular-nums">
                {nowClock}
              </div>
              <p className="text-[11.5px] text-ink-muted mt-1.5">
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
            <div className="flex items-center gap-2 rounded-[11px] border border-line bg-wash px-3 py-2">
              <div>
                <p className="text-[10.5px] text-ink-muted">秒 (Epoch)</p>
                <p className="font-mono text-[13px] font-semibold text-ink tabular-nums">
                  {nowSec}
                </p>
              </div>
              <CopyButton value={nowSec} size={13} label="复制秒级时间戳" />
            </div>
            <div className="flex items-center gap-2 rounded-[11px] border border-line bg-wash px-3 py-2">
              <div>
                <p className="text-[10.5px] text-ink-muted">毫秒 (Millis)</p>
                <p className="font-mono text-[13px] font-semibold text-ink tabular-nums">
                  {nowMs}
                </p>
              </div>
              <CopyButton value={nowMs} size={13} label="复制毫秒级时间戳" />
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
          <ToolCard fill={false}>
            <ToolCardHeader
              title="时间戳 转 日期"
              icon={Hash}
              meta={parsedFromTs?.detectedUnit}
              actions={
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setInputTimestamp(nowSec)}
                >
                  填入当前
                </Button>
              }
            />

            <div className="p-4 flex flex-col gap-3">
              <PasteField
                value={inputTimestamp}
                onChange={setInputTimestamp}
                ariaLabel="输入时间戳"
                placeholder="输入 10 位秒或 13 位毫秒，如 1717315200"
              />

              <Button
                variant="outline"
                size="sm"
                onClick={recordTsHistory}
                disabled={!parsedFromTs}
                className="w-full"
              >
                <span>记录到转换日志</span>
                <ArrowRight size={13} />
              </Button>

              {parsedFromTs ? (
                <div className="space-y-2 pt-1">
                  <div className="px-3 py-2.5 rounded-[11px] bg-wash border border-line flex items-center justify-between gap-3">
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10.5px] text-ink-muted mb-0.5">
                        本地时间 · {parsedFromTs.relative}
                      </span>
                      <span className="font-mono text-[13px] font-semibold text-ink truncate">
                        {parsedFromTs.local}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <PreviewButton
                        title="时间戳转换结果"
                        content={() => `本地时间：${parsedFromTs.local}\nISO 8601：${parsedFromTs.iso}`}
                        source={inputTimestamp}
                      />
                      <CopyButton value={parsedFromTs.local} size={14} label="复制本地时间" />
                    </div>
                  </div>

                  <div className="px-3 py-2 rounded-[9px] bg-wash/70 border border-line-soft flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-ink-muted shrink-0">ISO</span>
                    <code className="flex-1 font-mono text-[11.5px] text-ink truncate">
                      {parsedFromTs.iso}
                    </code>
                    <CopyButton value={parsedFromTs.iso} size={13} label="复制 ISO 时间" />
                  </div>
                </div>
              ) : (
                <div className="h-[64px] border border-dashed border-line rounded-[11px] flex items-center justify-center text-[11.5px] text-ink-muted">
                  输入或粘贴时间戳后自动解析
                </div>
              )}
            </div>
          </ToolCard>
        }
        right={
          <ToolCard fill={false}>
            <ToolCardHeader
              title="日期 转 时间戳"
              icon={Calendar}
              actions={
                <Button variant="ghost" size="xs" onClick={resetDateToNow}>
                  <RotateCcw size={12} />
                  <span>设为此刻</span>
                </Button>
              }
            />

            <div className="p-4 flex flex-col gap-3">
              {/* 统一使用设计系统 DatePicker + TimePicker + OdometerStepper，告别原生 datetime-local */}
              <div className="grid grid-cols-1 sm:grid-cols-[1.25fr_0.85fr] gap-2">
                <DatePicker value={selectedDate} onChange={setSelectedDate} />
                <TimePicker value={selectedTime} onChange={setSelectedTime} />
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] font-medium text-ink-muted">秒数</span>
                  <OdometerStepper
                    value={selectedSecond}
                    onChange={setSelectedSecond}
                    min={0}
                    max={59}
                    ariaLabel="选择秒数"
                  />
                </div>

                <SpringSegmented
                  value={outputUnit}
                  onChange={setOutputUnit}
                  motion="liquid"
                  size="sm"
                  ariaLabel="时间戳输出单位"
                  options={[
                    { value: 's' as const, label: '秒 (10位)' },
                    { value: 'ms' as const, label: '毫秒 (13位)' },
                  ]}
                />
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={recordDateHistory}
                disabled={!computedFromDate}
                className="w-full"
              >
                <span>记录到转换日志</span>
                <ArrowRight size={13} />
              </Button>

              {computedFromDate && (
                <div className="px-3 py-2.5 rounded-[11px] bg-wash border border-line flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[10.5px] text-ink-muted mb-0.5">
                      UNIX 时间戳（{outputUnit === 's' ? '秒' : '毫秒'}）
                    </span>
                    <span className="font-mono text-[14px] font-semibold text-ink tabular-nums truncate">
                      {outputUnit === 's' ? computedFromDate.seconds : computedFromDate.millis}
                    </span>
                  </div>
                  <CopyMorphButton
                    value={outputUnit === 's' ? computedFromDate.seconds : computedFromDate.millis}
                    label="复制"
                    copiedLabel="已复制"
                    mono={false}
                  />
                </div>
              )}
            </div>
          </ToolCard>
        }
      />
    </ToolShell>
  )
}
