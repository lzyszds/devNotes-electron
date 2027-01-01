import { platform } from '../../../platform'
import { UnifiedStageShell } from '@/components/ui/unified'
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Wind,
  Droplets,
  Clock,
  MapPin,
  ChevronDown,
  Bell,
  RefreshCw,
  Briefcase,
  Compass,
  Plus,
  Check,
  Trash2,
  Monitor,
  Heart,
  FileText,
  Coins,
  Cake,
  Star,
  Leaf,
  Timer,
  Play,
  Pause,
  RotateCcw,
  Search,
  Sun,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Moon,
  ArrowRight,
  Grid2x2,
  Columns3,
  Rows3,
  List,
  Pencil,
  ShieldCheck,
} from 'lucide-react'
import {
  useCalendarStore,
  type CalendarEventItem,
  type EventCategory,
  type EventIconType,
  type TimedTaskAction,
  type TimedTaskItem,
  type TimedTaskNotifyMode,
} from '../../../store/calendarStore'
import { runTimedTaskNow } from '../../../hooks/useAppReminderRunner'
import { usePageVisible } from '../../../hooks/usePageVisible'
import { useToolDirty } from '../../../utils/toolDirtyBus'
import {
  formatDateKey,
  parseDateKey,
  getLunarDayDetail,
  getDayWorkStatus,
  getIsoWeek,
  getNextSolarTerm,
  isWeekSingleRest,
  getMondayOfWeek,
  findAuspiciousDays,
  AUSPICIOUS_TOPICS,
  CN_MONTH_NUMBERS,
  STATUTORY_SCHEDULE,
  type LunarDayDetail,
} from '../../../utils/lunarCalendar'
import { useToast } from '../../ui/Toast'
import { useContextMenu, type ContextMenuItem } from '../../ui/ContextMenu'
import { Button, Checkbox, ConfirmDialog, Input, Segmented, Switch } from '../../ui'
import AppDialog from '../../ui/AppDialog'
import { DatePicker, TimePicker } from '../../ui/DatePicker'

/*
 * 日历 · 时间面板（设计稿：design/calendar-redesign.html）
 *
 * 整页是「一张玻璃瓷片 + 右栏一列浮层卡」：月格是没有表格线的悬浮瓷片，
 * 今天一块淡靛蓝渐变、选中的那块挂靛蓝光环；周序号退成左缘刻码。
 * 整圆只给按钮和状态小标，导航与列表行仍是 10px 圆角 —— 和全站圆角标尺一致。
 *
 * 「日期怎么算」和「长什么样」分开：前缀是纯函数（农历、工作周期、天气映射、
 * 时间轴布局），后面才是渲染组件。
 */

type CalendarViewMode = 'month' | 'week' | 'day'

/*
 * 右栏（当日简报）的三档布局，按「日历页自身的宽度」切换，而不是窗口宽度 ——
 * 窄导航模式下应用侧边栏只占 56px，同一窗口宽度下日历能多拿两百多像素。
 *
 *   wide   ≥1180  完整五张卡片常驻右侧
 *   narrow 960–1179 右栏收成 300px 的窄条摘要：日期 + 天气 + 这一天事项，黄历/节律/工作安排
 *         挪进下面那排区块（见 DayRailExtraSections）。用户反馈「右侧设计不好」就是指这档：
 *         原先 960 以下整栏掉到日历底下，必须先滚完一个月再翻到当天，窗口没全屏时很难受
 *   hidden <960   窄条也放不下（再挤月历格子就只剩两三个字宽），右栏收起，由顶部一颗按钮展开成浮层
 *
 * 960 这条线是「8 格 × 约 60px + 间隙 + 内边距」实测出来的：再窄，事件标题就只剩碎片。
 */
type RailMode = 'wide' | 'narrow' | 'hidden'

function useRailMode() {
  const [mode, setMode] = useState<RailMode>('wide')
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1180px)')
    const narrow = window.matchMedia('(min-width: 960px)')
    const sync = () => setMode(wide.matches ? 'wide' : narrow.matches ? 'narrow' : 'hidden')
    sync()
    wide.addEventListener('change', sync)
    narrow.addEventListener('change', sync)
    return () => {
      wide.removeEventListener('change', sync)
      narrow.removeEventListener('change', sync)
    }
  }, [])
  return mode
}

const WEEK_LABEL_CN = ['一', '二', '三', '四', '五', '六', '日']

/* 周视图 / 时间轴按「一小时 46px」固定高度，18 小时 = 828px 的刻度板 */
const TIMELINE_HOUR_PX = 46

/* ---------------- 分类色标 ---------------- */

const CATEGORY_ORDER: EventCategory[] = ['work', 'life', 'important', 'reminder']

interface CategoryMeta {
  label: string
  /** 分类色本身：小圆点、左侧竖条、周/日视图的 `--cat` */
  css: string
  /** 分类色 8% 淡底：周视图卡片与时间轴事项块的底色 */
  wash: string
}

const CATEGORY_META: Record<EventCategory, CategoryMeta> = {
  work: { label: '工作', css: 'var(--cf-cat-work)', wash: 'var(--cf-accent-wash)' },
  life: { label: '生活', css: 'var(--cf-cat-life)', wash: 'var(--cf-jade-wash)' },
  important: { label: '重要', css: 'var(--cf-cat-important)', wash: 'var(--cf-danger-wash)' },
  reminder: { label: '提醒', css: 'var(--cf-cat-reminder)', wash: 'var(--cf-plum-wash)' },
}

const ICON_OPTIONS: { id: EventIconType; label: string }[] = [
  { id: 'file', label: '文档' },
  { id: 'monitor', label: '演示' },
  { id: 'heart', label: '健康' },
  { id: 'clock', label: '定时' },
  { id: 'check', label: '打卡' },
  { id: 'cake', label: '生日' },
  { id: 'coin', label: '财务' },
  { id: 'bell', label: '提醒' },
  { id: 'star', label: '重要' },
]

const REPEAT_LABEL: Record<'none' | 'daily' | 'workdays', string> = {
  none: '单次',
  daily: '每天',
  workdays: '上班日',
}

const NOTIFY_LABEL: Record<TimedTaskNotifyMode, string> = {
  both: '应用 + 系统',
  system: '仅系统',
  'in-app': '仅应用',
}

function EventIcon({ type, className = 'w-3 h-3 shrink-0' }: { type: EventIconType; className?: string }) {
  switch (type) {
    case 'monitor':
      return <Monitor className={className} />
    case 'heart':
      return <Heart className={className} />
    case 'clock':
      return <Clock className={className} />
    case 'file':
      return <FileText className={className} />
    case 'coin':
      return <Coins className={className} />
    case 'check':
      return <Check className={className} />
    case 'cake':
      return <Cake className={className} />
    case 'star':
      return <Star className={className} />
    default:
      return <Bell className={className} />
  }
}

/* ---------------- 天气 ---------------- */

/** 天气码 → 文案与图标族（WMO 575 代码段） */
function weatherInfo(code: number, isNight = false) {
  if (isNight && code <= 2) return { label: '晴夜', kind: 'night' as const }
  if (code === 0) return { label: '晴', kind: 'sun' as const }
  if (code <= 2) return { label: '多云', kind: 'partly' as const }
  if (code === 3) return { label: '阴', kind: 'cloud' as const }
  if (code >= 51 && code <= 67) return { label: '小雨', kind: 'rain' as const }
  if (code >= 71 && code <= 86) return { label: '雨雪', kind: 'snow' as const }
  if (code >= 95) return { label: '雷雨', kind: 'storm' as const }
  return { label: '多云', kind: 'partly' as const }
}

function WeatherGlyph({ code, isNight, size = 16, className = '' }: { code: number; isNight?: boolean; size?: number; className?: string }) {
  const kind = weatherInfo(code, isNight).kind
  const s = { width: size, height: size }
  switch (kind) {
    case 'night':
      return <Moon style={s} className={`${className} text-cobalt fill-cobalt`} />
    case 'sun':
      return <Sun style={s} className={`${className} text-ochre fill-ochre`} />
    case 'partly':
      return (
        <span className={`relative inline-flex ${className}`} style={s}>
          <Sun style={{ width: size * 0.72, height: size * 0.72 }} className="absolute -top-0.5 -left-0.5 text-ochre fill-ochre" />
          <Cloud style={{ width: size * 0.84, height: size * 0.84 }} className="relative translate-x-0.5 translate-y-0.5 text-cobalt fill-cobalt" />
        </span>
      )
    case 'rain':
      return <CloudRain style={s} className={`${className} text-cobalt`} />
    case 'snow':
      return <CloudSnow style={s} className={`${className} text-cobalt`} />
    case 'storm':
      return <CloudLightning style={s} className={`${className} text-plum fill-plum`} />
    default:
      return <Cloud style={s} className={`${className} text-ink-muted`} />
  }
}

/** 某一天的天气摘要（来自 14 日预报）；没有预报就返回 null，不要编假数据 */
function dailyWeatherOf(weather: CalendarDetailedWeatherResult | null, dateKey: string) {
  const daily = weather?.daily?.[dateKey]
  if (!daily) return null
  return {
    hi: daily.tempMax,
    lo: daily.tempMin,
    rain: daily.precipProb,
    code: daily.weatherCode,
    label: weatherInfo(daily.weatherCode).label,
  }
}

/* ---------------- 工作周期 ---------------- */

type WorkSchedule = {
  mode: 'big-small' | 'standard-Weekend'
  anchorMondayKey: string
  anchorIsSingleRest: boolean
  standardSubMode: 'double' | 'single'
}

/**
 * 工作日信息：法定调休表优先，之后才是大小周 / 单双休推算。
 * label 只给「周末例外」用：法定补班写「班」、法定放假写「休」，工作日不挂标。
 */
function workInfoOf(date: Date, schedule: WorkSchedule) {
  const key = formatDateKey(date)
  const stat = STATUTORY_SCHEDULE[key]
  const wd = date.getDay()
  if (stat) {
    return {
      isWork: stat.type === 'work',
      weekend: wd === 0 || wd === 6,
      label: stat.type === 'work' ? '班' : '休',
      holiday: stat.type === 'rest' ? stat.label : null,
    }
  }
  const isWork = getDayWorkStatus(date, schedule) === 'work'
  return {
    isWork,
    weekend: wd === 0 || wd === 6,
    label: wd === 6 ? (isWork ? '班' : '') : '',
    holiday: null,
  }
}

function weekRangeSummary(anchorKey: string, schedule: WorkSchedule) {
  const monday = getMondayOfWeek(parseDateKey(anchorKey))
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
    const info = workInfoOf(d, schedule)
    return { date: d, isWork: info.isWork, label: info.label }
  })
  const single = isWeekSingleRest({ targetDate: monday, ...schedule })
  const restCount = days.filter((d) => !d.isWork).length
  const currentSingle = getDayWorkStatus(monday, schedule) === 'work' ? single : !single
  return {
    monday,
    days,
    restCount,
    currentSingle,
    name: schedule.mode === 'big-small' ? (currentSingle ? '小周' : '大周') : currentSingle ? '单休周' : '双休周',
    desc: schedule.mode === 'big-small' ? (currentSingle ? '周六上班' : '周六日双休') : currentSingle ? '仅周日休息' : '周六日双休',
  }
}

function currentWeekSummary(schedule: WorkSchedule) {
  const monday = getMondayOfWeek(new Date())
  const single = isWeekSingleRest({ targetDate: monday, ...schedule })
  return { single, name: schedule.mode === 'big-small' ? (single ? '小周' : '大周') : single ? '单休周' : '双休周' }
}

/* ---------------- 日期工具 ---------------- */

function addDaysKey(key: string, n: number): string {
  const d = parseDateKey(key)
  return formatDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n))
}

function shortMonthDay(key: string) {
  const d = parseDateKey(key)
  return `${d.getMonth() + 1}.${d.getDate()}`
}

/** 农历/节气的简短写法：十二月 → 腊月，冬月 → 冬月 */
function shortLunarMonth(name: string) {
  return name.replace('十一月', '冬月').replace('十二月', '腊月')
}

function yearGanzhi(year: number) {
  return `${getLunarDayDetail(new Date(year, 5, 1)).ganZhiYear}`
}

function termLine(dateKey: string) {
  const t = getNextSolarTerm(dateKey)
  if (!t) return '时令交替'
  if (t.days === 0) return `今日${t.name}`
  if (t.days === 1) return `明日${t.name}`
  return `距${t.name} ${t.days} 天`
}

/** 日期副标题：节日 > 节气 > 初一显示月名 > 农历日 */
function subTextOf(detail: LunarDayDetail) {
  return { text: detail.cellSubText, type: detail.cellSubType }
}

/* ---------------- 月视图网格 ---------------- */

interface MonthDay {
  dateKey: string
  date: Date
  inMonth: boolean
  detail: LunarDayDetail
}

function buildMonthWeeks(cursorDate: Date): { startKey: string; days: MonthDay[] }[] {
  const y = cursorDate.getFullYear()
  const m = cursorDate.getMonth()
  const first = new Date(y, m, 1)
  const offset = (first.getDay() + 6) % 7
  const last = new Date(y, m + 1, 0)
  const tail = 6 - ((last.getDay() + 6) % 7)
  const total = offset + last.getDate() + tail
  const rows = total / 7
  const startDate = new Date(y, m, 1 - offset)
  return Array.from({ length: rows }, (_, r) => {
    const days = Array.from({ length: 7 }, (__, i) => {
      const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + r * 7 + i)
      return {
        dateKey: formatDateKey(d),
        date: d,
        inMonth: d.getMonth() === m && d.getFullYear() === y,
        detail: getLunarDayDetail(d),
      }
    })
    return { startKey: days[0].dateKey, days }
  })
}

/* ---------------- 时间轴布局（日视图） ---------------- */

interface DayLayoutItem {
  event: CalendarEventItem
  startMin: number
  endMin: number
  col: number
  cols: number
}

function minutesOf(time: string) {
  const [h, m] = time.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/**
 * 把一天的事项排成不重叠的列：同一时间段里互相重叠的归为一簇，
 * 簇内按开始时间贪心找第一条空列；没有明确时长（数据模型里没有）时按 30 分钟画。
 */
function layoutDayEvents(list: CalendarEventItem[]): DayLayoutItem[] {
  const items: DayLayoutItem[] = list
    .filter((e) => e.time)
    .map((e) => {
      const startMin = minutesOf(e.time)
      return { event: e, startMin, endMin: Math.min(startMin + 30, 1440), col: 0, cols: 1 }
    })
    .filter((it) => it.endMin > 0)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)

  const clusters: DayLayoutItem[][] = []
  let cur: DayLayoutItem[] = []
  let curEnd = 0
  for (const it of items) {
    if (cur.length && it.startMin >= curEnd) {
      clusters.push(cur)
      cur = []
    }
    cur.push(it)
    curEnd = Math.max(curEnd, it.endMin)
  }
  if (cur.length) clusters.push(cur)

  for (const cluster of clusters) {
    const colEnds: number[] = []
    for (const it of cluster) {
      let placed = false
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= it.startMin) {
          colEnds[c] = it.endMin
          it.col = c
          placed = true
          break
        }
      }
      if (!placed) {
        it.col = colEnds.length
        colEnds.push(it.endMin)
      }
    }
    cluster.forEach((it) => {
      it.cols = colEnds.length
    })
  }
  return items
}

/* ---------------- 弹窗外壳 ---------------- */

/**
 * 日历各弹窗统一走 AppDialog（与设置弹窗同一套几何与顶栏）：
 * eyebrow 收进顶栏说明行，底栏左槽（footerStatus）放破坏性动作、右槽（footerActions）放「取消 / 保存」。
 *
 * 正文内边距照设置弹窗的 settings-scroller 给（20/28px 左右 + 22px 上下）。之前日历这几个弹窗
 * 把内容直接塞进 AppDialog 的滚动区，四边都贴着面板边缘，看着像内容掉进了框里；底栏还靠
 * 一个空 <span/> 把删除键顶到左边，和 AppDialog 本来就有的左右槽位重复了一遍。
 */
function CalDialog({
  open,
  onClose,
  eyebrow,
  title,
  width,
  headExtra,
  footerStatus,
  footerActions,
  children,
}: {
  open: boolean
  onClose: () => void
  eyebrow: string
  title: React.ReactNode
  width?: number
  headExtra?: React.ReactNode
  footerStatus?: React.ReactNode
  footerActions?: React.ReactNode
  children: React.ReactNode
}) {
  /*
   * 日历的 width 原先按 px 卡最大宽度（540/680/720），这里换算成百分比封顶：
   * AppDialog 宽度统一 min(width, 视口 - 2rem)，高度统一跟视口，不再各写各的。
   */
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={eyebrow}
      width={width}
      headerExtra={headExtra}
      footerStatus={footerStatus}
      footerActions={footerActions}
      bodyClassName="px-5 md:px-7 py-[22px]"
    >
      {children}
    </AppDialog>
  )
}

/*
 * 表单标签：字号跟设置弹窗的分组小标题对齐（11px）。
 * 原来日历弹窗里是 10.5px 起步、正文一路压到 8.5px，和设置弹窗的 11~13px 不是一个量级，
 * 同一个应用里两套字阶并排出现才是「难看」的主要来源。
 */
function Field({ label, children, optional }: { label: string; children: React.ReactNode; optional?: boolean }) {
  return (
    <div className="mb-3.5 min-w-0">
      <span className="mb-1.5 block text-[11px] font-semibold tracking-[0.02em] text-ink-muted">
        {label}
        {optional && <span className="ml-1 font-normal text-faint">可选</span>}
      </span>
      {children}
    </div>
  )
}

/*
 * 弹窗里的可选项按钮（分类标记 / 图标 / 城市 / 择吉事项）共用一套外观。
 * 之前每个弹窗各写一串 `bg-white` + `border-[rgba(17,21,28,0.08)]`：写死白底与冷墨边，
 * 换主题（马卡龙）时这些按钮不跟着走，而且和 Input / Button 的 border-line 不是同一条线。
 */
const CHOICE_CLS =
  'border border-line bg-sheet text-ink-2 transition-colors hover:border-line-strong hover:text-ink'
const CHOICE_ACTIVE_CLS =
  'border-cobalt/55 bg-cobalt-wash font-semibold text-cobalt-deep shadow-[inset_0_0_0_1px_rgba(59,91,217,0.35)]'

/** 日期 / 时间选择器的触发键：跟 Input 的 h-8 + 7px 圆角对齐，否则同一行里两个控件一高一矮 */
const PICKER_CLS = 'h-8 rounded-[7px] border-line hover:border-line-strong'

/* ---------------- 主组件 ---------------- */

export default function CalendarTool({ isActive = true }: { isActive?: boolean }) {
  const pageVisible = usePageVisible()
  const { showToast } = useToast()
  const { openContextMenu } = useContextMenu()

  const events = useCalendarStore((s) => s.events)
  const timedTasks = useCalendarStore((s) => s.timedTasks)
  const workSchedule = useCalendarStore((s) => s.workSchedule)
  const cityMode = useCalendarStore((s) => s.cityMode)
  const city = useCalendarStore((s) => s.city)

  const addEvent = useCalendarStore((s) => s.addEvent)
  const updateEvent = useCalendarStore((s) => s.updateEvent)
  const deleteEvent = useCalendarStore((s) => s.deleteEvent)
  const toggleEventDone = useCalendarStore((s) => s.toggleEventDone)

  const addTimedTask = useCalendarStore((s) => s.addTimedTask)
  const updateTimedTask = useCalendarStore((s) => s.updateTimedTask)
  const deleteTimedTask = useCalendarStore((s) => s.deleteTimedTask)
  const toggleTimedTask = useCalendarStore((s) => s.toggleTimedTask)
  const resetIntervalTask = useCalendarStore((s) => s.resetIntervalTask)

  const toggleAnchorWeekRest = useCalendarStore((s) => s.toggleAnchorWeekRest)

  const setCityMode = useCalendarStore((s) => s.setCityMode)
  const setCity = useCalendarStore((s) => s.setCity)

  const todayDate = useMemo(() => new Date(), [])
  const todayKey = useMemo(() => formatDateKey(todayDate), [todayDate])

  const railMode = useRailMode()
  /* 右栏收起（hidden 档）时，顶部按钮把简报展开成浮层；宽/窄两档下这个浮层永远不出现 */
  const [railSheetOpen, setRailSheetOpen] = useState(false)
  useEffect(() => {
    if (railMode !== 'hidden') setRailSheetOpen(false)
  }, [railMode])

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month')
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date())
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => formatDateKey(new Date()))
  /* 分类筛选：默认全亮，点某个分类就只看它；再点一次回到全部 */
  const [categoryFilter, setCategoryFilter] = useState<'all' | EventCategory>('all')

  const [weather, setWeather] = useState<CalendarDetailedWeatherResult | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [locatingAuto, setLocatingAuto] = useState(false)

  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<CalendarEventItem | null>(null)
  const [allEventsModalOpen, setAllEventsModalOpen] = useState(false)
  const [timedTaskModalOpen, setTimedTaskModalOpen] = useState(false)
  const [almanacModalOpen, setAlmanacModalOpen] = useState(false)
  const [cityModalOpen, setCityModalOpen] = useState(false)
  useToolDirty('calendar', eventModalOpen || timedTaskModalOpen || cityModalOpen)

  const [nowTick, setNowTick] = useState<number>(() => Date.now())

  /* 月格实测高度：能塞几行事项由它算，布局完才知道 */
  const [cellWidth, setCellWidth] = useState(0)
  const firstCellRef = useRef<HTMLDivElement | null>(null)

  const refreshWeather = useCallback(
    async (targetCity = city) => {
      setWeatherLoading(true)
      try {
        if (platform.native.calendarFetchWeather) {
          const res = await platform.native.calendarFetchWeather({
            city: targetCity.name,
            lat: targetCity.lat,
            lon: targetCity.lon,
          })
          setWeather(res)
        } else {
          const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${targetCity.lat}&longitude=${targetCity.lon}` +
            `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,uv_index` +
            `&hourly=temperature_2m,weather_code` +
            `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FShanghai&forecast_days=14`
          const resp = await fetch(url)
          const data = await resp.json()
          const now = new Date()
          const dailyMap: CalendarDetailedWeatherResult['daily'] = {}
          const times: string[] = data?.daily?.time || []
          times.forEach((t, idx) => {
            dailyMap[t] = {
              date: t,
              weatherCode: Number(data.daily.weather_code?.[idx] ?? 2),
              weatherText: weatherInfo(Number(data.daily.weather_code?.[idx] ?? 2)).label,
              tempMax: Math.round(Number(data.daily.temperature_2m_max?.[idx] ?? 22)),
              tempMin: Math.round(Number(data.daily.temperature_2m_min?.[idx] ?? 15)),
              precipProb: Math.round(Number(data.daily.precipitation_probability_max?.[idx] ?? 0)),
            }
          })
          const hourTimes: string[] = data?.hourly?.time || []
          const hourly: CalendarHourlyWeatherItem[] = []
          const startIdx = Math.max(0, hourTimes.findIndex((t) => new Date(t).getTime() >= now.getTime()))
          for (let i = 0; i < 6; i++) {
            const idx = startIdx + i * 3
            if (idx >= hourTimes.length) break
            const h = new Date(hourTimes[idx])
            hourly.push({
              time: hourTimes[idx],
              hourLabel: i === 0 ? '现在' : `${h.getHours()}时`,
              temp: Math.round(Number(data.hourly.temperature_2m?.[idx] ?? 0)),
              weatherCode: Number(data.hourly.weather_code?.[idx] ?? 2),
              weatherText: weatherInfo(Number(data.hourly.weather_code?.[idx] ?? 2)).label,
              isNight: h.getHours() < 6 || h.getHours() >= 19,
            })
          }
          const curCode = Number(data?.current?.weather_code ?? 2)
          setWeather({
            ok: true,
            city: targetCity.name,
            updatedAt: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
            current: {
              temp: Math.round(Number(data?.current?.temperature_2m ?? 0)),
              feelsLike: Math.round(Number(data?.current?.apparent_temperature ?? 0)),
              weatherCode: curCode,
              weatherText: weatherInfo(curCode).label,
              precipProb: Math.round(Number(data?.current?.precipitation_probability ?? 0)),
              windDirection: '',
              windSpeed: Math.round(Number(data?.current?.wind_speed_10m ?? 0)),
              humidity: Math.round(Number(data?.current?.relative_humidity_2m ?? 0)),
              aqi: 0,
              aqiLevel: '',
              uvIndex: Math.round(Number(data?.current?.uv_index ?? 0)),
              pressure: 0,
              visibilityKm: 0,
            },
            hourly,
            daily: dailyMap,
          })
        }
      } catch {
        /* 天气拿不到就保持空态，右栏会显示“—”，不编假数据 */
      } finally {
        setWeatherLoading(false)
      }
    },
    [city]
  )

  const triggerAutoLocate = useCallback(
    async (silent = false) => {
      setLocatingAuto(true)
      try {
        if (platform.native.calendarLocateAuto) {
          const geo = await platform.native.calendarLocateAuto()
          const nextCity = {
            name: geo.city,
            province: geo.province,
            lat: geo.lat,
            lon: geo.lon,
            via: geo.via,
            ip: geo.ip,
            dnsServer: geo.dnsServer,
            isp: geo.isp,
          }
          setCity(nextCity)
          setCityMode('auto')
          await refreshWeather(nextCity)
          if (!silent) {
            showToast(` 已通过 ${geo.via} 定位到：${geo.city}${geo.ip ? ` (${geo.ip})` : ''}`, 'default')
          }
        } else {
          await refreshWeather(city)
        }
      } catch {
        await refreshWeather(city)
      } finally {
        setLocatingAuto(false)
      }
    },
    [city, refreshWeather, setCity, setCityMode, showToast]
  )

  useEffect(() => {
    if (cityMode === 'auto') {
      void triggerAutoLocate(true)
    } else {
      void refreshWeather(city)
    }
    // 只在挂载时定位一次；之后城市变化由选择城市的回调自己刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /*
   * 秒表驱动倒计时/时钟。Keep-Alive 下组件切走仍挂着，这个 3k 行大组件每秒整树
   * 重渲染代价很大 —— 非当前页或窗口不可见时停表，回来的那一刻立刻对一次时。
   */
  useEffect(() => {
    if (!isActive || !pageVisible) return
    setNowTick(Date.now())
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isActive, pageVisible])

  /* ---------------- 派生数据 ---------------- */

  const cursorYear = cursorDate.getFullYear()
  const cursorMonth = cursorDate.getMonth()
  const monthWeeks = useMemo(() => buildMonthWeeks(cursorDate), [cursorYear, cursorMonth]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedDateObj = useMemo(() => parseDateKey(selectedDateKey), [selectedDateKey])
  const selectedLunar = useMemo(() => getLunarDayDetail(selectedDateObj), [selectedDateObj])

  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEventItem[]> = {}
    for (const ev of events) {
      if (!map[ev.dateKey]) map[ev.dateKey] = []
      map[ev.dateKey].push(ev)
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title))
    }
    return map
  }, [events])

  const filterEvents = useCallback(
    (list: CalendarEventItem[]) => (categoryFilter === 'all' ? list : list.filter((e) => e.category === categoryFilter)),
    [categoryFilter]
  )

  /* 月标题/周标题：跟随视图取游标 */
  const focusDate = parseDateKey(selectedDateKey)
  const headerInfo = useMemo(() => {
    if (viewMode === 'month') {
      const lunar = getLunarDayDetail(new Date(cursorYear, cursorMonth, 1))
      const monthKey = formatDateKey(new Date(cursorYear, cursorMonth, 1))
      const monthCount = events.filter((e) => {
        const d = parseDateKey(e.dateKey)
        return d.getFullYear() === cursorYear && d.getMonth() === cursorMonth
      }).length
      return {
        title: `${CN_MONTH_NUMBERS[cursorMonth]}月`,
        seal: shortLunarMonth(lunar.lunarMonthText),
        eyebrow: `${cursorYear} · ${yearGanzhi(cursorYear)} · 第 ${getIsoWeek(new Date(cursorYear, cursorMonth, 1))} 周`,
        sub: `${termLine(monthKey)} · 本月 ${monthCount} 项日程`,
      }
    }
    if (viewMode === 'week') {
      const monday = getMondayOfWeek(focusDate)
      const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
      const ws = currentWeekSummary(workSchedule)
      const count = Array.from({ length: 7 }, (_, i) => eventsByDate[formatDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i))]?.length ?? 0).reduce((a, b) => a + b, 0)
      // 一周跨月时「第几周」按周四（ISO 规则）结算，而不是按选中的那一天
      const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3)
      const weekNo = getIsoWeek(thursday)
      return {
        title: `第 ${weekNo} 周`,
        seal: shortLunarMonth(selectedLunar.lunarMonthText),
        eyebrow: `${monday.getFullYear()} · ${yearGanzhi(monday.getFullYear())} · 第 ${weekNo} 周`,
        sub: `${shortMonthDay(formatDateKey(monday))} – ${shortMonthDay(formatDateKey(sunday))} · ${ws.name} · ${count} 项日程`,
      }
    }
    return {
      title: `${focusDate.getMonth() + 1}月${focusDate.getDate()}日`,
      seal: shortLunarMonth(selectedLunar.lunarMonthText),
      eyebrow: `${focusDate.getFullYear()} · ${yearGanzhi(focusDate.getFullYear())} · 第 ${getIsoWeek(focusDate)} 周`,
      sub: `农历${selectedLunar.lunarFullText} · ${selectedLunar.weekdayCN} · ${termLine(selectedDateKey)}`,
    }
  }, [viewMode, cursorYear, cursorMonth, focusDate, selectedLunar, selectedDateKey, events, eventsByDate, workSchedule])

  /* 分类计数：月视图按「本月出现的日程条数」，其他视图按当前窗口 */
  const categoryCounts = useMemo(() => {
    const count = (cat: 'all' | EventCategory, list: CalendarEventItem[]) =>
      cat === 'all' ? list.length : list.filter((e) => e.category === cat).length
    if (viewMode === 'month') {
      const inMonth = events.filter((e) => {
        const d = parseDateKey(e.dateKey)
        return d.getFullYear() === cursorYear && d.getMonth() === cursorMonth
      })
      return {
        all: inMonth.length,
        work: count('work', inMonth),
        life: count('life', inMonth),
        important: count('important', inMonth),
        reminder: count('reminder', inMonth),
      }
    }
    const windowKeys =
      viewMode === 'week'
        ? Array.from({ length: 7 }, (_, i) => formatDateKey(new Date(getMondayOfWeek(focusDate).getFullYear(), getMondayOfWeek(focusDate).getMonth(), getMondayOfWeek(focusDate).getDate() + i)))
        : [selectedDateKey]
    const inWindow = events.filter((e) => windowKeys.includes(e.dateKey))
    return {
      all: inWindow.length,
      work: count('work', inWindow),
      life: count('life', inWindow),
      important: count('important', inWindow),
      reminder: count('reminder', inWindow),
    }
  }, [events, viewMode, cursorYear, cursorMonth, focusDate, selectedDateKey])

  const activeDayEvents = useMemo(
    () => filterEvents(eventsByDate[selectedDateKey] ?? []),
    [eventsByDate, selectedDateKey, filterEvents]
  )

  const activeIntervalTask = useMemo(
    () => timedTasks.find((t) => t.enabled && t.mode === 'interval'),
    [timedTasks]
  )
  const intervalCountdownText = useMemo(() => {
    if (!activeIntervalTask?.nextFireAt) return null
    const remainSec = Math.max(0, Math.floor((activeIntervalTask.nextFireAt - nowTick) / 1000))
    return `${String(Math.floor(remainSec / 60)).padStart(2, '0')}:${String(remainSec % 60).padStart(2, '0')}`
  }, [activeIntervalTask, nowTick])

  const selectedWeather = dailyWeatherOf(weather, selectedDateKey)
  const selectedWork = workInfoOf(selectedDateObj, workSchedule)
  const timelineLayout = useMemo(() => layoutDayEvents(activeDayEvents), [activeDayEvents])

  /* ---------------- 行为 ---------------- */

  const stepPeriod = (dir: -1 | 1) => {
    if (viewMode === 'month') {
      setCursorDate(new Date(cursorYear, cursorMonth + dir, 1))
      return
    }
    const jump = viewMode === 'week' ? 7 * dir : dir
    const next = addDaysKey(selectedDateKey, jump)
    setCursorDate(parseDateKey(next))
    setSelectedDateKey(next)
  }

  const goToday = () => {
    const now = new Date()
    setCursorDate(now)
    setSelectedDateKey(formatDateKey(now))
  }

  const selectDate = (dateKey: string) => {
    setSelectedDateKey(dateKey)
    const d = parseDateKey(dateKey)
    if (d.getFullYear() !== cursorYear || d.getMonth() !== cursorMonth) {
      setCursorDate(new Date(d.getFullYear(), d.getMonth(), 1))
    }
  }

  const openAddEventForDate = (dateKey = selectedDateKey) => {
    setSelectedDateKey(dateKey)
    setEditingEvent(null)
    setEventModalOpen(true)
  }

  const openEditEvent = (ev: CalendarEventItem) => {
    setEditingEvent(ev)
    setEventModalOpen(true)
  }

  const setViewAndKeepFocus = (mode: CalendarViewMode) => {
    setViewMode(mode)
    if (mode !== 'month') {
      const d = parseDateKey(selectedDateKey)
      setCursorDate(new Date(d.getFullYear(), d.getMonth(), 1))
    }
  }

  const timeLabel = viewMode === 'month' ? '月' : viewMode === 'week' ? '周' : '日'

  /* ---------------- 右栏要用的公共数据 ---------------- */

  const railProps = {
    selectedDateKey,
    todayKey,
    lunar: selectedLunar,
    weather,
    weatherLoading,
    cityName: city.name,
    events: activeDayEvents,
    timedTasks,
    nowTick,
    workSchedule,
    weekLabel: workSchedule.mode === 'big-small' ? '大小周' : '单双休',
    onOpenCity: () => setCityModalOpen(true),
    onOpenAllEvents: () => setAllEventsModalOpen(true),
    onOpenTasks: () => setTimedTaskModalOpen(true),
    onOpenAlmanac: () => setAlmanacModalOpen(true),
    onAdd: () => openAddEventForDate(selectedDateKey),
    onSelect: selectDate,
    onEdit: openEditEvent,
    onToggleDone: toggleEventDone,
    onFlipWork: toggleAnchorWeekRest,
  }

  /*
   * 日期格的右键菜单：把「选中 / 新增 / 从今天起跳到这天」放到右键里，格子上就不用再摆按钮。
   * 右键是桌面端习惯；触屏设备右键不可用，但格子的单击与双击仍然覆盖同样的三件事。
   */
  const cellMenu = (dateKey: string): ContextMenuItem[] => {
    const isTodayCell = dateKey === todayKey
    return [
      { id: 'select', label: '查看这一天', onSelect: () => selectDate(dateKey) },
      { id: 'add', label: '新建事项', shortcut: '双击', onSelect: () => openAddEventForDate(dateKey) },
      {
        id: 'all-events',
        label: '查看全部事项',
        onSelect: () => {
          setSelectedDateKey(dateKey)
          setAllEventsModalOpen(true)
        },
      },
      { id: 'sep', separator: true },
      { id: 'today', label: '回到今天', disabled: isTodayCell, onSelect: goToday },
    ]
  }
  const openCellMenu = (e: React.MouseEvent, dateKey: string) => {
    selectDate(dateKey)
    openContextMenu(e, cellMenu(dateKey))
  }

  /*
   * 窄条右栏只放「日期 + 这一天」，天气并进日期行，节律/工作安排/黄历挪到日历下方。
   * 这几块包在同一个 fragment 里：React key 挂在子元素上，两处渲染点各自给出不同的 key 前缀。
   */
  const extraSections = <DayRailExtraSections {...railProps} prefix="extra" />

  /*
   * 收起档的「当日简报」现在是一个真弹窗（AppDialog），从它里面再开别的弹窗要先把自己关掉：
   * 两层模态叠着时 Esc 只关最上面那层，焦点收拢与背景锁也会互相打架。
   */
  const railSheetProps = {
    ...railProps,
    onOpenCity: () => {
      setRailSheetOpen(false)
      railProps.onOpenCity()
    },
    onOpenAllEvents: () => {
      setRailSheetOpen(false)
      railProps.onOpenAllEvents()
    },
    onOpenTasks: () => {
      setRailSheetOpen(false)
      railProps.onOpenTasks()
    },
    onOpenAlmanac: () => {
      setRailSheetOpen(false)
      railProps.onOpenAlmanac()
    },
    onAdd: () => {
      setRailSheetOpen(false)
      railProps.onAdd()
    },
    onEdit: (ev: CalendarEventItem) => {
      setRailSheetOpen(false)
      railProps.onEdit(ev)
    },
  }
  const extraSectionsInSheet = <DayRailExtraSections {...railSheetProps} prefix="extra" />

  return (
    <UnifiedStageShell showGrid intensity="none" className="h-full w-full">
    <div
      className="cal-root relative flex h-full w-full flex-col gap-3 overflow-hidden text-ink select-none"
      data-rail-mode={railMode}
    >
      <div className="cal-box flex min-h-0 w-full flex-1 flex-row">
        {/* ================= 主瓷片：标题 + 筛选 + 视图 ================= */}
        <main className="cal-sheet flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* 标题与视图切换很少同时挤满：容器窄了标题缩字号、按钮换行，不再让长文案被压成一字一列 */}
          <div className="cal-head flex flex-none flex-wrap items-end justify-between gap-x-5 gap-y-2 px-[22px] pt-[18px] pb-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="cal-title">{headerInfo.title}</h1>
                <span className="cal-seal" aria-hidden="true">{headerInfo.seal}</span>
                <div className="ml-0.5 inline-flex items-center gap-px" role="group" aria-label="切换时间">
                  <button type="button" onClick={() => stepPeriod(-1)} className="cal-icon-btn" title={`上一${timeLabel}`} aria-label={`上一${timeLabel}`}>
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <Button variant="outline" size="xs" onClick={goToday} className="h-7 rounded-full px-2.5 text-[11.5px]">
                    今天
                  </Button>
                  <button type="button" onClick={() => stepPeriod(1)} className="cal-icon-btn" title={`下一${timeLabel}`} aria-label={`下一${timeLabel}`}>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {/* 副标题只留真正有用的部分（本周/已览信息 + 本月日程数）；
                「2026 · 丙午 · 第 N 周」跟标题里的月份重复，窄窗口下直接省掉，省出一行高度给月格 */}
              <p className="cal-sub mt-1.5">
                <span className="cal-sub-eyebrow">{headerInfo.eyebrow} · </span>
                {headerInfo.sub}
              </p>
            </div>

            <div className="cal-head-actions flex flex-none items-center justify-end gap-2.5 pb-0.5">
              <div className="cal-segmented" role="group" aria-label="日历视图">
                {([
                  { id: 'month', label: '月', Icon: Grid2x2 },
                  { id: 'week', label: '周', Icon: Columns3 },
                  { id: 'day', label: '日', Icon: Rows3 },
                ] as const).map(({ id, label, Icon }) => (
                  <button key={id} type="button" aria-pressed={viewMode === id} onClick={() => setViewAndKeepFocus(id)} title={`${label}视图`}>
                    <Icon className="h-[13px] w-[13px]" />
                    {label}
                  </button>
                ))}
              </div>
              {railMode === 'hidden' && (
                <Button
                  variant="outline"
                  onClick={() => setRailSheetOpen(true)}
                  aria-haspopup="dialog"
                  className="h-[34px] flex-none rounded-full px-3 text-xs"
                  title="展开当日简报"
                >
                  <FileText className="h-3.5 w-3.5" />
                  简报
                  {activeDayEvents.length > 0 && (
                    <span className="cal-brief-count">{activeDayEvents.length}</span>
                  )}
                </Button>
              )}
              <Button onClick={() => openAddEventForDate(selectedDateKey)} className="h-[34px] flex-none rounded-full px-3.5 text-xs">
                <Plus />
                记事项
              </Button>
            </div>
          </div>

          {/* 工具行：分类筛选和定时提醒共用一行；窄了自动换行，但各自保持完整的胶囊，不被压扁 */}
          <div className="cal-toolbar flex flex-none flex-wrap items-center justify-between gap-2 px-[22px] pb-2.5">
            <div className="cal-filter-row min-w-0" role="group" aria-label="按分类筛选">
              <button
                type="button"
                className="cal-filter-btn"
                aria-pressed={categoryFilter === 'all'}
                onClick={() => setCategoryFilter('all')}
              >
                <span className="cal-filter-dot" style={{ background: 'var(--cf-ink)' }} />
                全部
                <span className="cal-filter-count">{categoryCounts.all}</span>
              </button>
              {CATEGORY_ORDER.map((cat) => {
                const meta = CATEGORY_META[cat]
                const active = categoryFilter === cat
                return (
                  <button
                    key={cat}
                    type="button"
                    className="cal-filter-btn"
                    aria-pressed={active}
                    title={active ? '再点一次取消筛选' : `只看${meta.label}`}
                    onClick={() => setCategoryFilter(active ? 'all' : cat)}
                  >
                    <span className="cal-filter-dot" style={{ background: meta.css }} />
                    {meta.label}
                    <span className="cal-filter-count">{categoryCounts[cat]}</span>
                  </button>
                )
              })}
            </div>
            <div className="flex flex-none items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => setTimedTaskModalOpen(true)} title="打开定时节律" className="cal-countdown-btn h-7 rounded-full px-2.5 text-[11px]">
                <Timer className="h-3.5 w-3.5 text-jade" />
                <span>
                  {activeIntervalTask
                    ? `${activeIntervalTask.title} ${intervalCountdownText ?? `${activeIntervalTask.intervalMinutes}m`}`
                    : '定时提醒'}
                </span>
              </Button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col">
            {viewMode === 'month' && (
              <MonthView
                weeks={monthWeeks}
                todayKey={todayKey}
                selectedDateKey={selectedDateKey}
                eventsByDate={eventsByDate}
                filterEvents={filterEvents}
                weather={weather}
                workSchedule={workSchedule}
                cellWidth={cellWidth}
                onCellWidth={setCellWidth}
                firstCellRef={firstCellRef}
                onSelect={selectDate}
                onAdd={openAddEventForDate}
                onOpenMenu={openCellMenu}
              />
            )}
            {viewMode === 'week' && (
              <WeekView
                selectedDateKey={selectedDateKey}
                todayKey={todayKey}
                eventsByDate={eventsByDate}
                filterEvents={filterEvents}
                weather={weather}
                workSchedule={workSchedule}
                onSelect={selectDate}
                onEdit={openEditEvent}
                onAdd={openAddEventForDate}
              />
            )}
            {viewMode === 'day' && (
              <DayView
                dateKey={selectedDateKey}
                todayKey={todayKey}
                nowTick={nowTick}
                layout={timelineLayout}
                lunar={selectedLunar}
                work={selectedWork}
                weather={selectedWeather}
                onStep={(dir) => stepPeriod(dir)}
                onToday={goToday}
                onAdd={() => openAddEventForDate(selectedDateKey)}
                onEdit={openEditEvent}
              />
            )}
          </div>

          <div className="flex min-h-[33px] flex-none items-center justify-between gap-3.5 border-t border-line-soft px-[22px] pb-2 pt-1.5 text-[9.5px] text-faint">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-1.5 w-1.5 rounded-full bg-cobalt" />今天
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="cal-flag-work">班</span>周末上班
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--cf-cat-important)' }} />重要
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--cf-cat-reminder)' }} />提醒
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="cal-legend-ring" />选中
              </span>
            </div>
            <span className="hidden whitespace-nowrap lg:inline">点日期选中 · 双击或右键新建事项</span>
          </div>

        </main>

        {/* ================= 右栏：当日简报 + 延伸三块（宽 / 窄条两档均在右栏独立纵向滚动；收起档由顶部「简报」按钮展开） ================= */}
        {railMode === 'wide' && (
          <aside className="cal-rail-scroll" aria-label="当日简报">
            <DayRail variant="wide" {...railProps} />
            {extraSections}
          </aside>
        )}
        {railMode === 'narrow' && (
          <aside className="cal-rail-scroll rail-scroll--narrow cal-rail-narrow" aria-label="当日简报（窄条）">
            <DayRail variant="narrow" {...railProps} />
            {extraSections}
          </aside>
        )}
      </div>

      {/*
        收起档（<960）的「当日简报」浮层。原来是一块裸 div + role="dialog"：没有 Esc、没有焦点收拢、
        不锁背景滚动，关闭键还是另画的一颗胶囊 —— 现在和日历其它弹窗一样走 AppDialog（设置弹窗那套外壳）。
      */}
      <AppDialog
        open={railMode === 'hidden' && railSheetOpen}
        onClose={() => setRailSheetOpen(false)}
        title="当日简报"
        subtitle={`${selectedDateKey} · 农历${selectedLunar.lunarFullText}`}
        width={440}
        footerActions={
          <Button variant="outline" onClick={() => setRailSheetOpen(false)}>
            收起简报
          </Button>
        }
        bodyClassName="px-5 md:px-7 py-[22px]"
      >
        <div className="flex flex-col gap-3">
          <DayRail variant="wide" {...railSheetProps} />
          {extraSectionsInSheet}
        </div>
      </AppDialog>

      {/* ================= 弹窗 ================= */}
      <EventFormModal
        open={eventModalOpen}
        dateKey={selectedDateKey}
        initial={editingEvent}
        onClose={() => setEventModalOpen(false)}
        onSave={(payload) => {
          if (editingEvent) {
            updateEvent(editingEvent.id, payload)
            showToast('已更新日历事项', 'default')
          } else {
            addEvent(payload)
            showToast('已添加日历事项', 'default')
          }
          setEventModalOpen(false)
        }}
        onDelete={
          editingEvent
            ? () => {
              deleteEvent(editingEvent.id)
              showToast('已删除该事项', 'default')
              setEventModalOpen(false)
            }
            : undefined
        }
      />

      <TimedTasksModal
        open={timedTaskModalOpen}
        tasks={timedTasks}
        nowTick={nowTick}
        onClose={() => setTimedTaskModalOpen(false)}
        onToggle={toggleTimedTask}
        onReset={resetIntervalTask}
        onDelete={deleteTimedTask}
        onAdd={addTimedTask}
        onNotifyModeChange={(id, mode) => updateTimedTask(id, { notifyMode: mode })}
        onTestNotify={(task) => {
          void runTimedTaskNow(task, showToast)
        }}
      />

      <CitySelectorModal
        open={cityModalOpen}
        cityMode={cityMode}
        currentCity={city}
        locating={locatingAuto}
        onClose={() => setCityModalOpen(false)}
        onAutoLocate={() => void triggerAutoLocate(false)}
        onSelectManual={(picked) => {
          const next = {
            name: picked.name,
            province: picked.province,
            lat: picked.lat,
            lon: picked.lon,
            via: '手动选择城市',
          }
          setCityMode('manual')
          setCity(next)
          void refreshWeather(next)
          setCityModalOpen(false)
          showToast(`已切换城市为：${picked.name}`, 'default')
        }}
      />

      <AlmanacModal
        open={almanacModalOpen}
        onClose={() => setAlmanacModalOpen(false)}
        selectedDetail={selectedLunar}
        onJumpToDate={(dateKey, topicLabel) => {
          const d = parseDateKey(dateKey)
          setCursorDate(new Date(d.getFullYear(), d.getMonth(), 1))
          setSelectedDateKey(dateKey)
          setAlmanacModalOpen(false)
          if (topicLabel) openAddEventForDate(dateKey)
        }}
      />

      <AllEventsModal
        open={allEventsModalOpen}
        onClose={() => setAllEventsModalOpen(false)}
        events={events}
        onToggleDone={toggleEventDone}
        onEdit={(ev) => {
          setAllEventsModalOpen(false)
          openEditEvent(ev)
        }}
        onDelete={deleteEvent}
        onAdd={() => {
          setAllEventsModalOpen(false)
          openAddEventForDate(selectedDateKey)
        }}
      />
    </div>
    </UnifiedStageShell>
  )
}
/* ============================================================================
 * 月视图：六（或五）行瓷片，左缘一列周序号
 * ============================================================================ */

function MonthView({
  weeks,
  todayKey,
  selectedDateKey,
  eventsByDate,
  filterEvents,
  weather,
  workSchedule,
  cellWidth,
  onCellWidth,
  firstCellRef,
  onSelect,
  onAdd,
  onOpenMenu,
}: {
  weeks: { startKey: string; days: MonthDay[] }[]
  todayKey: string
  selectedDateKey: string
  eventsByDate: Record<string, CalendarEventItem[]>
  filterEvents: (list: CalendarEventItem[]) => CalendarEventItem[]
  weather: CalendarDetailedWeatherResult | null
  workSchedule: WorkSchedule
  cellWidth: number
  onCellWidth: (width: number) => void
  firstCellRef: React.MutableRefObject<HTMLDivElement | null>
  onSelect: (key: string) => void
  onAdd: (key: string) => void
  onOpenMenu: (e: React.MouseEvent, key: string) => void
}) {
  const currentWeekMonday = formatDateKey(getMondayOfWeek(parseDateKey(todayKey)))
  /* 单格宽度照第一格量一次，忽略 4px 内的抖动（右栏收展、滚动条出现都会引起小幅变化） */
  useEffect(() => {
    const el = firstCellRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.getBoundingClientRect().width)
      if (Math.abs(w - cellWidth) > 4) onCellWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [cellWidth, onCellWidth, firstCellRef])
  /*
   * 格子够宽时显示重复日程标记。原先这里还兼作「显示事件标题行 / 退回色点」的开关，
   * 现在事项一律只用色点表达，这个门槛只留给标记用：
   * 窗口没全屏时格子只有 90px 上下，再塞一枚小标记会把日期行挤散。
   */
  const showEvents = cellWidth === 0 || cellWidth >= 84

  return (
    <>
      <div className="cal-weekday-row flex-none" role="row">
        <div aria-hidden="true" />
        {['一', '二', '三', '四', '五', '六', '日'].map((w, i) => (
          <div key={w} className={`cal-weekday${i > 4 ? ' weekend' : ''}`} role="columnheader">
            {w}
          </div>
        ))}
      </div>
      <div className="cal-month-grid flex min-h-0 flex-1 flex-col" role="grid" aria-label="月历">
        {weeks.map((week, wi) => {
          const weekNo = getIsoWeek(parseDateKey(week.startKey))
          const isCurrent = week.startKey === currentWeekMonday
          return (
            <div key={week.startKey} className={`cal-week-row${isCurrent ? ' current-week' : ''}`} role="row">
              <div className="cal-week-no" title={`第 ${weekNo} 周`} aria-hidden="true">
                W{weekNo}
              </div>
              {week.days.map(({ dateKey, date, inMonth, detail }, di) => {
                const isToday = dateKey === todayKey
                const isSelected = dateKey === selectedDateKey
                const list = filterEvents(eventsByDate[dateKey] ?? [])
                const repeated = list.filter((e) => e.repeat && e.repeat !== 'none').length
                const work = workInfoOf(date, workSchedule)
                const wx = dailyWeatherOf(weather, dateKey)
                const sub = subTextOf(detail)
                const wd = date.getDay()
                const cls = ['day-cell']
                /* 事件行收起时把类也摘掉，样式层（含手机端）都以这一个开关为准 */
                if (!showEvents) cls.push('cell--compact')
                if (!inMonth) cls.push('other')
                if (wd === 0 || wd === 6) cls.push('weekend')
                if (isToday) cls.push('today')
                if (isSelected) cls.push('selected')

                return (
                  <div
                    key={dateKey}
                    ref={wi === 0 && di === 0 ? firstCellRef : undefined}
                    role="gridcell"
                    tabIndex={isSelected ? 0 : -1}
                    aria-selected={isSelected}
                    aria-label={`${date.getMonth() + 1}月${date.getDate()}日 ${detail.weekdayCN}，${sub.text}，${list.length} 项日程`}
                    onClick={() => onSelect(dateKey)}
                    onDoubleClick={() => onAdd(dateKey)}
                    onContextMenu={(e) => onOpenMenu(e, dateKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        onAdd(dateKey)
                      } else if (e.key === ' ') {
                        e.preventDefault()
                        onSelect(dateKey)
                      }
                    }}
                    className={`${cls.join(' ')} group`}
                  >
                    <div className="day-head flex min-h-[22px] items-start justify-between gap-1">
                      <span className="day-number flex-none">{date.getDate()}</span>
                      <span className="flex items-center gap-1 pt-px">
                        {repeated > 0 && showEvents && (
                          <span className="cal-flag-repeat" title={`${repeated} 项重复日程，在周/日视图查看`}>
                            <RotateCcw className="h-2 w-2" strokeWidth={1.8} />
                            {repeated}
                          </span>
                        )}
                        {work.label === '班' && <span className="cal-flag-work" title="周末上班">班</span>}
                        {work.holiday && (
                          <span className="cal-flag-rest" title={work.holiday}>
                            休
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="cell-sub flex min-h-[14px] min-w-0 items-center justify-between gap-1.5">
                      <span
                        className={`cal-lunar truncate ${sub.type === 'festival' ? 'festival' : sub.type === 'solarTerm' ? 'term' : ''
                          }`}
                      >
                        {sub.text}
                      </span>
                      {wx && inMonth && (
                        <span className="weather-mini inline-flex flex-none items-center gap-0.5 font-mono text-[9px] tabular-nums text-faint" title={`${wx.label} ${wx.lo}–${wx.hi}°`}>
                          <WeatherGlyph code={wx.code} size={11} className="shrink-0" />
                          <span className="text-ink-2">{wx.hi}°</span>
                        </span>
                      )}
                    </div>
                    {/*
                     * 事项只用分类色点表达数量，不写标题：格子在窗口不全屏时只有 90px 上下，
                     * 标题会被裁成「供应…」这种碎片；全景看日历本来也只需要知道「这天有没有安排、有几件」。
                     * 超过 4 件时只留 4 个点 + 计数，避免点铺满整格。详情走悬停 title 或点开的浮层。
                     */}
                    {list.length > 0 && (
                      <div
                        className="mt-auto flex min-h-[10px] items-center gap-1 overflow-hidden pt-1"
                        title={list.map((ev) => `${ev.time} ${ev.title}`).join('\n')}
                      >
                        <span className="flex flex-none items-center gap-[3px]" aria-hidden="true">
                          {list.slice(0, 4).map((ev) => (
                            <span
                              key={ev.id}
                              className={`cell-dot${ev.done ? ' done' : ''}`}
                              style={{ ['--cat' as string]: CATEGORY_META[ev.category].css }}
                            />
                          ))}
                        </span>
                        <span className="cell-count truncate font-mono text-[9.5px] leading-none tabular-nums text-faint">
                          {list.length > 4 ? `+${list.length}` : `${list.length} 件`}
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ============================================================================
 * 周视图：七块瓷片列，列高跟内容走
 * ============================================================================ */

function WeekView({
  selectedDateKey,
  todayKey,
  eventsByDate,
  filterEvents,
  weather,
  workSchedule,
  onSelect,
  onEdit,
  onAdd,
}: {
  selectedDateKey: string
  todayKey: string
  eventsByDate: Record<string, CalendarEventItem[]>
  filterEvents: (list: CalendarEventItem[]) => CalendarEventItem[]
  weather: CalendarDetailedWeatherResult | null
  workSchedule: WorkSchedule
  onSelect: (key: string) => void
  onEdit: (ev: CalendarEventItem) => void
  onAdd: (key: string) => void
}) {
  const monday = getMondayOfWeek(parseDateKey(selectedDateKey))
  const cols = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
    const key = formatDateKey(d)
    return { key, date: d, detail: getLunarDayDetail(d), work: workInfoOf(d, workSchedule) }
  })

  /* 列高度跟内容走（items-start）：否则空列会被拉满一屏，只剩有内容的列一块长板 */
  return (
    <div className="cal-week-list flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden px-3.5 pb-3.5">
      <div className="cal-week-row-mobile flex flex-none items-start gap-2">
        {cols.map(({ key, date, detail, work }, i) => {
          const list = filterEvents(eventsByDate[key] ?? [])
          const wx = dailyWeatherOf(weather, key)
          const sub = subTextOf(detail)
          const cls = ['week-col']
          if (i > 4) cls.push('weekend')
          if (key === todayKey) cls.push('today')
          if (key === selectedDateKey) cls.push('selected')
          return (
            <section key={key} className={cls.join(' ')} aria-label={`${date.getMonth() + 1}月${date.getDate()}日 ${detail.weekdayCN}`}>
              <button
                type="button"
                onClick={() => onSelect(key)}
                className="week-col-head"
                aria-label={`选择 ${date.getMonth() + 1}月${date.getDate()}日`}
              >
                <span className="flex w-full items-baseline gap-1.5">
                  <span className={`week-col-weekday${i > 4 ? ' weekend' : ''}`}>{detail.weekdayCN}</span>
                  {work.label === '班' && <span className="cal-week-badge work">班</span>}
                  {work.holiday && <span className="cal-week-badge">休</span>}
                </span>
                <span className="week-col-day">
                  {date.getDate()}
                  {key === todayKey && <span className="cal-today-pill">今天</span>}
                </span>
                <span className={`week-col-lunar ${sub.type === 'festival' ? 'festival' : sub.type === 'solarTerm' ? 'term' : ''}`}>
                  {sub.text}
                </span>
              </button>
              {wx && (
                <div className="flex flex-none items-center justify-between gap-1 border-b border-line-soft px-2.5 py-1.5 text-[10px] text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <WeatherGlyph code={wx.code} size={13} />
                    {wx.label}
                  </span>
                  <span className="font-mono text-[9px] tabular-nums">{wx.hi}°</span>
                </div>
              )}
              <div className="flex flex-none flex-col gap-1 p-[7px]">
                {list.length ? (
                  list.map((ev) => {
                    const meta = CATEGORY_META[ev.category]
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          onSelect(key)
                          onEdit(ev)
                        }}
                        style={{ ['--cat' as string]: meta.css, ['--wash' as string]: meta.wash }}
                        title={`${ev.title}${ev.note ? ` · ${ev.note}` : ''}`}
                        className={`week-event${ev.done ? ' done' : ''}`}
                      >
                        <span className="flex items-center justify-between gap-1 text-[8.5px] text-ink-muted">
                          <span className="font-mono tracking-[-0.04em]">{ev.time}</span>
                          <span className="h-1 w-1 rounded-full" style={{ background: meta.css }} />
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-start gap-1">
                          <EventIcon type={ev.iconType} className="mt-px h-[11px] w-[11px] shrink-0" />
                          <span className="week-event-title">{ev.title}</span>
                        </span>
                      </button>
                    )
                  })
                ) : (
                  <p className="week-empty">
                    没有安排
                    <br />
                    留白也很好
                  </p>
                )}
              </div>
              <button type="button" onClick={() => onAdd(key)} className="week-add">
                <Plus className="h-[11px] w-[11px]" />
                记一项
              </button>
            </section>
          )
        })}
      </div>
    </div>
  )
}

/* ============================================================================
 * 日视图：玻璃时间轴 + 左缘刻度
 * ============================================================================ */

function DayView({
  dateKey,
  todayKey,
  nowTick,
  layout,
  lunar,
  work,
  weather,
  onStep,
  onToday,
  onAdd,
  onEdit,
}: {
  dateKey: string
  todayKey: string
  nowTick: number
  layout: DayLayoutItem[]
  lunar: LunarDayDetail
  work: ReturnType<typeof workInfoOf>
  weather: ReturnType<typeof dailyWeatherOf>
  onStep: (dir: -1 | 1) => void
  onToday: () => void
  onAdd: () => void
  onEdit: (ev: CalendarEventItem) => void
}) {
  const d = parseDateKey(dateKey)
  const isToday = dateKey === todayKey
  const now = new Date(nowTick)
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const hours = Array.from({ length: 18 }, (_, i) => i + 6)
  const sub = subTextOf(lunar)

  return (
    <div className="day-view flex min-h-0 flex-1 flex-col overflow-hidden px-3.5 pb-3.5">
      <div className="day-view-main flex flex-1 flex-col overflow-hidden">
        <div className="flex flex-none flex-wrap items-center justify-between gap-4 border-b border-line-soft px-[18px] py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="day-summary-num">{String(d.getDate()).padStart(2, '0')}</span>
              <span className="text-xs font-semibold">{lunar.weekdayCN}</span>
              <span className="text-[10.5px] text-ink-muted">
                农历{lunar.lunarFullText}
                {sub.type === 'festival' ? ` · ${sub.text}` : sub.type === 'solarTerm' ? ` · ${sub.text}` : ''}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {isToday && <span className="cal-today-pill">今天</span>}
              <span className="inline-flex h-4 items-center rounded border border-line bg-wash px-1.5 text-[8.5px] font-medium text-ink-muted">
                {lunar.zhiShen} · {lunar.zhiShenLuck}
              </span>
              <span className="inline-flex h-4 items-center rounded border border-line bg-wash px-1.5 text-[8.5px] font-medium text-ink-muted">
                {layout.length} 项日程
              </span>
              {work.holiday ? (
                <span className="inline-flex h-4 items-center rounded border border-line bg-wash px-1.5 text-[8.5px] font-medium text-ink-muted">
                  {work.holiday}假期
                </span>
              ) : work.label === '班' ? (
                <span className="inline-flex h-4 items-center rounded border border-[#EAD9B8] bg-ochre-wash px-1.5 text-[8.5px] font-medium text-ochre">
                  周末上班
                </span>
              ) : null}
              {weather && (
                <span className="inline-flex h-4 items-center gap-1 rounded border border-[#C5E3D9] bg-jade-wash px-1.5 text-[8.5px] font-medium text-jade">
                  <WeatherGlyph code={weather.code} size={10} />
                  {weather.label} {weather.hi}°
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-none items-center gap-1.5">
            <button type="button" onClick={() => onStep(-1)} className="cal-icon-btn" aria-label="前一天">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <Button variant="outline" size="xs" onClick={onToday} className="h-7 rounded-full px-2.5 text-[11.5px]">
              今天
            </Button>
            <button type="button" onClick={() => onStep(1)} className="cal-icon-btn" aria-label="后一天">
              <ChevronRight className="h-4 w-4" />
            </button>
            <Button variant="outline" size="xs" onClick={onAdd} className="ml-1 h-7 rounded-full px-2.5 text-[11.5px]">
              <Plus />
              记事项
            </Button>
          </div>
        </div>

        <div className="timeline-wrap min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="timeline relative mr-4" style={{ height: hours.length * TIMELINE_HOUR_PX, minHeight: '100%' }}>
            {hours.map((h, i) => (
              <div key={h} className={`timeline-hour${i === 0 ? ' first' : ''}`} style={{ top: i * TIMELINE_HOUR_PX, height: TIMELINE_HOUR_PX }}>
                <span>{String(h).padStart(2, '0')}:00</span>
              </div>
            ))}
            <div className="timeline-events absolute bottom-0 left-[58px] right-1.5 top-0">
              {layout.map(({ event, startMin, endMin, col, cols }) => {
                const meta = CATEGORY_META[event.category]
                const top = ((startMin - 360) / 60) * TIMELINE_HOUR_PX
                const height = Math.max(29, ((endMin - startMin) / 60) * TIMELINE_HOUR_PX - 3)
                return (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => onEdit(event)}
                    title={`${event.title}${event.note ? ` · ${event.note}` : ''}`}
                    style={{
                      ['--cat' as string]: meta.css,
                      ['--wash' as string]: meta.wash,
                      top,
                      height,
                      left: `calc(${(col / cols) * 100}% + 2px)`,
                      width: `calc(${100 / cols}% - 6px)`,
                    }}
                    className={`timeline-event${event.done ? ' done' : ''}`}
                  >
                    <EventIcon type={event.iconType} className="mt-px h-3 w-3 shrink-0" />
                    <span className="flex min-w-0 flex-col gap-px">
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span className="timeline-event-time flex-none">{event.time}</span>
                        <span className="timeline-event-title">{event.title}</span>
                      </span>
                      {height > 44 && (event.note || (event.repeat && event.repeat !== 'none')) && (
                        <span className="timeline-event-note">
                          {event.note || REPEAT_LABEL[event.repeat ?? 'none']}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            {isToday && nowMin >= 360 && nowMin <= 1440 && (
              <div className="timeline-now" style={{ top: ((nowMin - 360) / 60) * TIMELINE_HOUR_PX }} aria-hidden="true">
                <span>
                  {String(now.getHours()).padStart(2, '0')}:{String(now.getMinutes()).padStart(2, '0')}
                </span>
              </div>
            )}
            {layout.length === 0 && (
              <div className="timeline-empty">
                这一天还没有安排。
                <br />
                双击日期或按「记事项」，先记一件小事。
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
/* ============================================================================
 * 右栏：当日简报（粘在视口里独立滚动的一列浮层卡）
 * ============================================================================ */

interface DayRailProps {
  selectedDateKey: string
  todayKey: string
  lunar: LunarDayDetail
  weather: CalendarDetailedWeatherResult | null
  weatherLoading: boolean
  cityName: string
  events: CalendarEventItem[]
  timedTasks: TimedTaskItem[]
  nowTick: number
  workSchedule: WorkSchedule
  weekLabel: string
  onOpenCity: () => void
  onOpenAllEvents: () => void
  onOpenTasks: () => void
  onOpenAlmanac: () => void
  onAdd: () => void
  onSelect: (key: string) => void
  onEdit: (ev: CalendarEventItem) => void
  onToggleDone: (id: string) => void
  onFlipWork: () => void
}

function DayRail({ variant = 'wide', ...props }: DayRailProps & { variant?: 'wide' | 'narrow' }) {
  const {
    selectedDateKey,
    todayKey,
    lunar,
    weather,
    weatherLoading,
    cityName,
    events,
    onOpenCity,
    onOpenAllEvents,
    onAdd,
    onEdit,
    onToggleDone,
  } = props
  const wide = variant === 'wide'
  const d = parseDateKey(selectedDateKey)
  const isToday = selectedDateKey === todayKey
  const cur = weather?.current
  const hourly = weather?.hourly?.slice(0, 5) ?? []
  const sub = subTextOf(lunar)
  const doneCount = events.filter((e) => e.done).length

  return (
    <>
      {/* ---------- 当日简报 ---------- */}
      <div className={`rail-hero${wide ? '' : ' rail-hero--narrow'}`}>
        <div className="flex items-center justify-between gap-2 text-[9px] font-semibold uppercase tracking-[0.13em] text-faint">
          <span>当日简报</span>
          <span>周{lunar.weekdayCN} · 第 {getIsoWeek(d)} 周</span>
        </div>
        <div className="mt-1 flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="rail-date">{String(d.getDate()).padStart(2, '0')}</div>
            <div className="min-w-0 pt-1">
              <div className="rail-hero-weekday flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                周{lunar.weekdayCN}
                {isToday && <span className="cal-today-pill">今天</span>}
                {/* 窄条档：天气只留一行「图标 阴 12°」，湿度/风/紫外线这类细项挪到黄历下方 */}
                {!wide && cur && (
                  <button type="button" onClick={onOpenCity} className="weather-row text-[11px] font-medium">
                    <WeatherGlyph code={cur.weatherCode} size={12} />
                    {cur.weatherText} {cur.temp}°
                  </button>
                )}
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                农历{lunar.lunarFullText}
                {sub.type === 'festival' ? ` · ${sub.text}` : sub.type === 'solarTerm' ? ` · ${sub.text}` : ''}
              </div>
              <div className="mt-px whitespace-nowrap font-mono text-[9.5px] tracking-[-0.03em] text-faint">
                {lunar.ganZhiDay}日 · {lunar.chongSha}
              </div>
            </div>
          </div>
          {wide && (
            <button
              type="button"
              onClick={onOpenCity}
              aria-label="打开城市与天气设置"
              className="weather-now"
            >
              <span className="weather-text inline-flex items-center gap-1">
                <MapPin className="h-[11px] w-[11px]" />
                {weatherLoading ? '定位中…' : cityName.replace(/市$/, '')}
                <ChevronDown className="h-[11px] w-[11px]" />
              </span>
            </button>
          )}
        </div>

        {wide && cur && (
          <>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
              {cur.aqi > 0 && (
                <span className="inline-flex items-center gap-0.5 font-semibold text-jade">
                  <Leaf className="h-[11px] w-[11px]" />
                  {cur.aqiLevel || '空气'} {cur.aqi}
                </span>
              )}
              <span className="text-line-strong">|</span>
              <span>体感 {cur.feelsLike}°</span>
              <span className="text-line-strong">|</span>
              <span>降雨 {cur.precipProb}%</span>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-px border-y border-dashed border-line">
              <dl className="flex min-w-0 items-center gap-1 py-1.5">
                <Sun className="h-[13px] w-[13px] shrink-0 text-ink-muted" />
                <div className="min-w-0">
                  <dt className="whitespace-nowrap text-[8.5px] leading-tight text-faint">紫外线</dt>
                  <dd className="whitespace-nowrap text-[10.5px] font-semibold tabular-nums">
                    {cur.uvIndex} {cur.uvIndex <= 2 ? '弱' : cur.uvIndex <= 5 ? '中等' : '强'}
                  </dd>
                </div>
              </dl>
              <dl className="flex min-w-0 items-center gap-1 border-l border-dashed border-line py-1.5 pl-2">
                <Wind className="h-[13px] w-[13px] shrink-0 text-ink-muted" />
                <div className="min-w-0">
                  <dt className="whitespace-nowrap text-[8.5px] leading-tight text-faint">风</dt>
                  <dd className="whitespace-nowrap text-[10.5px] font-semibold tabular-nums">
                    {cur.windDirection}
                    {cur.windSpeed}
                  </dd>
                </div>
              </dl>
              <dl className="flex min-w-0 items-center gap-1 border-l border-dashed border-line py-1.5 pl-2">
                <Droplets className="h-[13px] w-[13px] shrink-0 text-ink-muted" />
                <div className="min-w-0">
                  <dt className="whitespace-nowrap text-[8.5px] leading-tight text-faint">湿度</dt>
                  <dd className="whitespace-nowrap text-[10.5px] font-semibold tabular-nums">{cur.humidity}%</dd>
                </div>
              </dl>
            </div>
          </>
        )}

        {hourly.length > 0 && (
          <div className="mt-2 grid gap-0.5" style={{ gridTemplateColumns: `repeat(${hourly.length}, minmax(0, 1fr))` }}>
            {hourly.map((h, i) => (
              <div key={`${h.time}-${i}`} className="flex flex-col items-center gap-0.5 py-0.5">
                <span className="whitespace-nowrap text-[8.5px] text-faint">{h.hourLabel}</span>
                <WeatherGlyph code={h.weatherCode} isNight={h.isNight} size={15} />
                <span className="font-mono text-[10px] font-semibold tabular-nums">{h.temp}°</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ---------- 这一日 ---------- */}
      <section className="rail-section" aria-labelledby={`railAgendaTitle${wide ? '' : 'Narrow'}`}>
        <div className="mb-2 flex items-center justify-between gap-2.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-bold" id={`railAgendaTitle${wide ? '' : 'Narrow'}`}>
            <List className="h-[13px] w-[13px] text-ink-muted" />
            这一日
            <span className="ml-0.5 text-[9.5px] font-normal text-faint">
              {events.length} 项{doneCount ? ` · ${doneCount} 完成` : ''}
            </span>
          </h2>
          <button type="button" className="cal-link-btn" onClick={onOpenAllEvents}>
            全部事项 <ArrowRight className="h-3 w-3" />
          </button>
        </div>
        <div className="flex flex-col gap-px">
          {events.length ? (
            events.map((ev) => {
              const meta = CATEGORY_META[ev.category]
              const done = !!ev.done
              return (
                <div key={ev.id} className={`agenda-item${done ? ' done' : ''}`} style={{ ['--cat' as string]: meta.css }}>
                  <button
                    type="button"
                    className={`agenda-check${done ? ' checked' : ''}`}
                    aria-label={`${done ? '恢复' : '完成'}：${ev.title}`}
                    aria-pressed={done}
                    onClick={() => onToggleDone(ev.id)}
                  >
                    <Check className="h-2.5 w-2.5" strokeWidth={2.2} />
                  </button>
                  <button type="button" className="agenda-body" onClick={() => onEdit(ev)}>
                    <span className="block truncate text-[11.5px] font-semibold leading-snug">{ev.title}</span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[9px] text-ink-muted">
                      <span className="flex-none font-mono tracking-[-0.04em]">{ev.time}</span>
                      <span className="h-1 w-1 flex-none rounded-full" style={{ background: meta.css }} />
                      <span className="flex-none">{meta.label}</span>
                      {ev.repeat && ev.repeat !== 'none' && (
                        <span className="inline-flex flex-none items-center gap-0.5 text-jade">
                          <RotateCcw className="h-[9px] w-[9px]" />
                          {REPEAT_LABEL[ev.repeat]}
                        </span>
                      )}
                      {ev.note && <span className="truncate text-faint">· {ev.note}</span>}
                    </span>
                  </button>
                  {ev.remindEnabled && (
                    <span className="mt-0.5 flex-none text-ochre" title="已开启到点提醒" aria-label="已开启到点提醒">
                      <Bell className="h-[11px] w-[11px]" />
                    </span>
                  )}
                </div>
              )
            })
          ) : (
            <div className="rounded-[7px] border border-dashed border-line-strong px-3 py-4 text-center text-[10.5px] leading-relaxed text-faint">
              这一天还空着。
              <br />
              留白也是安排。
            </div>
          )}
        </div>
        <button type="button" className="quick-add" onClick={onAdd}>
          <Plus className="h-3 w-3" />
          在这一天记一项
        </button>
      </section>

    </>
  )
}
/* ============================================================================
 * 右栏的延伸三块：定时节律 / 工作安排 / 当日黄历
 *
 * 宽档下它们在右栏里跟着 DayRail 一起滚；窄条档下右栏只留「日期 + 这一天」，
 * 这三块落到日历下面一排（.cal-extra）。抽成独立组件是为了两边都能复用，
 * 而不是在 DayRail 里塞一堆 if —— 每块都只依赖同一组 props。
 * ============================================================================ */

function DayRailExtraSections({
  prefix,
  ...props
}: DayRailProps & { prefix: string }) {
  const {
    selectedDateKey,
    todayKey,
    lunar,
    timedTasks,
    nowTick,
    workSchedule,
    weekLabel,
    onOpenTasks,
    onOpenAlmanac,
    onSelect,
    onFlipWork,
  } = props
  const isToday = selectedDateKey === todayKey
  const week = weekRangeSummary(selectedDateKey, workSchedule)
  const runningTasks = timedTasks.filter((t) => t.enabled).length
  const rhythmTasks = [...timedTasks].sort((a, b) => Number(b.enabled) - Number(a.enabled)).slice(0, 3)

  const countdownOf = (task: TimedTaskItem) => {
    if (!task.enabled) return '已暂停'
    if (task.mode !== 'interval') return `每天 ${task.dailyTime}`
    if (!task.nextFireAt) return `${task.intervalMinutes} 分钟`
    const sec = Math.max(0, Math.floor((task.nextFireAt - nowTick) / 1000))
    const mm = Math.floor(sec / 60)
    const ss = sec % 60
    return mm >= 100 ? `${Math.floor(mm / 60)} 时 ${String(mm % 60).padStart(2, '0')} 分` : `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  }

  return (
    <>
      {/* ---------- 定时节律 ---------- */}
      <section className="rail-section" aria-labelledby={`${prefix}-rhythm`}>
        <div className="mb-2 flex items-center justify-between gap-2.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-bold" id={`${prefix}-rhythm`}>
            <Timer className="h-[13px] w-[13px] text-ink-muted" />
            定时节律
            <span className="ml-0.5 text-[9.5px] font-normal text-faint">{runningTasks} 条运行中</span>
          </h2>
          <button type="button" className="cal-link-btn" onClick={onOpenTasks}>
            管理 <ArrowRight className="h-3 w-3" />
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          {rhythmTasks.length ? (
            rhythmTasks.map((t) => {
              const isDigest = (t.action ?? 'remind') === 'market_digest'
              return (
                <button key={t.id} type="button" className="rhythm-item" onClick={onOpenTasks} title="管理定时节律">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`grid h-[22px] w-[22px] flex-none place-items-center rounded-full ${isDigest ? 'bg-ochre-wash text-ochre' : 'bg-jade-wash text-jade'
                        }`}
                    >
                      {isDigest ? <Compass className="h-3 w-3" /> : <Timer className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[10.5px] font-semibold">{t.title}</span>
                      <span className="block truncate text-[8.5px] text-faint">
                        {isDigest ? '行情巡检' : t.mode === 'interval' ? `每 ${t.intervalMinutes} 分钟` : `每天 ${t.dailyTime}`}
                        {t.workdaysOnly ? ' · 仅上班日' : ''}
                      </span>
                    </span>
                  </span>
                  <span className={`flex-none font-mono text-[11px] font-semibold tracking-[-0.04em] ${t.enabled ? 'text-jade' : 'font-sans text-[9px] font-normal text-faint'}`}>
                    {countdownOf(t)}
                  </span>
                </button>
              )
            })
          ) : (
            <p className="text-[9.5px] text-faint">还没有定时节律。</p>
          )}
        </div>
      </section>

      {/* ---------- 工作安排 ---------- */}
      <section className="rail-section" aria-labelledby={`${prefix}-work`}>
        <div className="mb-2 flex items-center justify-between gap-2.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-bold" id={`${prefix}-work`}>
            <Briefcase className="h-[13px] w-[13px] text-ink-muted" />
            工作安排
            <span className="ml-0.5 text-[9.5px] font-normal text-faint">{weekLabel}</span>
          </h2>
          <button type="button" className="cal-link-btn" onClick={onFlipWork}>
            翻转 <RotateCcw className="h-3 w-3" />
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <div className="text-[10.5px] leading-snug text-ink-2">
            <strong className="font-semibold">
              第 {getIsoWeek(week.monday)} 周 · {week.name}
            </strong>
            <br />
            <span className="text-[9.5px] text-faint">
              {week.desc} · 本周休 {week.restCount} 天
            </span>
          </div>
          <Button variant="outline" size="xs" onClick={onFlipWork} className="h-6 flex-none rounded-full px-2 text-[9.5px]">
            <RotateCcw />
            翻转
          </Button>
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {week.days.map(({ date, isWork, label }, i) => {
            const key = formatDateKey(date)
            const selected = key === selectedDateKey
            const pillCls = ['week-pill']
            if (!isWork) pillCls.push('rest')
            if (key === todayKey) pillCls.push('today')
            if (selected) pillCls.push('selected')
            return (
              <button
                key={key}
                type="button"
                className={pillCls.join(' ')}
                onClick={() => onSelect(key)}
                aria-label={`周${WEEK_LABEL_CN[i]} ${date.getDate()}日 ${isWork ? '上班' : '休息'}`}
              >
                <span>{WEEK_LABEL_CN[i]}</span>
                <span className="week-pill-date">{date.getDate()}</span>
                <span className="week-pill-status">{label || (isWork ? '班' : '休')}</span>
              </button>
            )
          })}
        </div>
      </section>

      {/* ---------- 当日黄历 ---------- */}
      <section className="rail-section" aria-labelledby={`${prefix}-almanac`}>
        <div className="mb-2 flex items-center justify-between gap-2.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-bold" id={`${prefix}-almanac`}>
            <Compass className="h-[13px] w-[13px] text-ink-muted" />
            {isToday ? '今日黄历' : '当日黄历'}
            <span className="ml-0.5 text-[9.5px] font-normal text-faint">
              {lunar.solarTerm || lunar.festival || '平日'}
            </span>
          </h2>
          <button type="button" className="cal-link-btn" onClick={onOpenAlmanac}>
            看日子 <ArrowRight className="h-3 w-3" />
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5">
            <span className="cal-seal-yi">宜</span>
            <span className="min-w-0 text-[10.5px] leading-normal text-ink-2">{lunar.yi.slice(0, 4).join(' · ')}</span>
          </div>
          <div className="flex items-start gap-1.5">
            <span className="cal-seal-ji">忌</span>
            <span className="min-w-0 text-[10.5px] leading-normal text-ink-2">{lunar.ji.slice(0, 3).join(' · ')}</span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[9px] text-faint">
          <span>
            值神 {lunar.zhiShen}（{lunar.zhiShenLuck}）
          </span>
          <span className="text-line-strong">·</span>
          <span>{lunar.naYin}</span>
        </div>
      </section>
    </>
  )
}
/* ============================================================================
 * 弹窗 1：新增 / 编辑事项
 * ============================================================================ */

function EventFormModal({
  open,
  dateKey,
  initial,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean
  dateKey: string
  initial: CalendarEventItem | null
  onClose: () => void
  onSave: (data: Omit<CalendarEventItem, 'id'>) => void
  onDelete?: () => void
}) {
  const [title, setTitle] = useState('')
  const [targetDate, setTargetDate] = useState(dateKey)
  const [time, setTime] = useState('09:00')
  const [category, setCategory] = useState<EventCategory>('work')
  const [iconType, setIconType] = useState<EventIconType>('file')
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'workdays'>('none')
  const [remindEnabled, setRemindEnabled] = useState(true)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  /* 删除是破坏性动作：原先点一下就直接删，没有第二次确认，误触无从挽回 —— 统一走全站 ConfirmDialog */
  const [confirmDelete, setConfirmDelete] = useState(false)

  /*
   * 弹窗每次都重新挂载（open=false 时不渲染），但编辑对象可能换了，
   * 所以用「打开的那一轮」的 initial 重置全部字段，而不是只在挂载时读一次。
   */
  useEffect(() => {
    if (!open) return
    setTitle(initial?.title ?? '')
    setTargetDate(initial?.dateKey ?? dateKey)
    setTime(initial?.time ?? '09:00')
    setCategory(initial?.category ?? 'work')
    setIconType(initial?.iconType ?? 'file')
    setRepeat(initial?.repeat ?? 'none')
    setRemindEnabled(initial?.remindEnabled ?? true)
    setNote(initial?.note ?? '')
    setError('')
    setConfirmDelete(false)
  }, [open, initial, dateKey])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) {
      setError('先给这件事起个名字')
      return
    }
    onSave({
      dateKey: targetDate,
      title: title.trim(),
      time,
      category,
      iconType,
      done: initial?.done ?? false,
      repeat,
      remindEnabled,
      note: note.trim() || undefined,
    })
  }

  return (
    <>
      <CalDialog
        open={open}
        onClose={onClose}
        eyebrow="日程"
        title={initial ? '编辑事项' : '新建事项'}
        footerStatus={
          onDelete ? (
            <Button variant="destructive" size="xs" onClick={() => setConfirmDelete(true)}>
              <Trash2 />
              删除事项
            </Button>
          ) : undefined
        }
        footerActions={
          <>
            <Button variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" form="cal-event-form">
              保存事项
            </Button>
          </>
        }
      >
        <form id="cal-event-form" onSubmit={handleSubmit} noValidate>
          <Field label="事项标题">
            <Input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={40}
              placeholder="例如：产品评审、体检、给妈妈打电话"
              autoFocus
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="日期">
              <DatePicker value={targetDate} onChange={setTargetDate} className={PICKER_CLS} />
            </Field>
            <Field label="时间">
              <TimePicker value={time} onChange={setTime} className={PICKER_CLS} />
            </Field>
          </div>

          <Field label="分类标记">
            <div className="grid grid-cols-4 gap-1.5">
              {CATEGORY_ORDER.map((cat) => {
                const meta = CATEGORY_META[cat]
                const active = category === cat
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(cat)}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-[7px] border text-[11.5px] ${active ? CHOICE_ACTIVE_CLS : CHOICE_CLS}`}
                  >
                    <span className="h-[5px] w-[5px] flex-none rounded-full" style={{ background: meta.css }} />
                    {meta.label}
                  </button>
                )
              })}
            </div>
          </Field>

          <Field label="图标">
            <div className="grid grid-cols-3 gap-1.5">
              {ICON_OPTIONS.map((opt) => {
                const active = iconType === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setIconType(opt.id)}
                    className={`flex h-8 items-center gap-1.5 overflow-hidden rounded-[7px] border px-2 text-[11.5px] whitespace-nowrap ${active ? CHOICE_ACTIVE_CLS : CHOICE_CLS}`}
                  >
                    <EventIcon type={opt.id} className="h-[13px] w-[13px] shrink-0" />
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="重复">
              <Segmented
                className="flex w-full [&>button]:flex-1"
                value={repeat}
                onChange={setRepeat}
                options={[
                  { value: 'none', label: '单次' },
                  { value: 'daily', label: '每天' },
                  { value: 'workdays', label: '上班日' },
                ]}
              />
            </Field>
            <Field label="到点提醒">
              {/* 开关而不是勾选框：「发不发桌面通知」是即时生效的二元状态，和设置弹窗里的同类项一致 */}
              <Switch
                checked={remindEnabled}
                onChange={setRemindEnabled}
                className="h-8"
                label={<span className="text-[12.5px] font-normal text-ink-2">发送桌面通知</span>}
              />
            </Field>
          </div>

          <Field label="备注" optional>
            <Input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={80}
              placeholder="地点、会议链接或要带的东西"
            />
          </Field>

          {error && (
            <p role="alert" className="mt-1 rounded-[7px] border border-danger/25 bg-danger-wash px-2.5 py-1.5 text-[11.5px] leading-snug text-danger">
              {error}
            </p>
          )}
        </form>
      </CalDialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除这个事项？"
        description={initial ? `「${initial.title}」会从日历里移除，删掉就找不回来了。` : undefined}
        confirmText="删除"
        danger
        onConfirm={() => {
          setConfirmDelete(false)
          onDelete?.()
        }}
      />
    </>
  )
}

/* ============================================================================
 * 弹窗 2：定时节律
 * ============================================================================ */

function TimedTasksModal({
  open,
  tasks,
  nowTick,
  onClose,
  onToggle,
  onReset,
  onDelete,
  onAdd,
  onTestNotify,
  onNotifyModeChange,
}: {
  open: boolean
  tasks: TimedTaskItem[]
  nowTick: number
  onClose: () => void
  onToggle: (id: string) => void
  onReset: (id: string) => void
  onDelete: (id: string) => void
  onAdd: (item: Omit<TimedTaskItem, 'id'>) => void
  onTestNotify: (item: TimedTaskItem) => void
  onNotifyModeChange?: (id: string, mode: TimedTaskNotifyMode) => void
}) {
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [mode, setMode] = useState<'interval' | 'daily-time'>('interval')
  const [action, setAction] = useState<TimedTaskAction>('remind')
  const [intervalMinutes, setIntervalMinutes] = useState(45)
  const [dailyTime, setDailyTime] = useState('15:00')
  const [workdaysOnly, setWorkdaysOnly] = useState(true)
  const [notifyMode, setNotifyMode] = useState<TimedTaskNotifyMode>('both')
  const [digestThreshold, setDigestThreshold] = useState(3)
  /* 列表里的删除键原来点一下就删；节律删掉要重新配一遍，先确认 */
  const [pendingDelete, setPendingDelete] = useState<TimedTaskItem | null>(null)

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    onAdd({
      title: title.trim(),
      description:
        desc.trim() ||
        (action === 'market_digest'
          ? '定时采集自选行情与资讯，发现显著波动时桌面通知'
          : `${title.trim()}时间到了，注意休息调节！`),
      mode,
      action,
      notifyMode,
      intervalMinutes: Math.max(1, Number(intervalMinutes) || 45),
      dailyTime,
      workdaysOnly,
      digestChangeThreshold: action === 'market_digest' ? digestThreshold : undefined,
      digestIncludeNews: action === 'market_digest' ? true : undefined,
      enabled: true,
    })
    setTitle('')
    setDesc('')
  }

  return (
    <>
      <CalDialog open={open} onClose={onClose} eyebrow="节律与通知" title="定时节律" width={680}>
        <div className="mb-5 flex flex-col gap-2">
          {tasks.length === 0 && <p className="text-[11.5px] text-faint">还没有节律。在下面加一条。</p>}
          {tasks.map((task) => {
            const enabled = task.enabled
            const remainSec = enabled && task.mode === 'interval' && task.nextFireAt ? Math.max(0, Math.floor((task.nextFireAt - nowTick) / 1000)) : null
            const cd =
              remainSec != null
                ? `${String(Math.floor(remainSec / 60)).padStart(2, '0')}:${String(remainSec % 60).padStart(2, '0')}`
                : null
            const modeLabel = task.mode === 'interval' ? `每 ${task.intervalMinutes} 分钟` : `每天 ${task.dailyTime}`
            return (
              <div
                key={task.id}
                className={`flex items-start justify-between gap-3 rounded-[10px] border px-3 py-2.5 ${enabled ? 'border-line bg-sheet' : 'border-dashed border-line bg-wash'
                  }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold">
                    {task.title}
                    <span className="inline-flex h-[18px] items-center rounded-[4px] border border-line bg-wash px-1.5 text-[10px] font-medium text-ink-muted">
                      {modeLabel}
                    </span>
                    {(task.action ?? 'remind') === 'market_digest' && (
                      <span className="inline-flex h-[18px] items-center rounded-[4px] border border-[#EAD9B8] bg-ochre-wash px-1.5 text-[10px] font-medium text-ochre">
                        行情巡检 {task.digestChangeThreshold ? `≥${task.digestChangeThreshold}%` : ''}
                      </span>
                    )}
                    {task.workdaysOnly && (
                      <span className="inline-flex h-[18px] items-center rounded-[4px] border border-[#C5E3D9] bg-jade-wash px-1.5 text-[10px] font-medium text-jade">
                        仅上班日
                      </span>
                    )}
                    {onNotifyModeChange && (
                      <button
                        type="button"
                        onClick={() => {
                          const next: TimedTaskNotifyMode =
                            (task.notifyMode ?? 'both') === 'both' ? 'system' : task.notifyMode === 'system' ? 'in-app' : 'both'
                          onNotifyModeChange(task.id, next)
                        }}
                        className="text-[10.5px] text-ink-muted underline decoration-line-strong underline-offset-2 hover:text-ink"
                        title="点击切换：应用内 + 系统通知 → 仅系统 → 仅应用内"
                      >
                        {NOTIFY_LABEL[task.notifyMode ?? 'both']}
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] text-ink-muted">{task.description}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-faint">
                    {cd && <span className="font-mono font-semibold tracking-[-0.04em] text-jade">{cd}</span>}
                    {cd && <span className="text-line-strong">·</span>}
                    <span>今日已触发 {task.todayTriggeredCount ?? 0} 次</span>
                  </div>
                </div>
                <div className="flex flex-none items-center gap-0.5 pt-px">
                  {task.mode === 'interval' && (
                    <Button variant="ghost" size="icon-sm" onClick={() => onReset(task.id)} title="重置本轮倒计时" aria-label="重置本轮倒计时">
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button variant="outline" size="xs" onClick={() => onTestNotify(task)} title="立即弹一次通知测试" className="h-7 px-2 text-[11px]">
                    测试
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onToggle(task.id)}
                    className={enabled ? 'text-jade' : undefined}
                    title={enabled ? '暂停任务' : '开启任务'}
                    aria-label={enabled ? '暂停任务' : '开启任务'}
                    aria-pressed={enabled}
                  >
                    {enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setPendingDelete(task)}
                    className="hover:text-danger"
                    title="删除任务"
                    aria-label="删除任务"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>

        <section className="border-t border-line pt-4">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="text-[12.5px] font-bold">新增节律</h3>
            <span className="text-right text-[11px] leading-snug text-faint">
              到点后按选择的出口提醒，可跟随上班日暂停。
            </span>
          </div>
          <form onSubmit={handleCreate} noValidate>
            <div className="grid grid-cols-2 gap-3">
              <Field label="名称">
                <Input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={24} placeholder="例如：久坐提醒" required />
              </Field>
              <Field label="说明" optional>
                <Input type="text" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={48} placeholder="提醒里显示的一句话" />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="触发动作">
                <Segmented
                  className="flex w-full [&>button]:flex-1"
                  value={action}
                  onChange={setAction}
                  options={[
                    { value: 'remind', label: '普通提醒' },
                    { value: 'market_digest', label: '行情巡检' },
                  ]}
                />
              </Field>
              <Field label="提醒方式">
                <Segmented
                  className="flex w-full [&>button]:flex-1"
                  value={notifyMode}
                  onChange={setNotifyMode}
                  options={[
                    { value: 'both', label: '应用 + 系统' },
                    { value: 'system', label: '仅系统' },
                    { value: 'in-app', label: '仅应用' },
                  ]}
                />
              </Field>
              <Field label="频率">
                <Segmented
                  className="flex w-full [&>button]:flex-1"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'interval', label: '按间隔' },
                    { value: 'daily-time', label: '每天定点' },
                  ]}
                />
              </Field>
              {mode === 'interval' ? (
                <Field label="每隔（分钟）">
                  <Input
                    type="number"
                    min={1}
                    max={480}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                  />
                </Field>
              ) : (
                <Field label="每天时刻">
                  <TimePicker value={dailyTime} onChange={setDailyTime} className={PICKER_CLS} />
                </Field>
              )}
              {action === 'market_digest' && (
                <Field label="波动阈值（%）">
                  <Input
                    type="number"
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={digestThreshold}
                    onChange={(e) => setDigestThreshold(Number(e.target.value) || 3)}
                  />
                </Field>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                checked={workdaysOnly}
                onChange={setWorkdaysOnly}
                label={<span className="text-[12px] font-normal text-ink-2">仅上班日生效，跟随大小周</span>}
              />
              <Button type="submit">
                <Plus />
                添加节律
              </Button>
            </div>
          </form>
        </section>
      </CalDialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null)
        }}
        title="删除这条节律？"
        description={pendingDelete ? `「${pendingDelete.title}」的倒计时与今日统计会一并清掉，删掉要重新配一遍。` : undefined}
        confirmText="删除"
        danger
        onConfirm={() => {
          if (pendingDelete) onDelete(pendingDelete.id)
          setPendingDelete(null)
        }}
      />
    </>
  )
}

/* ============================================================================
 * 弹窗 3：城市与天气
 * ============================================================================ */

function CitySelectorModal({
  open,
  cityMode,
  currentCity,
  locating,
  onClose,
  onAutoLocate,
  onSelectManual,
}: {
  open: boolean
  cityMode: 'auto' | 'manual'
  currentCity: {
    name: string
    province?: string
    lat: number
    lon: number
    via?: string
    ip?: string
    dnsServer?: string
    isp?: string
  }
  locating: boolean
  onClose: () => void
  onAutoLocate: () => void
  onSelectManual: (city: CalendarCityCoord) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CalendarCityCoord[]>([])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const run = async () => {
      if (platform.native.calendarSearchCities) {
        const list = await platform.native.calendarSearchCities(query)
        if (!cancelled) setResults(list)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [query, open])

  return (
    <CalDialog open={open} onClose={onClose} eyebrow="天气位置" title="城市与定位">
      <section className="mb-4 flex items-start justify-between gap-3.5 rounded-[10px] border border-line bg-wash p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold">
            <ShieldCheck className="h-3.5 w-3.5 text-jade" />
            DNS 泄漏探测 · 绕过代理
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
            通过物理网卡向国内递归 DNS 发起 ECS 探测，开启 VPN 时也能识别真实所在城市。
          </p>
          <div className="mt-1.5 text-[11.5px] font-semibold leading-snug">
            当前：{currentCity.name}
            {currentCity.ip ? ` · ${currentCity.ip}` : ''}
            {currentCity.isp ? `（${currentCity.isp}）` : ''}
          </div>
          <div className="mt-px font-mono text-[10px] tracking-[-0.03em] text-faint">
            通道：{currentCity.via || (cityMode === 'auto' ? '自动定位' : '手动选择')}
            {currentCity.dnsServer ? ` · ${currentCity.dnsServer}` : ''}
          </div>
        </div>
        <Button size="xs" onClick={onAutoLocate} disabled={locating} className="flex-none">
          <RefreshCw className={locating ? 'animate-spin' : ''} />
          {locating ? '探测中…' : '重新探测'}
        </Button>
      </section>

      <Field label="手动选择城市">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-faint" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索城市名或拼音，例如：杭州、chengdu"
            className="pl-8 pr-2.5"
            autoComplete="off"
          />
        </div>
      </Field>

      <div className="grid grid-cols-4 gap-2">
        {results.map((c) => {
          const active = c.name === currentCity.name
          return (
            <button
              key={`${c.name}-${c.lat}-${c.lon}`}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectManual(c)}
              className={`flex flex-col items-start gap-1 rounded-[7px] border px-2.5 py-2 text-left text-[12px] font-semibold leading-tight ${active ? CHOICE_ACTIVE_CLS : CHOICE_CLS}`}
            >
              {c.name}
              <small className={`text-[10px] font-medium tabular-nums ${active ? 'text-cobalt' : 'text-faint'}`}>
                {c.province || `北纬 ${c.lat.toFixed(1)}°`}
              </small>
            </button>
          )
        })}
        {results.length === 0 && (
          <p className="col-span-4 rounded-[10px] border border-dashed border-line-strong px-3 py-5 text-center text-[11.5px] text-faint">
            {query ? '没有匹配的城市' : '输入城市名开始搜索'}
          </p>
        )}
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-faint">当前为{cityMode === 'auto' ? '自动定位' : '手动城市'}，手动选择后会切换为手动城市。</p>
    </CalDialog>
  )
}

/* ============================================================================
 * 弹窗 4：黄历与择吉
 * ============================================================================ */

function AlmanacModal({
  open,
  onClose,
  selectedDetail,
  onJumpToDate,
}: {
  open: boolean
  onClose: () => void
  selectedDetail: LunarDayDetail
  onJumpToDate: (dateKey: string, topicLabel?: string) => void
}) {
  const [tab, setTab] = useState<'day' | 'pick'>('day')
  const [topic, setTopic] = useState<string>(AUSPICIOUS_TOPICS[0].id)
  const [rangeDays, setRangeDays] = useState(30)
  const [weekendOnly, setWeekendOnly] = useState(true)

  useEffect(() => {
    if (open) setTab('day')
  }, [open])

  const matches = useMemo(
    () =>
      findAuspiciousDays({
        startDate: new Date(),
        topic,
        rangeDays,
        weekendOnly,
      }),
    [topic, rangeDays, weekendOnly]
  )

  return (
    <CalDialog
      open={open}
      onClose={onClose}
      eyebrow="传统黄历"
      title="看日子"
      width={720}
      headExtra={
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'day', label: '当日黄历' },
            { value: 'pick', label: '择吉看日子' },
          ]}
        />
      }
    >
      {tab === 'day' ? (
        <>
          <div className="almanac-hero mb-3 flex items-start justify-between gap-3.5 p-3.5">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold tracking-[0.02em] text-cobalt-deep">
                {selectedDetail.solarYear}年{selectedDetail.solarMonth}月{selectedDetail.solarDay}日 · {selectedDetail.weekdayCN}
              </div>
              <div className="mt-0.5 text-[30px] leading-tight tracking-[-0.04em] text-cobalt">农历{selectedDetail.lunarFullText}</div>
              <div className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">
                {selectedDetail.ganZhiYear}年 {selectedDetail.ganZhiMonth}月 {selectedDetail.ganZhiDay}日 · {selectedDetail.zodiac}年 · 纳音{selectedDetail.naYin}
              </div>
            </div>
            <div className="flex flex-none flex-col items-end gap-1.5 text-right">
              <span className="inline-flex h-[22px] items-center rounded-full bg-cobalt px-2 text-[10.5px] font-semibold text-white">
                {selectedDetail.zhiShen} · {selectedDetail.zhiShenLuck}
              </span>
              <span className="text-[11px] leading-snug text-ink-muted">
                建除：{selectedDetail.jianChu}日
                <br />
                {selectedDetail.chongSha}
                <br />
                {selectedDetail.pengZu}
              </span>
            </div>
          </div>

          <div className="mb-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-[12px] border border-[#C5E3D9] bg-jade-wash px-3 py-3">
              <div className="mb-1.5 flex items-center gap-1.5">
                <span className="cal-seal-yi h-[22px] w-[22px] text-[11px]">宜</span>
                <strong className="text-[11.5px] text-jade">宜</strong>
              </div>
              <div className="flex flex-wrap gap-1">
                {selectedDetail.yi.map((y) => (
                  <span key={y} className="inline-flex h-6 items-center rounded-full border border-[#CBE7DE] bg-sheet px-2 text-[11.5px] text-jade">
                    {y}
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-[12px] border border-[#F3C9C4] bg-danger-wash px-3 py-3">
              <div className="mb-1.5 flex items-center gap-1.5">
                <span className="cal-seal-ji h-[22px] w-[22px] text-[11px]">忌</span>
                <strong className="text-[11.5px] text-[var(--cf-cat-important)]">忌</strong>
              </div>
              <div className="flex flex-wrap gap-1">
                {selectedDetail.ji.map((j) => (
                  <span key={j} className="inline-flex h-6 items-center rounded-full border border-[#F5CFCB] bg-sheet px-2 text-[11.5px] text-[var(--cf-cat-important)]">
                    {j}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="mb-3 grid grid-cols-2 gap-2">
            {[
              ['值神', `${selectedDetail.zhiShen}（${selectedDetail.zhiShenLuck}）`],
              ['冲煞', selectedDetail.chongSha],
              ['纳音', selectedDetail.naYin],
              ['彭祖百忌', selectedDetail.pengZu],
            ].map(([k, v]) => (
              <dl key={k} className="rounded-[10px] border border-line bg-sheet px-3 py-2.5">
                <dt className="mb-0.5 text-[10.5px] text-faint">{k}</dt>
                <dd className="text-[12px] font-semibold leading-relaxed">{v}</dd>
              </dl>
            ))}
          </div>

          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-[12.5px] font-bold">十二时辰吉凶</h3>
            <span className="text-[11px] text-faint">{selectedDetail.shiChen.filter((s) => s.isLucky).length} 个吉时</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {selectedDetail.shiChen.map((sc) => (
              <div key={sc.zhi} className="flex items-center justify-between gap-1 rounded-[7px] border border-line bg-sheet px-2 py-1.5">
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-semibold leading-tight">{sc.ganZhi}时</span>
                  <span className="block font-mono text-[9px] text-faint">{sc.timeRange}</span>
                </span>
                <span
                  className={`grid h-4 w-4 flex-none place-items-center rounded-full text-[9px] font-bold ${sc.isLucky ? 'bg-jade-wash text-jade' : 'bg-danger-wash text-[var(--cf-cat-important)]'
                    }`}
                >
                  {sc.isLucky ? '吉' : '凶'}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-4 gap-1.5">
            {AUSPICIOUS_TOPICS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={topic === t.id}
                onClick={() => setTopic(t.id)}
                className={`flex flex-col items-start gap-px rounded-[7px] border px-2 py-2 text-left ${topic === t.id ? CHOICE_ACTIVE_CLS : CHOICE_CLS}`}
              >
                <span className="text-[12px] font-semibold">{t.label}</span>
                <span className="max-w-full truncate text-[10px] font-normal text-faint">{t.desc}</span>
              </button>
            ))}
          </div>

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line bg-wash px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11.5px] text-ink-muted">
              <Check className="h-3 w-3" />
              未来
              {[15, 30, 60].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={rangeDays === n}
                  onClick={() => setRangeDays(n)}
                  className={`h-7 rounded-[7px] border px-2 text-[11.5px] transition-colors ${rangeDays === n ? 'border-ink bg-ink font-semibold text-white' : CHOICE_CLS}`}
                >
                  {n} 天
                </button>
              ))}
            </div>
            <Checkbox
              checked={weekendOnly}
              onChange={setWeekendOnly}
              label={<span className="text-[12px] font-normal text-ink-2">只看周末 / 假日</span>}
            />
          </div>

          <div className="mb-2 flex items-center justify-between text-[11.5px] text-ink-muted">
            <span>
              宜 <strong className="text-ink">{AUSPICIOUS_TOPICS.find((t) => t.id === topic)?.label ?? topic}</strong> 的吉日
            </span>
            <span>{matches.length} 个结果</span>
          </div>

          <div className="flex max-h-[320px] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
            {matches.map(({ detail, daysFromNow, isWeekend }) => (
              <div key={detail.dateKey} className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-sheet px-3 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
                    {detail.solarMonth}月{detail.solarDay}日 · {detail.weekdayCN}
                    <span className="text-[11px] font-semibold text-ochre">农历{detail.lunarFullText}</span>
                    {isWeekend && <span className="rounded border border-line bg-wash px-1 text-[10px] font-medium text-ink-muted">周末</span>}
                    {detail.statutory?.type === 'rest' && <span className="rounded border border-line bg-wash px-1 text-[10px] font-medium text-ink-muted">{detail.statutory.label}</span>}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                    宜：{detail.yi.slice(0, 5).join(' · ')}
                  </div>
                </div>
                <div className="flex flex-none items-center gap-1.5">
                  <span className="text-[10.5px] text-faint">{daysFromNow === 0 ? '今天' : `${daysFromNow} 天后`}</span>
                  <Button variant="ghost" size="xs" onClick={() => onJumpToDate(detail.dateKey)}>
                    查看
                  </Button>
                  <Button variant="outline" size="xs" onClick={() => onJumpToDate(detail.dateKey, topic)}>
                    记为事项
                  </Button>
                </div>
              </div>
            ))}
            {matches.length === 0 && (
              <p className="rounded-[10px] border border-dashed border-line-strong px-3 py-6 text-center text-[11.5px] text-faint">
                这段时间没有合适的日子，换个事项或放宽筛选再看看。
              </p>
            )}
          </div>
        </>
      )}
    </CalDialog>
  )
}

/* ============================================================================
 * 弹窗 5：全部事项
 * ============================================================================ */

function AllEventsModal({
  open,
  onClose,
  events,
  onToggleDone,
  onEdit,
  onDelete,
  onAdd,
}: {
  open: boolean
  onClose: () => void
  events: CalendarEventItem[]
  onToggleDone: (id: string) => void
  onEdit: (ev: CalendarEventItem) => void
  onDelete: (id: string) => void
  onAdd: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | EventCategory>('all')
  /* 列表里的删除键原来点一下就删；这里和编辑弹窗一样先确认 */
  const [pendingDelete, setPendingDelete] = useState<CalendarEventItem | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return events.filter((e) => {
      if (filter !== 'all' && e.category !== filter) return false
      if (!q) return true
      return `${e.title} ${e.note ?? ''} ${e.dateKey}`.toLowerCase().includes(q)
    })
  }, [events, filter, query])

  const groups = useMemo(() => {
    const map: Record<string, CalendarEventItem[]> = {}
    for (const e of filtered) {
      if (!map[e.dateKey]) map[e.dateKey] = []
      map[e.dateKey].push(e)
    }
    return Object.keys(map)
      .sort((a, b) => b.localeCompare(a))
      .map((key) => ({ key, list: map[key].sort((a, b) => a.time.localeCompare(b.time)) }))
  }, [filtered])

  return (
    <>
      <CalDialog
        open={open}
        onClose={onClose}
        eyebrow="日程总览"
        title="全部事项"
        width={680}
        headExtra={
          <Button size="xs" onClick={onAdd}>
            <Plus />
            新增
          </Button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex min-w-[220px] flex-1 items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-faint" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索标题、备注或日期"
              aria-label="搜索全部事项"
              className="pl-8 pr-2.5"
              autoComplete="off"
            />
          </div>
          <div className="cal-filter-row" role="group" aria-label="按分类筛选全部事项">
            <button type="button" className="cal-filter-btn" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              <span className="cal-filter-dot" style={{ background: 'var(--cf-ink)' }} />
              全部
            </button>
            {CATEGORY_ORDER.map((cat) => (
              <button key={cat} type="button" className="cal-filter-btn" aria-pressed={filter === cat} onClick={() => setFilter(cat)}>
                <span className="cal-filter-dot" style={{ background: CATEGORY_META[cat].css }} />
                {CATEGORY_META[cat].label}
              </button>
            ))}
          </div>
        </div>

        {groups.length === 0 && <p className="rounded-[10px] border border-dashed border-line-strong px-3 py-8 text-center text-[11.5px] text-faint">没有匹配的事项。</p>}
        {groups.map(({ key, list }) => (
          <div key={key} className="mb-4">
            <div className="mb-1 flex items-center gap-1.5 border-b border-line pb-1 text-[11px] font-semibold tracking-[0.04em] text-faint">
              {key}
              <span className="font-mono text-[10px] font-normal">{list.length}</span>
            </div>
            {list.map((ev) => {
              const meta = CATEGORY_META[ev.category]
              const done = !!ev.done
              return (
                <div
                  key={ev.id}
                  className={`group flex items-center justify-between gap-2.5 rounded-[7px] px-2 py-1.5 hover:bg-wash ${done ? 'opacity-70' : ''
                    } ${ev.dateKey < formatDateKey(new Date()) ? 'opacity-65' : ''}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <button
                      type="button"
                      aria-label={`${done ? '恢复' : '完成'}：${ev.title}`}
                      aria-pressed={done}
                      onClick={() => onToggleDone(ev.id)}
                      className="grid h-4 w-4 flex-none place-items-center rounded-full border"
                      style={
                        done
                          ? { background: meta.css, borderColor: meta.css }
                          : { background: 'var(--cf-sheet)', borderColor: 'var(--cf-line-strong)' }
                      }
                    >
                      <Check className={`h-2.5 w-2.5 text-white ${done ? '' : 'opacity-0'}`} strokeWidth={2.2} />
                    </button>
                    <div className="flex min-w-0 flex-col gap-px">
                      <span className={`truncate text-[12.5px] font-semibold ${done ? 'text-faint line-through' : ''}`}>{ev.title}</span>
                      <span className="flex items-center gap-1.5 text-[10.5px] text-ink-muted">
                        <span className="font-mono">{ev.time}</span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-1 w-1 rounded-full" style={{ background: meta.css }} />
                          {meta.label}
                        </span>
                        {ev.repeat && ev.repeat !== 'none' && <span className="text-jade">{REPEAT_LABEL[ev.repeat]}</span>}
                        {ev.note && <span className="truncate">· {ev.note}</span>}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-px opacity-40 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <Button variant="ghost" size="icon-sm" onClick={() => onEdit(ev)} title="编辑" aria-label={`编辑：${ev.title}`}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setPendingDelete(ev)}
                      className="hover:text-danger"
                      title="删除"
                      aria-label={`删除：${ev.title}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </CalDialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null)
        }}
        title="删除这个事项？"
        description={pendingDelete ? `「${pendingDelete.title}」（${pendingDelete.dateKey} ${pendingDelete.time}）会从日历里移除，删掉就找不回来了。` : undefined}
        confirmText="删除"
        danger
        onConfirm={() => {
          if (pendingDelete) onDelete(pendingDelete.id)
          setPendingDelete(null)
        }}
      />
    </>
  )
}
