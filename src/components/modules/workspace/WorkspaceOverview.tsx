import { useEffect, useMemo, useState } from 'react'
import { OrnamentCard, UnifiedStageShell } from '@/components/ui/unified'
import { usePageVisible } from '../../../hooks/usePageVisible'
import {
  ArrowRight,
  Bookmark,
  CalendarDays,
  ChevronRight,
  Languages,
  MessageSquare,
  Plus,
  ShieldCheck,
  Timer,
} from 'lucide-react'
import { useNotes } from '../../../context/NotesContext'
import { markAppSplashReady } from '../../../utils/splash'
import { useCalendarStore } from '../../../store/calendarStore'
import { formatDateKey, getLunarDayDetail } from '../../../utils/lunarCalendar'
import type { NoteItem } from '../../../utils/notesStore'
import { BreathingEmptyState } from '../../ui'

/*
 * 工作区概览：应用的第一屏。
 *
 * 设计意图（参考 design 里「WORKSPACE · 概览」那一版）：
 * 1. 内容是已经在做的正事，而不是入口清单 —— 问候 + 今天 + 最近笔记，一屏内就能续上；
 * 2. 四张小卡是「此刻的状态」而不是功能目录：智聊、代理、翻译、今天的日程；
 * 3. 整页单栏、自上而下读：状态卡 → 今天的安排 → 最近笔记。概览不做左右分栏 ——
 *    窗口不全屏时两栏各挤一半，日程和笔记都读不全；
 * 4. 尺寸全部用 clamp / auto-fit 跟容器宽度走：桌面窗口常常不是全屏，900px 时卡片 4 列、600px 时 2 列；
 * 5. 颜色沿用全站 --cf-*（冷白玻璃 + 靛蓝 + 青），不另起一套。
 */

export interface WorkspaceOverviewProps {
  onOpenTool: (id: string) => void
  /** 概览是否是当前一级页；false 时停掉分钟级 tick，切回立即对齐 */
  isActive?: boolean
}

/* ---------------- 工具函数 ---------------- */

const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六']

function greetingOf(hour: number) {
  if (hour < 5) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 13) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

/** 相对时间：今天/昨天用词，更早的都给具体日期，避免「3 天前」这种要换算的写法 */
function relativeDay(ts: number, now: number) {
  const d = new Date(ts)
  const n = new Date(now)
  const startOfToday = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()
  const startOfThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfThat) / 86_400_000)
  if (dayDiff <= 0) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  if (dayDiff === 1) return '昨天'
  if (d.getFullYear() === n.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** 正文里第一段非空、非标题的文字，作为笔记摘要；过滤表格分割线与标签，避免原始符号外露 */
function excerptOf(content: string, max = 96) {
  const text = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s.*$/gm, ' ')
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{0,}:?\s*$/gm, ' ')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[>*_`~|[\]()!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/* ---------------- 页面 ---------------- */

export default function WorkspaceOverview({ onOpenTool, isActive = true }: WorkspaceOverviewProps) {
  const pageVisible = usePageVisible()
  const { notes, ready, handleCreate, handleSelect } = useNotes()
  const calendarEvents = useCalendarStore((s) => s.events)
  const timedTasks = useCalendarStore((s) => s.timedTasks)
  const city = useCalendarStore((s) => s.city)

  /*
   * 时间每分钟走一格就够：问候只关心小时，日程只关心当天的几条。
   * 每秒重渲染整页划不来，这里挂一个分钟级 tick。
   */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    // 切去别的模块或窗口隐藏时没必要每分钟重渲染；回来时立即对齐一次
    if (!isActive || !pageVisible) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [isActive, pageVisible])

  /*
   * 首屏是概览时，本地笔记读盘完成就等于「笔记模块就绪」——启动页那六枚自检里，
   * 这一枚对应的正是 NotesContext.ready。通知一次即可（splash 内部幂等）。
   */
  useEffect(() => {
    if (ready) markAppSplashReady()
  }, [ready])

  const today = useMemo(() => new Date(now), [now])
  const todayKey = formatDateKey(today)
  const lunar = useMemo(() => getLunarDayDetail(today), [today])
  const greeting = greetingOf(today.getHours())

  const todayEvents = useMemo(
    () =>
      calendarEvents
        .filter((e) => e.dateKey === todayKey)
        .sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title)),
    [calendarEvents, todayKey],
  )
  const doneToday = todayEvents.filter((e) => e.done).length
  const nowTimeHM = `${String(today.getHours()).padStart(2, '0')}:${String(today.getMinutes()).padStart(2, '0')}`
  /* 今天已经过去但还没勾掉的：今日卡把「落下的」单拎出来，避免「2 完成」听起来像今天清完了 */
  const overdueToday = todayEvents.filter((e) => !e.done && e.time < nowTimeHM).length
  const runningTasks = timedTasks.filter((t) => t.enabled).length

  const recentNotes = useMemo(
    () =>
      [...notes]
        .filter((n) => !n.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5),
    [notes],
  )
  const aliveCount = notes.filter((n) => !n.deletedAt).length

  /*
   * 该接着写哪一篇：最近 48 小时内动过的第一篇，没有就退回最新一篇。
   * 首屏上给一个「接着写」比一排入口更贴近「打开应用就是为了继续」。
   */
  const resumeNote = useMemo(() => {
    const cutoff = now - 48 * 3_600_000
    return recentNotes.find((n) => n.updatedAt >= cutoff) ?? recentNotes[0] ?? null
  }, [recentNotes, now])
  /* 最近一周有改动的篇数：不是「很忙」的指标，只是说清这台机器上的写作节奏 */
  const weekCount = useMemo(() => {
    const cutoff = now - 7 * 86_400_000
    return notes.filter((n) => !n.deletedAt && n.updatedAt >= cutoff).length
  }, [notes, now])

  /* 日期行优先显示节日/节气，速览栏显示完整农历日期，避免同一屏连写两次「大雪」 */
  const lunarLine = lunar.festival || lunar.solarTerm || `农历${lunar.lunarFullText}`
  const lunarGlanceValue = lunar.lunarFullText || lunarLine
  const dateLine = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日 · 周${WEEKDAY_CN[today.getDay()]} · ${lunarLine}`

  const openNote = (note: NoteItem) => {
    handleSelect(note.id)
    onOpenTool('markdown-notes')
  }

  const createNote = () => {
    handleCreate()
    onOpenTool('markdown-notes')
  }

  return (
    /* L2 工作台概览：保留极淡细点阵底纹、关闭背景星盘避免透底杂乱，主题特色由 OrnamentCard 角饰与顶边高光承载 */
    <UnifiedStageShell showGrid intensity="none" className="h-full w-full">
    <div className="ws-home relative flex h-full w-full flex-col overflow-y-auto overscroll-contain">
      <div className="ws-home-inner relative z-10 flex flex-1 flex-col">
        {/* ---------- 问候 ---------- */}
        <header className="ws-home-head">
          <div className="min-w-0">
            <h1 className="ws-home-title">
              {greeting}，工作区就绪
              <span className="ws-home-tag">本地优先</span>
            </h1>
            <p className="ws-home-date">{dateLine}</p>
          </div>
          <div className="ws-home-actions">
            {resumeNote && (
              <button
                type="button"
                className="ws-home-ghost"
                onClick={() => openNote(resumeNote)}
                title={resumeNote.title || '未命名笔记'}
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span className="ws-home-ghost-label">接着写</span>
                <span className="ws-home-ghost-title">{resumeNote.title || '未命名笔记'}</span>
              </button>
            )}
            <button type="button" className="ws-home-primary" onClick={createNote}>
              <Plus className="h-3.5 w-3.5" />
              新建笔记
            </button>
          </div>
        </header>

        {/* ---------- 今日速览：时间 / 农历 / 写作节奏 / 节律 ---------- */}
        <OrnamentCard className="ws-glance" compact corners={false} role="group" aria-label="今日速览">
          <span className="ws-glance-item">
            <span className="ws-glance-k">此刻</span>
            <span className="ws-glance-v">{nowTimeHM}</span>
          </span>
          <span className="ws-glance-item">
            <span className="ws-glance-k">农历</span>
            <span className="ws-glance-v">{lunarGlanceValue}</span>
          </span>
          <span className="ws-glance-item">
            <span className="ws-glance-k">写作</span>
            <span className="ws-glance-v">{weekCount ? `近 7 天动过 ${weekCount} 篇` : '近 7 天还没动笔'}</span>
          </span>
          <span className="ws-glance-item">
            <span className="ws-glance-k">节律</span>
            <span className="ws-glance-v">{runningTasks ? `${runningTasks} 条运行中` : '暂无运行中'}</span>
          </span>
        </OrnamentCard>

        {/* ---------- 四张状态卡：拉伸成一条状态带，撑住第一屏 ---------- */}
        <section className="ws-status-grid" aria-label="工作区状态">
          <button type="button" className="ws-status-card us-card us-card-compact" onClick={() => onOpenTool('ai-chat')}>
            <span className="us-corner us-c-tl" aria-hidden="true" />
            <span className="us-corner us-c-tr" aria-hidden="true" />
            <span className="us-corner us-c-bl" aria-hidden="true" />
            <span className="us-corner us-c-br" aria-hidden="true" />
            <span className="ws-status-icon tone-indigo"><MessageSquare /></span>
            <span className="ws-status-label">智聊助手</span>
            <span className="ws-status-value">随时续接上一段会话</span>
          </button>

          <button type="button" className="ws-status-card us-card us-card-compact" onClick={() => onOpenTool('network-proxy')}>
            <span className="us-corner us-c-tl" aria-hidden="true" />
            <span className="us-corner us-c-tr" aria-hidden="true" />
            <span className="us-corner us-c-bl" aria-hidden="true" />
            <span className="us-corner us-c-br" aria-hidden="true" />
            <span className="ws-status-icon tone-jade"><ShieldCheck /></span>
            <span className="ws-status-label">网络代理</span>
            <span className="ws-status-value">查看连接与分流规则</span>
          </button>

          <button type="button" className="ws-status-card us-card us-card-compact" onClick={() => onOpenTool('text-translate')}>
            <span className="us-corner us-c-tl" aria-hidden="true" />
            <span className="us-corner us-c-tr" aria-hidden="true" />
            <span className="us-corner us-c-bl" aria-hidden="true" />
            <span className="us-corner us-c-br" aria-hidden="true" />
            <span className="ws-status-icon tone-indigo"><Languages /></span>
            <span className="ws-status-label">文本翻译</span>
            <span className="ws-status-value">实时双向</span>
          </button>

          <button type="button" className="ws-status-card us-card us-card-compact" onClick={() => onOpenTool('calendar')}>
            <span className="us-corner us-c-tl" aria-hidden="true" />
            <span className="us-corner us-c-tr" aria-hidden="true" />
            <span className="us-corner us-c-bl" aria-hidden="true" />
            <span className="us-corner us-c-br" aria-hidden="true" />
            <span className="ws-status-icon tone-ochre"><CalendarDays /></span>
            <span className="ws-status-label">今日日历</span>
            {/* 说清楚「还有几件没做」：只报「2 完成」会让人以为今天清完了，反而漏掉剩下的 */}
            <span className="ws-status-value">
              {todayEvents.length
                ? `${todayEvents.length - doneToday} 项待办 · ${doneToday} 完成${overdueToday ? ` · ${overdueToday} 已过点` : ''}`
                : '今天没有安排'}
            </span>
          </button>
        </section>

        <div className="ws-body">
          {/* ---------- 今天的安排 ---------- */}
          <OrnamentCard className="ws-panel" cap="blue" aria-labelledby="wsAgendaTitle">
            <div className="ws-panel-head">
              <h2 id="wsAgendaTitle">今天的安排</h2>
              <button type="button" className="ws-link" onClick={() => onOpenTool('calendar')}>
                打开日历 <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            {todayEvents.length ? (
              <ul className="ws-agenda-list ws-panel-list">
                {todayEvents.map((ev) => (
                  <li key={ev.id}>
                    <button
                      type="button"
                      className={`ws-agenda-row${ev.done ? ' is-done' : ''}${!ev.done && ev.time < nowTimeHM ? ' is-late' : ''}`}
                      onClick={() => onOpenTool('calendar')}
                    >
                      <span className="ws-agenda-time">{ev.time}</span>
                      <span className={`ws-agenda-title${ev.done ? ' is-done' : ''}`}>{ev.title}</span>
                      <span className="ws-agenda-flag">
                        {ev.done ? '已完成' : ev.time < nowTimeHM ? '已过点' : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="ws-empty ws-empty--card">
                <CalendarDays className="h-5 w-5 text-faint/70" />
                <p>今天空着，暂时没有待办日程</p>
                <button
                  type="button"
                  className="ws-empty-cta"
                  onClick={() => onOpenTool('calendar')}
                >
                  去日历记一项
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}

            <div className="ws-panel-foot ws-panel-foot--split">
              <span className="inline-flex items-center gap-1">
                <Timer className="h-3 w-3" />
                {runningTasks ? `${runningTasks} 条定时节律运行中` : '没有运行中的定时节律'}
              </span>
              <span className="text-faint">{city.name.replace(/市$/, '')}</span>
            </div>
          </OrnamentCard>

          {/* ---------- 最近编辑的笔记 ---------- */}
          <OrnamentCard className="ws-panel" cap="mint" aria-labelledby="wsNotesTitle">
            <div className="ws-panel-head">
              <h2 id="wsNotesTitle">最近编辑的笔记</h2>
              <button type="button" className="ws-link" onClick={() => onOpenTool('markdown-notes')}>
                查看全部 <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            {!ready ? (
              <p className="ws-empty">正在读取本地笔记…</p>
            ) : recentNotes.length ? (
              <ul className="ws-note-list ws-panel-list">
                {recentNotes.map((note) => {
                  const excerpt = excerptOf(note.content, 160)
                  return (
                    <li key={note.id}>
                      <button type="button" className="ws-note-row" onClick={() => openNote(note)}>
                        <span className="ws-note-main">
                          <span className="ws-note-title">
                            {note.bookmarked && <Bookmark className="h-3 w-3 shrink-0 text-cobalt" />}
                            {note.title || '未命名笔记'}
                          </span>
                          {excerpt && <span className="ws-note-excerpt">{excerpt}</span>}
                        </span>
                        <span className="ws-note-time">{relativeDay(note.updatedAt, now)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="py-2">
                <BreathingEmptyState
                  compact
                  title="还没有笔记，第一行字随便写"
                  hint="新建一篇，代码、片段和想法都能随手记下"
                  action={
                    <button type="button" className="ws-empty-cta" onClick={createNote}>
                      <Plus className="h-3 w-3" /> 新建第一篇
                    </button>
                  }
                />
              </div>
            )}

            <p className="ws-panel-foot">共 {aliveCount} 篇存放在本机</p>
          </OrnamentCard>
        </div>
      </div>
    </div>
    </UnifiedStageShell>
  )
}
