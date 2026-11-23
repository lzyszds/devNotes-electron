import { platform } from '../../../platform'
import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  MapPin,
  Umbrella,
  Wind,
  Droplets,
  Clock,
  Bell,
  RefreshCw,
  Briefcase,
  Compass,
  Plus,
  Check,
  Trash2,
  Edit3,
  X,
  Monitor,
  Heart,
  FileText,
  Coins,
  Cake,
  Star,
  Sparkles,
  Leaf,
  Timer,
  Play,
  Pause,
  RotateCcw,
  ShieldCheck,
  Search,
  Sun,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Moon,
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
import {
  formatDateKey,
  parseDateKey,
  getLunarDayDetail,
  getDayWorkStatus,
  isWeekSingleRest,
  getMondayOfWeek,
  findAuspiciousDays,
  AUSPICIOUS_TOPICS,
  type LunarDayDetail,
} from '../../../utils/lunarCalendar'
import { useToast } from '../../ui/Toast'
import { Select } from '../../ui'

type DetailedWeatherResult = CalendarDetailedWeatherResult
type CityCoord = CalendarCityCoord

type CalendarViewMode = 'month' | 'week' | 'day'
type CategoryFilter = 'all' | EventCategory

const CATEGORY_META: Record<
  EventCategory,
  {
    label: string
    dotColor: string
    pillBg: string
    pillText: string
    pillBorder: string
    checkBg: string
  }
> = {
  work: {
    label: '工作',
    dotColor: 'bg-[#F59E0B]',
    pillBg: 'bg-[#DBEAFE]/90',
    pillText: 'text-[#1D4ED8]',
    pillBorder: 'border-[#BFDBFE]',
    checkBg: 'bg-[#EC4899]',
  },
  life: {
    label: '生活',
    dotColor: 'bg-[#8B5CF6]',
    pillBg: 'bg-[#FEF3C7]/95',
    pillText: 'text-[#B45309]',
    pillBorder: 'border-[#FDE68A]',
    checkBg: 'bg-[#8B5CF6]',
  },
  important: {
    label: '重要',
    dotColor: 'bg-[#F97316]',
    pillBg: 'bg-[#FFE4E8]/95',
    pillText: 'text-[#E11D48]',
    pillBorder: 'border-[#FECDD3]',
    checkBg: 'bg-[#EC4899]',
  },
  reminder: {
    label: '提醒',
    dotColor: 'bg-[#10B981]',
    pillBg: 'bg-[#DCFCE7]/95',
    pillText: 'text-[#15803D]',
    pillBorder: 'border-[#BBF7D0]',
    checkBg: 'bg-[#22C55E]',
  },
}

const ICON_OPTIONS: { id: EventIconType; label: string }[] = [
  { id: 'monitor', label: '演示/会议' },
  { id: 'file', label: '文档/报告' },
  { id: 'clock', label: '久坐/定时' },
  { id: 'check', label: '打卡/运动' },
  { id: 'heart', label: '健康/体检' },
  { id: 'cake', label: '生日/纪念' },
  { id: 'coin', label: '节俗/财务' },
  { id: 'bell', label: '提醒/闹钟' },
  { id: 'star', label: '重要标记' },
]

function renderEventSmallIcon(type: EventIconType, className = 'w-3 h-3 shrink-0') {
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

/** 渲染精致彩色天气小图标 */
function WeatherColorIcon({
  code,
  isNight,
  size = 18,
}: {
  code: number
  isNight?: boolean
  size?: number
}) {
  if (isNight && code <= 2) {
    return (
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <Moon style={{ width: size * 0.85, height: size * 0.85 }} className="text-[#60A5FA] fill-[#93C5FD]" />
      </div>
    )
  }
  if (code === 0) {
    return (
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <Sun style={{ width: size, height: size }} className="text-[#F59E0B] fill-[#FBBF24]" />
      </div>
    )
  }
  if (code === 1 || code === 2) {
    return (
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <Sun
          style={{ width: size * 0.72, height: size * 0.72 }}
          className="text-[#F59E0B] fill-[#FBBF24] absolute -top-0.5 -left-0.5"
        />
        <Cloud
          style={{ width: size * 0.82, height: size * 0.82 }}
          className="text-[#60A5FA] fill-[#DBEAFE] relative translate-x-0.5 translate-y-0.5"
        />
      </div>
    )
  }
  if (code >= 51 && code <= 67) {
    return <CloudRain style={{ width: size, height: size }} className="text-[#3B82F6] fill-[#BFDBFE]" />
  }
  if (code >= 71 && code <= 86) {
    return <CloudSnow style={{ width: size, height: size }} className="text-[#38BDF8] fill-[#E0F2FE]" />
  }
  if (code >= 95) {
    return <CloudLightning style={{ width: size, height: size }} className="text-[#6366F1] fill-[#C7D2FE]" />
  }
  return <Cloud style={{ width: size, height: size }} className="text-[#60A5FA] fill-[#93C5FD]" />
}

/** 生成月视图 42 格（周一作为每周第一天，与设计稿一致） */
function buildMonthGrid(year: number, monthIndex: number): { date: Date; inMonth: boolean; detail: LunarDayDetail }[] {
  const firstDay = new Date(year, monthIndex, 1)
  // 周一=0 .. 周日=6
  const startOffset = (firstDay.getDay() + 6) % 7
  const startDate = new Date(year, monthIndex, 1 - startOffset)

  const cells: { date: Date; inMonth: boolean; detail: LunarDayDetail }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i)
    cells.push({
      date: d,
      inMonth: d.getMonth() === monthIndex && d.getFullYear() === year,
      detail: getLunarDayDetail(d),
    })
  }
  return cells
}

/** 生成周视图 7 天（周一到周日） */
function buildWeekGrid(selectedDate: Date): { date: Date; detail: LunarDayDetail }[] {
  const monday = getMondayOfWeek(selectedDate)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
    return { date: d, detail: getLunarDayDetail(d) }
  })
}

export default function CalendarTool() {
  const { showToast } = useToast()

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

  const setWorkScheduleMode = useCalendarStore((s) => s.setWorkScheduleMode)
  const toggleAnchorWeekRest = useCalendarStore((s) => s.toggleAnchorWeekRest)
  const setStandardSubMode = useCalendarStore((s) => s.setStandardSubMode)

  const setCityMode = useCalendarStore((s) => s.setCityMode)
  const setCity = useCalendarStore((s) => s.setCity)

  const todayDate = useMemo(() => new Date(), [])
  const todayKey = useMemo(() => formatDateKey(todayDate), [todayDate])

  // 当前游标年月与选中日期
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month')
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date())
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => formatDateKey(new Date()))
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')

  // 天气与自动定位状态
  const [weather, setWeather] = useState<DetailedWeatherResult | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [locatingAuto, setLocatingAuto] = useState(false)

  // 弹窗状态
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<CalendarEventItem | null>(null)
  const [allEventsModalOpen, setAllEventsModalOpen] = useState(false)
  const [timedTaskModalOpen, setTimedTaskModalOpen] = useState(false)
  const [almanacModalOpen, setAlmanacModalOpen] = useState(false)
  const [cityModalOpen, setCityModalOpen] = useState(false)

  // 定时任务倒计时实时刷新秒表
  const [nowTick, setNowTick] = useState<number>(() => Date.now())

  // 1. 拉取天气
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
          // 浏览器环境直连 Open-Meteo 兜底
          const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${targetCity.lat}&longitude=${targetCity.lon}` +
            `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation_probability,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,uv_index,visibility` +
            `&hourly=temperature_2m,weather_code` +
            `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
            `&timezone=Asia%2FShanghai&forecast_days=14`
          const resp = await fetch(url)
          const data = await resp.json()
          const nowStr = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`
          const dailyMap: DetailedWeatherResult['daily'] = {}
          const times: string[] = data?.daily?.time || []
          times.forEach((t, idx) => {
            dailyMap[t] = {
              date: t,
              weatherCode: Number(data.daily.weather_code?.[idx] ?? 2),
              weatherText: '多云',
              tempMax: Math.round(Number(data.daily.temperature_2m_max?.[idx] ?? 22)),
              tempMin: Math.round(Number(data.daily.temperature_2m_min?.[idx] ?? 15)),
              precipProb: Math.round(Number(data.daily.precipitation_probability_max?.[idx] ?? 20)),
            }
          })
          setWeather({
            ok: true,
            city: targetCity.name,
            updatedAt: nowStr,
            current: {
              temp: Math.round(Number(data?.current?.temperature_2m ?? 21)),
              feelsLike: Math.round(Number(data?.current?.apparent_temperature ?? 21)),
              weatherCode: Number(data?.current?.weather_code ?? 2),
              weatherText: '多云',
              precipProb: Math.round(Number(data?.current?.precipitation_probability ?? 65)),
              windDirection: '东南风',
              windSpeed: Math.round(Number(data?.current?.wind_speed_10m ?? 12)),
              humidity: Math.round(Number(data?.current?.relative_humidity_2m ?? 78)),
              aqi: 32,
              aqiLevel: '空气优',
              uvIndex: 4,
              pressure: 1016,
              visibilityKm: 12,
            },
            hourly: [
              { time: '', hourLabel: '现在', temp: 21, weatherCode: 2, weatherText: '多云' },
              { time: '', hourLabel: '12时', temp: 22, weatherCode: 1, weatherText: '少云' },
              { time: '', hourLabel: '15时', temp: 24, weatherCode: 0, weatherText: '晴' },
              { time: '', hourLabel: '18时', temp: 22, weatherCode: 2, weatherText: '多云' },
              { time: '', hourLabel: '21时', temp: 19, weatherCode: 1, weatherText: '少云', isNight: true },
            ],
            daily: dailyMap,
          })
        }
      } catch {
        /* ignore */
      } finally {
        setWeatherLoading(false)
      }
    },
    [city]
  )

  // 2. 自动模式下通过主进程 DNS 泄漏探测获取真实国内城市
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
            showToast(
              `📍 已通过 ${geo.via} 定位到：${geo.city}${geo.ip ? ` (${geo.ip})` : ''}`,
              'default'
            )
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

  // 挂载时：若为自动模式则执行一次 DNS 泄漏真实定位并拉取天气，手动模式直接拉天气
  useEffect(() => {
    if (cityMode === 'auto') {
      void triggerAutoLocate(true)
    } else {
      void refreshWeather(city)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /*
   * 倒计时秒表：真正的触发已挪到 DashboardLayout 的 useAppReminderRunner，
   * 离开日历页也能响。这里只刷 nowTick 给弹窗 / 顶栏倒计时用。
   */
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // 当前月视图网格
  const cursorYear = cursorDate.getFullYear()
  const cursorMonth = cursorDate.getMonth()
  const monthCells = useMemo(
    () => buildMonthGrid(cursorYear, cursorMonth),
    [cursorYear, cursorMonth]
  )

  const selectedDateObj = useMemo(() => parseDateKey(selectedDateKey), [selectedDateKey])
  const selectedLunar = useMemo(() => getLunarDayDetail(selectedDateObj), [selectedDateObj])
  const weekCells = useMemo(() => buildWeekGrid(selectedDateObj), [selectedDateObj])

  // 按日期聚合经过分类过滤后的事项
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEventItem[]> = {}
    for (const ev of events) {
      if (categoryFilter !== 'all' && ev.category !== categoryFilter) continue
      if (!map[ev.dateKey]) map[ev.dateKey] = []
      map[ev.dateKey].push(ev)
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.time.localeCompare(b.time))
    }
    return map
  }, [events, categoryFilter])

  // 右侧「今日事项 / 选中日事项」列表
  const activeDayEvents = useMemo(() => {
    const list = events.filter((e) => e.dateKey === selectedDateKey)
    return list.sort((a, b) => a.time.localeCompare(b.time))
  }, [events, selectedDateKey])

  // 工作安排：计算选中周与下一周是单休还是双休，以及选中周 7 天上班/休息状态
  const workSummary = useMemo(() => {
    const curSingle = isWeekSingleRest({
      targetDate: selectedDateObj,
      ...workSchedule,
    })
    const nextWeekDate = new Date(
      selectedDateObj.getFullYear(),
      selectedDateObj.getMonth(),
      selectedDateObj.getDate() + 7
    )
    const nextSingle = isWeekSingleRest({
      targetDate: nextWeekDate,
      ...workSchedule,
    })
    const monday = getMondayOfWeek(selectedDateObj)
    const weekDays = ['一', '二', '三', '四', '五', '六', '日'].map((label, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
      const status = getDayWorkStatus(d, workSchedule)
      return {
        label,
        dateKey: formatDateKey(d),
        isWork: status === 'work',
        isSelected: formatDateKey(d) === selectedDateKey,
      }
    })
    return {
      curLabel: curSingle ? '单休' : '双休',
      nextLabel: nextSingle ? '单休' : '双休',
      weekDays,
    }
  }, [selectedDateObj, selectedDateKey, workSchedule])

  // 导航：上月/下月（或上周/下周、上日/下日）
  const handlePrev = () => {
    if (viewMode === 'month') {
      setCursorDate(new Date(cursorYear, cursorMonth - 1, 1))
    } else if (viewMode === 'week') {
      const prev = new Date(selectedDateObj.getFullYear(), selectedDateObj.getMonth(), selectedDateObj.getDate() - 7)
      setCursorDate(prev)
      setSelectedDateKey(formatDateKey(prev))
    } else {
      const prev = new Date(selectedDateObj.getFullYear(), selectedDateObj.getMonth(), selectedDateObj.getDate() - 1)
      setCursorDate(prev)
      setSelectedDateKey(formatDateKey(prev))
    }
  }

  const handleNext = () => {
    if (viewMode === 'month') {
      setCursorDate(new Date(cursorYear, cursorMonth + 1, 1))
    } else if (viewMode === 'week') {
      const next = new Date(selectedDateObj.getFullYear(), selectedDateObj.getMonth(), selectedDateObj.getDate() + 7)
      setCursorDate(next)
      setSelectedDateKey(formatDateKey(next))
    } else {
      const next = new Date(selectedDateObj.getFullYear(), selectedDateObj.getMonth(), selectedDateObj.getDate() + 1)
      setCursorDate(next)
      setSelectedDateKey(formatDateKey(next))
    }
  }

  const handleGoToday = () => {
    const now = new Date()
    setCursorDate(now)
    setSelectedDateKey(formatDateKey(now))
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

  // 最近的间隔型定时任务（如久坐提醒）倒计时文本
  const activeIntervalTask = useMemo(
    () => timedTasks.find((t) => t.enabled && t.mode === 'interval'),
    [timedTasks]
  )
  const intervalCountdownText = useMemo(() => {
    if (!activeIntervalTask?.nextFireAt) return null
    const remainSec = Math.max(0, Math.floor((activeIntervalTask.nextFireAt - nowTick) / 1000))
    const mm = String(Math.floor(remainSec / 60)).padStart(2, '0')
    const ss = String(remainSec % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }, [activeIntervalTask, nowTick])

  const wCur = weather?.current ?? {
    temp: 21,
    feelsLike: 20,
    weatherCode: 2,
    weatherText: '多云',
    precipProb: 65,
    windDirection: '东南风',
    windSpeed: 12,
    humidity: 78,
    aqi: 32,
    aqiLevel: '空气优',
    uvIndex: 4,
    pressure: 1016,
    visibilityKm: 12,
  }
  const wHourly = weather?.hourly?.length
    ? weather.hourly
    : [
        { time: '', hourLabel: '现在', temp: 21, weatherCode: 2, weatherText: '多云' },
        { time: '', hourLabel: '12时', temp: 22, weatherCode: 1, weatherText: '少云' },
        { time: '', hourLabel: '15时', temp: 24, weatherCode: 0, weatherText: '晴' },
        { time: '', hourLabel: '18时', temp: 22, weatherCode: 2, weatherText: '多云' },
        { time: '', hourLabel: '21时', temp: 19, weatherCode: 1, weatherText: '少云', isNight: true },
      ]

  return (
    <div className="h-full w-full bg-[#FBFBFA] text-[#191918] flex flex-row overflow-hidden select-none p-2 gap-4">
      {/* ================= 左侧：日历主面板 ================= */}
      <div className="flex-1 min-w-0 bg-white rounded-2xl border border-[#E6E6E3] shadow-xs flex flex-col overflow-hidden px-5 py-4">
        {/* 1. 顶部标题与视图切换栏 */}
        <div className="flex items-center justify-between gap-3 flex-shrink-0">
          <div>
            <h1 className="text-[22px] font-bold text-[#191918] tracking-tight leading-tight">
              日历
            </h1>
            <p className="text-xs text-[#787774] mt-0.5">
              记录每一天，规划更好的生活
            </p>
          </div>

          {/* 视图切换胶囊：月视图 / 周视图 / 日视图 */}
          <div className="flex items-center bg-[#F3F3F1] p-1 rounded-lg border border-[#E6E6E3]">
            {(
              [
                { id: 'month', label: '月视图' },
                { id: 'week', label: '周视图' },
                { id: 'day', label: '日视图' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-[#1C1C1C] text-white font-semibold shadow-2xs'
                      : 'text-[#787774] hover:text-[#191918]'
                  }`}
                >
                  <CalendarIcon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </div>

          {/* 年月切换与今天按钮 */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handlePrev}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:text-[#191918] hover:bg-[#F3F3F1] transition-colors cursor-pointer"
                title="上一页"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-[15px] font-bold text-[#191918] min-w-[104px] text-center tracking-tight">
                {cursorYear}年{cursorMonth + 1}月
              </span>
              <button
                type="button"
                onClick={handleNext}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:text-[#191918] hover:bg-[#F3F3F1] transition-colors cursor-pointer"
                title="下一页"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleGoToday}
              className="px-3 py-1.5 rounded-lg bg-[#F3F3F1] border border-[#E6E6E3] hover:bg-[#EAEAE7] text-[#191918] text-xs font-semibold transition-colors cursor-pointer"
            >
              今天
            </button>
          </div>
        </div>

        {/* 2. 分类筛选胶囊栏 + 定时提醒状态快捷入口 */}
        <div className="flex items-center justify-between gap-2 mt-3.5 mb-2.5 flex-shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer ${
                categoryFilter === 'all'
                  ? 'bg-[#1C1C1C] text-white font-semibold'
                  : 'bg-[#F3F3F1] text-[#787774] hover:bg-[#EAEAE7]'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${categoryFilter === 'all' ? 'bg-white' : 'bg-[#1C1C1C]'}`} />
              <span>全部</span>
            </button>

            {(Object.keys(CATEGORY_META) as EventCategory[]).map((cat) => {
              const meta = CATEGORY_META[cat]
              const active = categoryFilter === cat
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(active ? 'all' : cat)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-[#1C1C1C] text-white font-semibold'
                      : 'bg-[#F3F3F1] text-[#787774] hover:bg-[#EAEAE7]'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${meta.dotColor}`} />
                  <span>{meta.label}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            {/* 定时提醒（久坐提醒等）胶囊按钮 */}
            <button
              type="button"
              onClick={() => setTimedTaskModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#059669] border border-[#A7F3D0]/70 text-xs font-medium transition-colors cursor-pointer"
              title="管理久坐提醒等循环定时任务"
            >
              <Timer className="w-3.5 h-3.5" />
              <span>
                {activeIntervalTask
                  ? `${activeIntervalTask.title} ${intervalCountdownText || `${activeIntervalTask.intervalMinutes}m`}`
                  : '定时提醒'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openAddEventForDate(selectedDateKey)}
              className="flex items-center gap-1 px-3 py-1 rounded-lg bg-[#1C1C1C] hover:bg-neutral-800 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>记事项</span>
            </button>
          </div>
        </div>

        {/* 3. 视图主体区域 */}
        {viewMode === 'month' && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* 星期表头 */}
            <div className="grid grid-cols-7 pb-2 text-center text-xs font-medium text-[#787774] flex-shrink-0">
              {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            {/* 6行 x 7列 日历网格 */}
            <div className="flex-1 grid grid-cols-7 grid-rows-6 gap-1.5 min-h-0">
              {monthCells.map(({ date, inMonth, detail }) => {
                const dKey = detail.dateKey
                const isToday = dKey === todayKey
                const isSelected = dKey === selectedDateKey
                const cellEvents = eventsByDate[dKey] || []
                const dayWeather = weather?.daily?.[dKey]
                const workStatus = getDayWorkStatus(date, workSchedule)

                // 当天有事项或为今天时展示右上角圆点
                const hasImportant = cellEvents.some((e) => e.category === 'important')
                const hasReminder = cellEvents.some((e) => e.category === 'reminder')

                return (
                  <div
                    key={dKey}
                    onClick={() => {
                      setSelectedDateKey(dKey)
                      if (!inMonth) {
                        setCursorDate(new Date(date.getFullYear(), date.getMonth(), 1))
                      }
                    }}
                    onDoubleClick={() => openAddEventForDate(dKey)}
                    className={`group relative rounded-xl p-2 flex flex-col justify-between transition-all cursor-pointer overflow-hidden border ${
                      isSelected
                        ? 'bg-[#F3F3F1] border-[#1C1C1C] shadow-2xs'
                        : inMonth
                        ? 'bg-[#FBFBFA] hover:bg-white border-[#EAEAE7] hover:border-[#D4D4D0]'
                        : 'bg-[#F3F3F1]/50 border-transparent text-[#9A9996]'
                    }`}
                  >
                    {/* 上半部：公历日 + 农历/节气/节日 + 右上角状态点/法定假标 */}
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <div
                          className={`text-[15px] font-bold leading-none ${
                            !inMonth
                              ? 'text-[#9A9996]'
                              : 'text-[#191918]'
                          }`}
                        >
                          {detail.solarDay}
                        </div>
                        <div
                          className={`text-[11px] mt-1 truncate leading-none ${
                            detail.cellSubType === 'festival'
                              ? 'text-[#EF4444] font-medium'
                              : detail.cellSubType === 'solarTerm'
                              ? 'text-[#3B82F6] font-medium'
                              : !inMonth
                              ? 'text-[#9A9996]'
                              : 'text-[#787774]'
                          }`}
                        >
                          {detail.cellSubText}
                        </div>
                      </div>

                      {/* 右上角：法定休/班 或 提醒圆点 */}
                      <div className="flex items-center gap-1 shrink-0">
                        {detail.statutory ? (
                          <span
                            className={`text-[9px] font-bold px-1 py-0.2 rounded ${
                              detail.statutory.type === 'rest'
                                ? 'bg-[#FFE4E6] text-[#E11D48]'
                                : 'bg-[#F3F3F1] text-[#787774]'
                            }`}
                          >
                            {detail.statutory.type === 'rest' ? '休' : '班'}
                          </span>
                        ) : isToday || isSelected || hasImportant ? (
                          <span className="w-2 h-2 rounded-full bg-[#1C1C1C]" />
                        ) : hasReminder ? (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                        ) : inMonth && ( date.getDay() === 6 || date.getDay() === 0 ) ? (
                          <span
                            className={`w-1.5 h-1.5 rounded-full opacity-60 ${
                              workStatus === 'work' ? 'bg-[#60A5FA]' : 'bg-[#A855F7]'
                            }`}
                            title={workStatus === 'work' ? '上班日（大小周）' : '休息日'}
                          />
                        ) : null}
                      </div>
                    </div>

                    {/* 下半部：优先展示事项胶囊；若无事项或有余量则展示当天天气预报温度 */}
                    <div className="mt-1 flex flex-col gap-1 min-w-0">
                      {cellEvents.length > 0 ? (
                        cellEvents.slice(0, 1).map((ev) => {
                          const catMeta = CATEGORY_META[ev.category]
                          return (
                            <div
                              key={ev.id}
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedDateKey(dKey)
                                openEditEvent(ev)
                              }}
                              className={`w-full px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 truncate border ${catMeta.pillBg} ${catMeta.pillText} ${catMeta.pillBorder} ${
                                ev.done ? 'opacity-75' : ''
                              }`}
                              title={`${ev.title} (${ev.time})`}
                            >
                              {renderEventSmallIcon(ev.iconType, 'w-3 h-3 shrink-0')}
                              <span className="truncate">{ev.title}</span>
                              {cellEvents.length > 1 && (
                                <span className="ml-auto text-[10px] opacity-75">
                                  +{cellEvents.length - 1}
                                </span>
                              )}
                            </div>
                          )
                        })
                      ) : dayWeather && inMonth ? (
                        <div className="flex items-center gap-1 text-[11px] text-[#475569] font-medium px-0.5">
                          <WeatherColorIcon code={dayWeather.weatherCode} size={15} />
                          <span>
                            {dayWeather.tempMax}°/{dayWeather.tempMin}°
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* 周视图 */}
        {viewMode === 'week' && (
          <div className="flex-1 grid grid-cols-7 gap-2 min-h-0 pt-1">
            {weekCells.map(({ date, detail }) => {
              const dKey = detail.dateKey
              const isSelected = dKey === selectedDateKey
              const isToday = dKey === todayKey
              const dayEvents = eventsByDate[dKey] || []
              const dayWeather = weather?.daily?.[dKey]
              const workStatus = getDayWorkStatus(date, workSchedule)

              return (
                <div
                  key={dKey}
                  onClick={() => setSelectedDateKey(dKey)}
                  className={`rounded-2xl border p-3 flex flex-col min-h-0 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#F3F3F1] border-[#1C1C1C] shadow-xs'
                      : 'bg-[#FBFBFA] hover:bg-white border-[#E6E6E3]'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-black/[0.05] pb-2 mb-2">
                    <div>
                      <div className="text-xs text-[#787774]">{detail.weekdayCN}</div>
                      <div className="text-lg font-bold text-[#191918] flex items-center gap-1.5">
                        <span>{detail.solarDay}</span>
                        {isToday && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#1C1C1C] text-white">
                            今
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#787774]">{detail.cellSubText}</div>
                    </div>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                        workStatus === 'work'
                          ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                          : 'bg-[#F3E8FF] text-[#7E22CE]'
                      }`}
                    >
                      {workStatus === 'work' ? '班' : '休'}
                    </span>
                  </div>

                  {dayWeather && (
                    <div className="flex items-center justify-between bg-white/80 rounded-lg px-2 py-1.5 mb-2 border border-black/[0.04] text-xs">
                      <WeatherColorIcon code={dayWeather.weatherCode} size={16} />
                      <span className="text-[#787774] font-medium">
                        {dayWeather.tempMax}°/{dayWeather.tempMin}°
                      </span>
                    </div>
                  )}

                  <div className="flex-1 overflow-y-auto space-y-1.5">
                    {dayEvents.map((ev) => {
                      const meta = CATEGORY_META[ev.category]
                      return (
                        <div
                          key={ev.id}
                          onClick={(e) => {
                            e.stopPropagation()
                            openEditEvent(ev)
                          }}
                          title={`${ev.time} [${meta.label}] ${ev.title}`}
                          className={`px-2 py-1.5 rounded-lg border text-xs transition-all hover:brightness-95 hover:shadow-xs cursor-pointer ${meta.pillBg} ${meta.pillText} ${meta.pillBorder}`}
                        >
                          {/* 顶部时间与分类 */}
                          <div className="flex items-center justify-between text-[10px] opacity-75 mb-1 leading-none">
                            <span className="font-mono tracking-tight font-medium">{ev.time}</span>
                            <span className="text-[9px] px-1 py-0.5 rounded bg-black/[0.04] leading-none">
                              {meta.label}
                            </span>
                          </div>
                          {/* 事项标题与图标：items-start 确保多行文本时图标始终顶对齐首行，避免居中漂移；限制最多 2 行并使用 11px font-medium */}
                          <div className="flex items-start gap-1 min-w-0">
                            {renderEventSmallIcon(ev.iconType, 'w-3 h-3 shrink-0 mt-0.5 opacity-80')}
                            <span
                              className={`text-[11px] font-medium leading-snug line-clamp-2 break-all ${
                                ev.done ? 'line-through opacity-60' : ''
                              }`}
                            >
                              {ev.title}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                    {dayEvents.length === 0 && (
                      <div className="text-[11px] text-[#9A9996] text-center py-6">
                        无事项
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      openAddEventForDate(dKey)
                    }}
                    className="mt-2 w-full py-1.5 rounded-lg border border-dashed border-[#D4D4D0] hover:border-[#1C1C1C] text-[11px] text-[#787774] hover:text-[#191918] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>添加</span>
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* 日视图 */}
        {viewMode === 'day' && (
          <div className="flex-1 flex flex-col gap-3 min-h-0 pt-1 overflow-y-auto pr-1">
            <div className="rounded-2xl bg-[#FBFBFA] border border-[#E6E6E3] p-4 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-extrabold text-[#191918]">
                    {selectedLunar.dateKey}
                  </span>
                  <span className="text-sm font-semibold text-[#191918]">
                    {selectedLunar.weekdayCN}
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      getDayWorkStatus(selectedDateObj, workSchedule) === 'work'
                        ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                        : 'bg-[#F3E8FF] text-[#7E22CE]'
                    }`}
                  >
                    {getDayWorkStatus(selectedDateObj, workSchedule) === 'work'
                      ? '上班日'
                      : '休息日'}
                  </span>
                </div>
                <div className="text-xs text-[#787774] mt-1">
                  农历 {selectedLunar.lunarFullText} · {selectedLunar.ganZhiYear}({selectedLunar.zodiac})年{' '}
                  {selectedLunar.ganZhiMonth}月 {selectedLunar.ganZhiDay}日 · 纳音{selectedLunar.naYin} ·{' '}
                  {selectedLunar.chongSha}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAlmanacModalOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#E6E6E3] text-xs font-semibold text-[#191918] hover:bg-[#F3F3F1] transition-colors cursor-pointer"
              >
                老黄历 · 择吉看日子 &gt;
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 flex-1 min-h-0">
              {/* 当日日程列表 */}
              <div className="rounded-2xl border border-[#E6E6E3] bg-[#FBFBFA] p-4 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-bold text-[#191918]">当日日程与提醒</span>
                  <button
                    type="button"
                    onClick={() => openAddEventForDate(selectedDateKey)}
                    className="text-xs text-[#191918] font-semibold flex items-center gap-1 cursor-pointer hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" /> 新增事项
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto space-y-2">
                  {activeDayEvents.map((ev) => {
                    const meta = CATEGORY_META[ev.category]
                    return (
                      <div
                        key={ev.id}
                        className="p-3 rounded-xl bg-white border border-[#E6E6E3] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleEventDone(ev.id)}
                            className={`w-5 h-5 rounded-md flex items-center justify-center cursor-pointer ${
                              ev.done
                                ? `${meta.checkBg} text-white`
                                : 'border border-[#D4D4D0] bg-white'
                            }`}
                          >
                            {ev.done && <Check className="w-3.5 h-3.5" />}
                          </button>
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-semibold truncate ${
                                ev.done ? 'line-through text-[#9A9996]' : 'text-[#191918]'
                              }`}
                            >
                              {ev.title}
                            </div>
                            <div className="text-[11px] text-[#787774]">
                              {ev.time} · {meta.label}
                              {ev.note ? ` · ${ev.note}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditEvent(ev)}
                            className="p-1.5 rounded-lg text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteEvent(ev.id)}
                            className="p-1.5 rounded-lg text-[#EF4444] hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {activeDayEvents.length === 0 && (
                    <div className="py-12 text-center text-xs text-[#9A9996]">
                      当日暂无安排，点击右上角「新增事项」记录今天
                    </div>
                  )}
                </div>
              </div>

              {/* 十二时辰吉凶速览 */}
              <div className="rounded-2xl border border-[#E6E6E3] bg-[#FBFBFA] p-4 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-bold text-[#191918]">
                    十二时辰吉凶 ({selectedLunar.zhiShen} · {selectedLunar.zhiShenLuck})
                  </span>
                  <span className="text-[11px] text-[#787774]">建除十二神：{selectedLunar.jianChu}日</span>
                </div>
                <div className="grid grid-cols-3 gap-2 flex-1">
                  {selectedLunar.shiChen.map((sc) => (
                    <div
                      key={sc.zhi}
                      className="rounded-xl bg-white border border-[#E6E6E3] px-2.5 py-2 flex items-center justify-between"
                    >
                      <div>
                        <div className="text-xs font-bold text-[#191918]">{sc.ganZhi}时</div>
                        <div className="text-[10px] text-[#787774]">{sc.timeRange}</div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                          sc.isLucky
                            ? 'bg-[#DCFCE7] text-[#15803D]'
                            : 'bg-[#FEE2E2] text-[#DC2626]'
                        }`}
                      >
                        {sc.isLucky ? '吉' : '凶'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. 底部状态图例栏 */}
        <div className="pt-3 mt-2 border-t border-[#EAEAE7] flex items-center justify-between text-xs text-[#787774] flex-shrink-0">
          <div className="flex items-center gap-5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#1C1C1C]" />
              <span>今天</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E]" />
              <span>节假日</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#93C5FD]" />
              <span>上班日</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#A855F7]" />
              <span>休息日</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#22C55E]" />
              <span>有提醒</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
              <span>待任务</span>
            </div>
          </div>

          <div className="text-[11px] text-[#9A9996] hidden xl:block">
            双击任意日期格子可快速添加提醒事项
          </div>
        </div>
      </div>

      {/* ================= 右侧：天气 + 今日事项 + 工作安排 + 黄历看日子 ================= */}
      <div className="w-[325px] xl:w-[345px] flex-shrink-0 flex flex-col gap-3 overflow-y-auto no-scrollbar">
        {/* 1. 天气详情卡片 */}
        <div className="rounded-2xl bg-gradient-to-br from-[#D8EAFF] via-[#E8F2FF] to-[#F5F9FF] border border-[#C7DFFF] p-4 relative overflow-hidden shadow-[0_2px_10px_rgba(37,99,235,0.06)] flex-shrink-0">
          {/* 右上角插画背景：暖阳 + 云朵 + 城市天际线剪影 */}
          <div className="pointer-events-none absolute top-2 right-2 w-36 h-28 select-none">
            {/* 城市剪影 */}
            <svg viewBox="0 0 160 110" className="w-full h-full opacity-90">
              <defs>
                <linearGradient id="skySun" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FDE047" />
                  <stop offset="100%" stopColor="#F59E0B" />
                </linearGradient>
                <linearGradient id="citySil" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#BFDBFE" stopOpacity="0.1" />
                </linearGradient>
              </defs>
              {/* 东方明珠/高塔天际线剪影 */}
              <path
                d="M70 95 L70 65 L78 65 L78 95 Z M84 95 L84 52 L94 52 L94 95 Z M102 95 L102 60 L114 60 L114 95 Z M130 95 L133 42 L135 22 L137 42 L140 95 Z M118 95 L118 68 L127 68 L127 95 Z"
                fill="url(#citySil)"
              />
              <circle cx="135" cy="48" r="6" fill="#93C5FD" fillOpacity="0.4" />
              <circle cx="135" cy="66" r="8" fill="#93C5FD" fillOpacity="0.35" />
              {/* 太阳光晕与本体 */}
              <circle cx="98" cy="38" r="24" fill="#FEF08A" fillOpacity="0.45" />
              <circle cx="98" cy="38" r="17" fill="url(#skySun)" />
              {/* 柔白云朵 */}
              <path
                d="M42 74 C32 74 26 67 27 58 C28 50 35 45 43 46 C47 36 58 31 69 34 C79 37 85 46 84 55 C91 56 96 62 95 68 C94 74 88 74 82 74 Z"
                fill="#FFFFFF"
                fillOpacity="0.92"
              />
            </svg>
          </div>

          {/* 顶部：城市切换按钮 & 实时更新时间 */}
          <div className="relative z-10 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setCityModalOpen(true)}
              className="flex items-center gap-1 text-xs font-bold text-[#191918] hover:text-[#1C1C1C] transition-colors cursor-pointer"
              title={`当前模式：${cityMode === 'auto' ? 'DNS 泄漏自动定位' : '手动选择'} (${city.via || ''})`}
            >
              <MapPin className="w-3.5 h-3.5 text-[#191918]" />
              <span>{city.name}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#787774]" />
            </button>

            <button
              type="button"
              onClick={() =>
                cityMode === 'auto' ? void triggerAutoLocate(false) : void refreshWeather(city)
              }
              className="text-[11px] text-[#787774] hover:text-[#191918] flex items-center gap-1 cursor-pointer"
              title="点击立即刷新天气与定位"
            >
              <span>实时更新 · {weather?.updatedAt || '09:42'}</span>
            </button>
          </div>

          {/* 大号温度 + 天气状况 + 空气质量 */}
          <div className="relative z-10 mt-2">
            <div className="text-[44px] font-extrabold text-[#191918] leading-none tracking-tight">
              {wCur.temp}°
            </div>
            <div className="text-sm font-bold text-[#191918] mt-1">
              {wCur.weatherText}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                <Leaf className="w-3.5 h-3.5 fill-[#22C55E] text-[#16A34A]" />
                {wCur.aqiLevel} {wCur.aqi}
              </span>
              <span className="text-[11px] text-[#787774]">
                体感 {wCur.feelsLike}° · UV {wCur.uvIndex}
              </span>
            </div>
          </div>

          {/* 3栏核心气象指标（降雨概率 / 风速风向 / 湿度） */}
          <div className="relative z-10 mt-3 bg-white/70 backdrop-blur-xs rounded-xl px-3 py-2 grid grid-cols-3 gap-1 border border-white/80">
            <div className="flex items-center gap-1.5">
              <Umbrella className="w-4 h-4 text-[#3B82F6] shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] text-[#787774] leading-tight">降雨概率</div>
                <div className="text-xs font-bold text-[#191918]">{wCur.precipProb}%</div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Wind className="w-4 h-4 text-[#3B82F6] shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] text-[#787774] leading-tight truncate">
                  {wCur.windDirection}
                </div>
                <div className="text-xs font-bold text-[#191918]">{wCur.windSpeed} km/h</div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Droplets className="w-4 h-4 text-[#3B82F6] shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] text-[#787774] leading-tight">湿度</div>
                <div className="text-xs font-bold text-[#191918]">{wCur.humidity}%</div>
              </div>
            </div>
          </div>

          {/* 逐时段天气预报横排（现在、12时、15时、18时、21时） */}
          <div className="relative z-10 mt-3 pt-2.5 border-t border-[#BFDBFE]/50 grid grid-cols-5 gap-1 text-center">
            {wHourly.slice(0, 5).map((h: CalendarHourlyWeatherItem, i: number) => (
              <div key={i} className="flex flex-col items-center gap-1">
                <span className="text-[11px] text-[#787774]">{h.hourLabel}</span>
                <WeatherColorIcon code={h.weatherCode} isNight={h.isNight} size={20} />
                <span className="text-xs font-bold text-[#191918]">{h.temp}°</span>
              </div>
            ))}
          </div>
        </div>

        {/* 2. 今日事项（或当前选中日事项）卡片 */}
        <div className="rounded-2xl bg-white border border-[#E6E6E3] p-3.5 shadow-2xs flex-shrink-0">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#191918]" />
              <span className="text-[13px] font-bold text-[#191918]">
                {selectedDateKey === todayKey
                  ? '今日事项'
                  : `${selectedLunar.solarMonth}月${selectedLunar.solarDay}日事项`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openAddEventForDate(selectedDateKey)}
                className="text-xs text-[#191918] hover:underline font-semibold cursor-pointer"
              >
                + 新增
              </button>
              <button
                type="button"
                onClick={() => setAllEventsModalOpen(true)}
                className="text-xs text-[#787774] hover:text-[#191918] flex items-center cursor-pointer"
              >
                <span>全部</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {activeDayEvents.slice(0, 4).map((ev) => {
              const meta = CATEGORY_META[ev.category]
              const isRecurring = ev.repeat && ev.repeat !== 'none'
              return (
                <div
                  key={ev.id}
                  onClick={() => openEditEvent(ev)}
                  className="px-3 py-2 rounded-xl bg-[#FBFBFA] border border-[#EAEAE7] hover:bg-[#F3F3F1] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleEventDone(ev.id)
                      }}
                      className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        ev.done
                          ? `${meta.checkBg} text-white`
                          : 'border border-[#D4D4D0] bg-white hover:border-[#1C1C1C]'
                      }`}
                    >
                      {ev.done && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </button>
                    <span
                      className={`text-xs font-medium truncate ${
                        ev.done ? 'text-[#787774] line-through' : 'text-[#191918]'
                      }`}
                    >
                      {ev.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono text-[#787774]">{ev.time}</span>
                    {isRecurring ? (
                      <RefreshCw className="w-3.5 h-3.5 text-[#3B82F6]" />
                    ) : (
                      <Bell
                        className={`w-3.5 h-3.5 ${
                          ev.remindEnabled ? 'text-[#F59E0B] fill-[#FDE68A]' : 'text-[#9A9996]'
                        }`}
                      />
                    )}
                  </div>
                </div>
              )
            })}

            {activeDayEvents.length === 0 && (
              <div className="py-4 text-center text-xs text-[#9A9996] bg-[#FBFBFA] border border-dashed border-[#E6E6E3] rounded-xl">
                当天暂无事项，点击「+ 新增」添加提醒
              </div>
            )}
          </div>
        </div>

        {/* 3. 工作安排（大小周 / 单双休自动记录与切换）卡片 */}
        <div className="rounded-2xl bg-white border border-[#E6E6E3] p-3.5 shadow-2xs flex-shrink-0">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#191918]" />
              <span className="text-[13px] font-bold text-[#191918]">工作安排</span>
            </div>

            {/* 大小周 / 单双休 二选一切换胶囊 */}
            <div className="flex items-center bg-[#F3F3F1] p-0.5 rounded-lg border border-[#E6E6E3]">
              <button
                type="button"
                onClick={() => setWorkScheduleMode('big-small')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                  workSchedule.mode === 'big-small'
                    ? 'bg-[#1C1C1C] text-white font-semibold shadow-2xs'
                    : 'text-[#787774] hover:text-[#191918]'
                }`}
              >
                <CalendarIcon className="w-3 h-3" />
                <span>大小周</span>
              </button>
              <button
                type="button"
                onClick={() => setWorkScheduleMode('standard-Weekend')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer ${
                  workSchedule.mode === 'standard-Weekend'
                    ? 'bg-[#1C1C1C] text-white font-semibold shadow-2xs'
                    : 'text-[#787774] hover:text-[#191918]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
                <span>单双休</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#FBFBFA] border border-[#EAEAE7] p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-[#F3F3F1] border border-[#E6E6E3] flex items-center justify-center text-[#191918]">
                  <Briefcase className="w-3.5 h-3.5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-[#191918]">
                    本周：{workSummary.curLabel}
                  </div>
                  <div className="text-[11px] text-[#787774] mt-0.5">
                    下周：{workSummary.nextLabel}
                  </div>
                </div>
              </div>

              {/* 切换基准周单/双休（或单双休模式下的双休/单休切换） */}
              {workSchedule.mode === 'big-small' ? (
                <button
                  type="button"
                  onClick={toggleAnchorWeekRest}
                  className="text-[11px] px-2 py-1 rounded-lg bg-white border border-[#E6E6E3] hover:bg-[#F3F3F1] text-[#191918] font-medium transition-colors cursor-pointer"
                  title="点击翻转本周是单休还是双休，后续周自动交替推算"
                >
                  翻转本周期
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setStandardSubMode(
                      workSchedule.standardSubMode === 'double' ? 'single' : 'double'
                    )
                  }
                  className="text-[11px] px-2 py-1 rounded-lg bg-white border border-[#E6E6E3] hover:bg-[#F3F3F1] text-[#191918] font-medium transition-colors cursor-pointer"
                >
                  切换为{workSchedule.standardSubMode === 'double' ? '固定单休' : '标准双休'}
                </button>
              )}
            </div>

            {/* 周一至周日工作/休息圆点轨道 */}
            <div className="mt-3 pt-2 border-t border-[#EAEAE7]">
              <div className="relative flex items-center justify-between px-2">
                <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-[2px] bg-[#E6E6E3]" />
                {workSummary.weekDays.map((wd) => (
                  <div
                    key={wd.dateKey}
                    onClick={() => setSelectedDateKey(wd.dateKey)}
                    className="relative z-10 flex flex-col items-center cursor-pointer"
                    title={`${wd.dateKey} 周${wd.label}：${wd.isWork ? '上班日' : '休息日'}`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full transition-transform ${
                        wd.isSelected ? 'scale-125 ring-2 ring-[#1C1C1C]/25 ' : ''
                      }${wd.isWork ? 'bg-[#1C1C1C]' : 'bg-[#D4D4D0]'}`}
                    />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between px-1.5 mt-1.5 text-[10px] text-[#787774]">
                {workSummary.weekDays.map((wd) => (
                  <span
                    key={wd.dateKey}
                    className={wd.isSelected ? 'text-[#191918] font-bold' : ''}
                  >
                    {wd.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 4. 黄历 · 看日子 卡片 */}
        <div
          onClick={() => setAlmanacModalOpen(true)}
          className="rounded-2xl bg-gradient-to-br from-[#FFFDFB] via-[#FFF9F5] to-[#FEF4EE] border border-[#F5E6DC] p-3.5 shadow-2xs cursor-pointer hover:border-[#FDBA74] transition-all flex-shrink-0"
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-[#B45309]" />
              <span className="text-[13px] font-bold text-[#191918]">黄历 · 看日子</span>
            </div>
            <span className="text-xs text-[#787774] flex items-center">
              更多 <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div>
              <div className="text-xl font-extrabold text-[#DC2626] tracking-tight">
                {selectedLunar.lunarFullText}
              </div>
              <div className="text-[11px] text-[#78716C] mt-1">
                {selectedLunar.ganZhiYear}年 {selectedLunar.ganZhiMonth}月 {selectedLunar.ganZhiDay}日
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-[#22C55E] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  宜
                </span>
                <span className="text-[#191918] font-medium truncate max-w-[115px]">
                  {selectedLunar.yi.slice(0, 3).join('、')}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-[#EF4444] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  忌
                </span>
                <span className="text-[#191918] font-medium truncate max-w-[115px]">
                  {selectedLunar.ji.slice(0, 3).join('、')}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 5. 底部数据来源与刷新状态栏 */}
        <div className="mt-auto pt-1 px-1 flex items-center justify-between text-[11px] text-[#9A9996]">
          <span>数据来源: 中国节假日、天气服务</span>
          <button
            type="button"
            onClick={() => void refreshWeather(city)}
            className="flex items-center gap-1 hover:text-[#787774] cursor-pointer"
          >
            <span>更新时间: {weather?.updatedAt || '09:42'}</span>
            <RefreshCw className={`w-3 h-3 ${weatherLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* ================= 弹窗 1：新增 / 编辑日历事项 ================= */}
      {eventModalOpen && (
        <EventFormModal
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
      )}

      {/* ================= 弹窗 2：定时任务管理（久坐提醒等） ================= */}
      {timedTaskModalOpen && (
        <TimedTasksModal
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
      )}

      {/* ================= 弹窗 3：城市选择（DNS 泄漏自动定位 + 手动选择） ================= */}
      {cityModalOpen && (
        <CitySelectorModal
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
      )}

      {/* ================= 弹窗 4：黄历详情 & 择吉「看日子」查询 ================= */}
      {almanacModalOpen && (
        <AlmanacAuspiciousModal
          selectedDetail={selectedLunar}
          onClose={() => setAlmanacModalOpen(false)}
          onJumpToDate={(dateKey, topicLabel) => {
            const d = parseDateKey(dateKey)
            setCursorDate(new Date(d.getFullYear(), d.getMonth(), 1))
            setSelectedDateKey(dateKey)
            setAlmanacModalOpen(false)
            if (topicLabel) {
              openAddEventForDate(dateKey)
            }
          }}
        />
      )}

      {/* ================= 弹窗 5：全部日程事项管理 ================= */}
      {allEventsModalOpen && (
        <AllEventsModal
          events={events}
          onClose={() => setAllEventsModalOpen(false)}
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
      )}
    </div>
  )
}

/* ============================================================================
 * 子弹窗组件 1：新增 / 编辑事项
 * ============================================================================ */
function EventFormModal({
  dateKey,
  initial,
  onClose,
  onSave,
  onDelete,
}: {
  dateKey: string
  initial: CalendarEventItem | null
  onClose: () => void
  onSave: (data: Omit<CalendarEventItem, 'id'>) => void
  onDelete?: () => void
}) {
  const [title, setTitle] = useState(initial?.title || '')
  const [targetDate, setTargetDate] = useState(initial?.dateKey || dateKey)
  const [time, setTime] = useState(initial?.time || '09:00')
  const [category, setCategory] = useState<EventCategory>(initial?.category || 'work')
  const [iconType, setIconType] = useState<EventIconType>(initial?.iconType || 'file')
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'workdays'>(initial?.repeat || 'none')
  const [remindEnabled, setRemindEnabled] = useState(initial?.remindEnabled ?? true)
  const [note, setNote] = useState(initial?.note || '')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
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
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-[440px] max-w-full bg-white rounded-xl border border-[#E6E6E3] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="px-5 py-3.5 border-b border-[#E6E6E3] bg-[#FBFBFA] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#191918]">
            {initial ? '编辑日历事项' : '添加日历标记 / 提醒事项'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold text-[#787774] mb-1">事项标题</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：项目演示、体检、提交报告、健身打卡..."
              className="w-full h-9 px-3 rounded-[7px] border border-[#E6E6E3] focus:border-[#1C1C1C] outline-none text-xs text-[#191918]"
              autoFocus
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#787774] mb-1">日期</label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E6E6E3] focus:border-[#1C1C1C] outline-none text-xs text-[#191918]"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#787774] mb-1">提醒时间</label>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E6E6E3] focus:border-[#1C1C1C] outline-none text-xs text-[#191918]"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#787774] mb-1">分类标记</label>
            <div className="grid grid-cols-4 gap-2">
              {(Object.keys(CATEGORY_META) as EventCategory[]).map((cat) => {
                const meta = CATEGORY_META[cat]
                const active = category === cat
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`py-2 rounded-lg border flex items-center justify-center gap-1.5 font-medium cursor-pointer ${
                      active
                        ? 'bg-[#F3F3F1] border-[#1C1C1C] text-[#191918] font-bold'
                        : 'border-[#E6E6E3] text-[#787774] hover:bg-[#FBFBFA]'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${meta.dotColor}`} />
                    <span>{meta.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#787774] mb-1">图标样式</label>
            <div className="grid grid-cols-3 gap-1.5">
              {ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setIconType(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer ${
                    iconType === opt.id
                      ? 'bg-[#F3F3F1] border-[#1C1C1C] text-[#191918] font-semibold'
                      : 'border-[#E6E6E3] text-[#787774] hover:bg-[#FBFBFA]'
                  }`}
                >
                  {renderEventSmallIcon(opt.id, 'w-3.5 h-3.5')}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#787774] mb-1">重复周期</label>
              <Select<'none' | 'daily' | 'workdays'>
                value={repeat}
                onChange={setRepeat}
                options={[
                  { value: 'none', label: '单次事项' },
                  { value: 'daily', label: '每天重复' },
                  { value: 'workdays', label: '仅上班日重复' },
                ]}
                className="w-full"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={remindEnabled}
                  onChange={(e) => setRemindEnabled(e.target.checked)}
                  className="rounded border-[#D4D4D0] text-[#1C1C1C]"
                />
                <span className="text-[#191918] font-medium">到点发送系统桌面通知</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#787774] mb-1">备注说明（可选）</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="补充地点、会议链接或注意事项..."
              className="w-full h-9 px-3 rounded-[7px] border border-[#E6E6E3] focus:border-[#1C1C1C] outline-none text-xs text-[#191918]"
            />
          </div>
        </div>

        <div className="px-5 py-3 bg-[#FBFBFA] border-t border-[#E6E6E3] flex items-center justify-between">
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[#EF4444] hover:bg-[#FEE2E2]/60 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>删除</span>
            </button>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg border border-[#E6E6E3] bg-white text-xs font-medium text-[#191918] hover:bg-[#F3F3F1] cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#1C1C1C] hover:bg-neutral-800 text-white cursor-pointer"
            >
              保存事项
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

/* ============================================================================
 * 子弹窗组件 2：定时任务功能（久坐提醒 / 喝水提醒 / 每日定点提醒）
 * ============================================================================ */
function TimedTasksModal({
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
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[560px] max-w-full bg-white rounded-xl border border-[#E6E6E3] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-[#E6E6E3] bg-[#FBFBFA] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Timer className="w-4 h-4 text-[#059669]" />
            <h3 className="text-sm font-bold text-[#191918]">
              定时任务（提醒 / 行情资讯巡检）
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* 现有定时任务列表 */}
          <div className="space-y-2.5">
            {tasks.map((task) => {
              const remainSec =
                task.enabled && task.mode === 'interval' && task.nextFireAt
                  ? Math.max(0, Math.floor((task.nextFireAt - nowTick) / 1000))
                  : null
              const mm = remainSec != null ? String(Math.floor(remainSec / 60)).padStart(2, '0') : '--'
              const ss = remainSec != null ? String(remainSec % 60).padStart(2, '0') : '--'

              return (
                <div
                  key={task.id}
                  className={`p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                    task.enabled
                      ? 'bg-[#F0FDF4]/60 border-[#BBF7D0]'
                      : 'bg-[#FBFBFA] border-[#E6E6E3] opacity-75'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#191918]">{task.title}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-black/[0.06] text-[#059669] font-medium">
                        {task.mode === 'interval'
                          ? `每 ${task.intervalMinutes} 分钟循环`
                          : `每日 ${task.dailyTime}`}
                      </span>
                      {(task.action || 'remind') === 'market_digest' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309]">
                          行情巡检
                          {task.digestChangeThreshold
                            ? ` ≥${task.digestChangeThreshold}%`
                            : ''}
                        </span>
                      )}
                      {task.workdaysOnly && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F3F3F1] text-[#191918]">
                          仅上班日
                        </span>
                      )}
                      {onNotifyModeChange && (
                        <button
                          type="button"
                          onClick={() =>
                            onNotifyModeChange(
                              task.id,
                              task.notifyMode === 'both'
                                ? 'system'
                                : task.notifyMode === 'system'
                                  ? 'in-app'
                                  : 'both',
                            )
                          }
                          className={`text-[10px] px-1.5 py-0.5 rounded border cursor-pointer hover:opacity-80 ${
                            (task.notifyMode || 'both') === 'in-app'
                              ? 'bg-white border-black/[0.08] text-[#787774]'
                              : 'bg-[#EDE9FE] border-[#DDD6FE] text-[#6D28D9]'
                          }`}
                          title="点击切换：应用内 + 系统通知 → 仅系统通知 → 仅应用内"
                        >
                          {(task.notifyMode || 'both') === 'both'
                            ? '应用内+系统通知'
                            : task.notifyMode === 'system'
                              ? '仅系统通知'
                              : '仅应用内'}
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[#787774] mt-1 truncate">{task.description}</p>
                    {task.mode === 'interval' && task.enabled && (
                      <div className="text-[11px] text-[#059669] font-mono mt-1 flex items-center gap-2">
                        <span>下次提醒倒计时：{mm}:{ss}</span>
                        {task.todayTriggeredCount ? (
                          <span className="text-[#787774]">
                            · 今日已提醒 {task.todayTriggeredCount} 次
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {task.mode === 'interval' && (
                      <button
                        type="button"
                        onClick={() => onReset(task.id)}
                        className="p-1.5 rounded-lg bg-white border border-[#E6E6E3] text-[#787774] hover:text-[#191918] cursor-pointer"
                        title="重置本轮倒计时"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onTestNotify(task)}
                      className="px-2 py-1 rounded-lg bg-white border border-[#E6E6E3] text-[11px] text-[#787774] hover:text-[#191918] cursor-pointer"
                      title="立即弹出一次系统通知测试"
                    >
                      测试
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggle(task.id)}
                      className={`p-1.5 rounded-lg border cursor-pointer ${
                        task.enabled
                          ? 'bg-[#10B981] border-[#059669] text-white'
                          : 'bg-white border-[#D4D4D0] text-[#787774]'
                      }`}
                      title={task.enabled ? '暂停任务' : '开启任务'}
                    >
                      {task.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(task.id)}
                      className="p-1.5 rounded-lg text-[#EF4444] hover:bg-[#FEE2E2]/60 cursor-pointer"
                      title="删除任务"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {/* 新增自定义定时提醒 */}
          <form
            onSubmit={handleCreate}
            className="p-4 rounded-xl bg-[#FBFBFA] border border-[#E6E6E3] space-y-3 text-xs"
          >
            <div className="font-bold text-[#191918]">新增定时任务</div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="任务名称（如：久坐提醒、早盘行情巡检）"
                className="h-8 px-2.5 rounded-[7px] border border-[#E6E6E3] bg-white outline-none focus:border-[#1C1C1C]"
                required
              />
              <input
                type="text"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="说明（可选）"
                className="h-8 px-2.5 rounded-[7px] border border-[#E6E6E3] bg-white outline-none focus:border-[#1C1C1C]"
              />
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <Select<TimedTaskAction>
                size="sm"
                value={action}
                onChange={setAction}
                options={[
                  { value: 'remind', label: '普通提醒（桌面通知）' },
                  { value: 'market_digest', label: '行情资讯巡检（发现波动再通知）' },
                ]}
              />

              <Select<'interval' | 'daily-time'>
                size="sm"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'interval', label: '按间隔时间循环' },
                  { value: 'daily-time', label: '每天固定时刻' },
                ]}
              />

              <Select<TimedTaskNotifyMode>
                size="sm"
                value={notifyMode}
                onChange={setNotifyMode}
                title="到点时用哪种方式提醒"
                options={[
                  { value: 'both', label: '通知方式：应用内 + 系统通知' },
                  { value: 'system', label: '通知方式：仅系统通知' },
                  { value: 'in-app', label: '通知方式：仅应用内' },
                ]}
              />

              {mode === 'interval' ? (
                <div className="flex items-center gap-1.5">
                  <span>每隔</span>
                  <input
                    type="number"
                    min={1}
                    max={480}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                    className="w-16 h-8 px-2 rounded-[7px] border border-[#E6E6E3] bg-white text-center outline-none focus:border-[#1C1C1C]"
                  />
                  <span>分钟</span>
                </div>
              ) : (
                <input
                  type="time"
                  value={dailyTime}
                  onChange={(e) => setDailyTime(e.target.value)}
                  className="h-8 px-2.5 rounded-[7px] border border-[#E6E6E3] bg-white outline-none focus:border-[#1C1C1C]"
                />
              )}

              {action === 'market_digest' ? (
                <div className="flex items-center gap-1.5">
                  <span>波动阈值</span>
                  <input
                    type="number"
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={digestThreshold}
                    onChange={(e) => setDigestThreshold(Number(e.target.value) || 3)}
                    className="w-16 h-8 px-2 rounded-[7px] border border-[#E6E6E3] bg-white text-center outline-none focus:border-[#1C1C1C]"
                  />
                  <span>% 才通知</span>
                </div>
              ) : null}

              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={workdaysOnly}
                  onChange={(e) => setWorkdaysOnly(e.target.checked)}
                />
                <span>仅上班日生效（跟随大小周设置）</span>
              </label>

              <button
                type="submit"
                className="ml-auto px-3.5 py-1.5 rounded-lg bg-[#1C1C1C] hover:bg-neutral-800 text-white font-semibold cursor-pointer"
              >
                + 添加定时任务
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

/* ============================================================================
 * 子弹窗组件 3：城市选择（DNS 泄漏穿透真实国内定位 + 手动搜索切换）
 * ============================================================================ */
function CitySelectorModal({
  cityMode,
  currentCity,
  locating,
  onClose,
  onAutoLocate,
  onSelectManual,
}: {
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
  onSelectManual: (city: CityCoord) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CityCoord[]>([])

  useEffect(() => {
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
  }, [query])

  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[480px] max-w-full bg-white rounded-xl border border-[#E6E6E3] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] overflow-hidden flex flex-col max-h-[82vh]"
      >
        <div className="px-5 py-3.5 border-b border-[#E6E6E3] bg-[#FBFBFA] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#191918]" />
            <h3 className="text-sm font-bold text-[#191918]">城市定位与手动切换</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* 自动定位（DNS 泄漏获取国内真实 IP 地址）卡片 */}
          <div className="p-3.5 rounded-xl bg-[#FBFBFA] border border-[#E6E6E3] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#191918]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>自动定位（DNS 泄漏穿透 · 绕过 VPN 代理）</span>
              </div>
              <p className="text-[11px] text-[#787774] mt-1 leading-relaxed">
                通过本机物理网卡向国内递归 DNS (223.5.5.5 / 119.29.29.29) 发起 ECS 泄漏探测，开启 VPN 也能精准识别国内真实所在城市。
              </p>
              <div className="text-[11px] text-[#191918] font-medium mt-1.5">
                当前：{currentCity.name}
                {currentCity.ip ? ` · 真实国内 IP: ${currentCity.ip}` : ''}
                {currentCity.isp ? ` (${currentCity.isp})` : ''}
              </div>
              {currentCity.via && (
                <div className="text-[10px] text-[#787774] mt-0.5">
                  通道：{currentCity.via}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={locating}
              onClick={onAutoLocate}
              className="px-3 py-2 rounded-lg bg-[#1C1C1C] hover:bg-neutral-800 disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
              <span>{locating ? '探测中...' : cityMode === 'auto' ? '重新探测' : '设为自动'}</span>
            </button>
          </div>

          {/* 手动搜索与热门城市网格 */}
          <div>
            <div className="relative flex items-center mb-3">
              <Search className="w-3.5 h-3.5 text-[#9A9996] absolute left-3 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="手动搜索国内/全球城市名称或拼音（如：上海、深圳、成都）..."
                className="w-full h-9 pl-8 pr-3 rounded-[7px] border border-[#E6E6E3] focus:border-[#1C1C1C] outline-none text-xs text-[#191918]"
              />
            </div>

            <div className="text-[11px] font-semibold text-[#787774] mb-2">
              {query.trim() ? '搜索结果' : '常用城市（点击即切换为手动城市）'}
            </div>
            <div className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
              {results.map((item) => {
                const isSelected = cityMode === 'manual' && currentCity.name === item.name
                return (
                  <button
                    key={`${item.province}-${item.name}`}
                    type="button"
                    onClick={() => onSelectManual(item)}
                    className={`px-2.5 py-2 rounded-lg border text-xs font-medium truncate transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#1C1C1C] border-[#1C1C1C] text-white font-bold'
                        : 'bg-[#FBFBFA] hover:bg-[#F3F3F1] border-[#E6E6E3] text-[#191918]'
                    }`}
                  >
                    {item.name}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ============================================================================
 * 子弹窗组件 4：老黄历详解 & 择吉「看日子」功能
 * ============================================================================ */
function AlmanacAuspiciousModal({
  selectedDetail,
  onClose,
  onJumpToDate,
}: {
  selectedDetail: LunarDayDetail
  onClose: () => void
  onJumpToDate: (dateKey: string, topicLabel?: string) => void
}) {
  const [tab, setTab] = useState<'almanac' | 'auspicious'>('almanac')
  const [topic, setTopic] = useState<string>('出行')
  const [rangeDays, setRangeDays] = useState<number>(60)
  const [weekendOnly, setWeekendOnly] = useState<boolean>(false)

  const auspiciousList = useMemo(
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
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[620px] max-w-full bg-white rounded-xl border border-[#E6E6E3] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] overflow-hidden flex flex-col max-h-[86vh]"
      >
        <div className="px-5 py-3.5 border-b border-[#E6E6E3] flex items-center justify-between bg-[#FFFDFB]">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#DC2626]" />
            <h3 className="text-sm font-bold text-[#191918]">传统老黄历 · 择吉看日子</h3>
          </div>

          <div className="flex items-center bg-[#F3F3F1] p-0.5 rounded-lg border border-[#E6E6E3]">
            <button
              type="button"
              onClick={() => setTab('almanac')}
              className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'almanac' ? 'bg-white text-[#DC2626] shadow-2xs' : 'text-[#787774]'
              }`}
            >
              当日黄历详解
            </button>
            <button
              type="button"
              onClick={() => setTab('auspicious')}
              className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer flex items-center gap-1 ${
                tab === 'auspicious' ? 'bg-white text-[#DC2626] shadow-2xs' : 'text-[#787774]'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>看日子（择吉查询）</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {tab === 'almanac' ? (
          <div className="p-5 overflow-y-auto space-y-4">
            {/* 顶部红金黄历大头部 */}
            <div className="rounded-2xl bg-gradient-to-r from-[#FEF2F2] via-[#FFF7ED] to-[#FFFBEB] border border-[#FECACA] p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-[#9A3412] font-medium">
                  公历 {selectedDetail.dateKey} {selectedDetail.weekdayCN}
                </div>
                <div className="text-3xl font-extrabold text-[#DC2626] mt-1">
                  农历{selectedDetail.lunarFullText}
                </div>
                <div className="text-xs text-[#78716C] mt-1">
                  {selectedDetail.ganZhiYear}({selectedDetail.zodiac})年 · {selectedDetail.ganZhiMonth}月 ·{' '}
                  {selectedDetail.ganZhiDay}日
                </div>
              </div>
              <div className="text-right space-y-1">
                <span className="inline-block px-2.5 py-1 rounded-full bg-[#DC2626] text-white text-xs font-bold">
                  {selectedDetail.zhiShen} · {selectedDetail.zhiShenLuck}
                </span>
                <div className="text-xs text-[#9A3412] font-semibold">
                  五行纳音：{selectedDetail.naYin}（{selectedDetail.jianChu}日）
                </div>
              </div>
            </div>

            {/* 宜忌对照 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] p-3.5">
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-6 h-6 rounded-full bg-[#22C55E] text-white text-xs font-bold flex items-center justify-center">
                    宜
                  </span>
                  <span className="text-xs font-bold text-[#15803D]">今日所宜</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedDetail.yi.map((item) => (
                    <span
                      key={item}
                      className="px-2.5 py-1 rounded-lg bg-white text-[#15803D] text-xs font-medium border border-[#DCFCE7]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] p-3.5">
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-6 h-6 rounded-full bg-[#EF4444] text-white text-xs font-bold flex items-center justify-center">
                    忌
                  </span>
                  <span className="text-xs font-bold text-[#B91C1C]">今日所忌</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedDetail.ji.map((item) => (
                    <span
                      key={item}
                      className="px-2.5 py-1 rounded-lg bg-white text-[#B91C1C] text-xs font-medium border border-[#FEE2E2]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* 冲煞与彭祖百忌 */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#FBFBFA] border border-[#E6E6E3]">
                <div className="text-[#787774] mb-1">冲煞方位</div>
                <div className="font-bold text-[#191918]">{selectedDetail.chongSha}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#FBFBFA] border border-[#E6E6E3]">
                <div className="text-[#787774] mb-1">彭祖百忌</div>
                <div className="font-bold text-[#191918]">{selectedDetail.pengZu}</div>
              </div>
            </div>

            {/* 十二时辰吉凶 */}
            <div>
              <div className="text-xs font-bold text-[#191918] mb-2">当日十二时辰吉凶</div>
              <div className="grid grid-cols-4 gap-2">
                {selectedDetail.shiChen.map((sc) => (
                  <div
                    key={sc.zhi}
                    className="p-2 rounded-xl border border-[#E6E6E3] bg-[#FBFBFA] flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-bold text-[#191918]">{sc.ganZhi}时</div>
                      <div className="text-[10px] text-[#787774]">{sc.timeRange}</div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        sc.isLucky
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#FEE2E2] text-[#DC2626]'
                      }`}
                    >
                      {sc.isLucky ? '吉' : '凶'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* 择吉「看日子」查询面板 */
          <div className="p-5 overflow-y-auto space-y-4 flex-1">
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#191918]">1. 选择要办的事项（看日子）</div>
              <div className="grid grid-cols-4 gap-2">
                {AUSPICIOUS_TOPICS.map((item) => {
                  const active = topic === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTopic(item.id)}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'bg-[#FEF2F2] border-[#DC2626] text-[#DC2626]'
                          : 'bg-[#FBFBFA] hover:bg-[#F3F3F1] border-[#E6E6E3] text-[#191918]'
                      }`}
                    >
                      <div className="text-xs font-bold">{item.label}</div>
                      <div className="text-[10px] opacity-75 mt-0.5 truncate">{item.desc}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex items-center justify-between text-xs bg-[#FBFBFA] px-3.5 py-2.5 rounded-xl border border-[#E6E6E3]">
              <div className="flex items-center gap-3">
                <span className="font-semibold text-[#787774]">查询范围：</span>
                {[30, 60, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setRangeDays(d)}
                    className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer ${
                      rangeDays === d
                        ? 'bg-[#DC2626] text-white'
                        : 'bg-white text-[#191918] border border-[#E6E6E3]'
                    }`}
                  >
                    未来 {d} 天
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5 cursor-pointer font-medium text-[#191918]">
                <input
                  type="checkbox"
                  checked={weekendOnly}
                  onChange={(e) => setWeekendOnly(e.target.checked)}
                />
                <span>仅看周末 / 法定节假日</span>
              </label>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              <div className="text-xs font-bold text-[#787774]">
                共找到 {auspiciousList.length} 个宜「{topic}」的黄道吉日：
              </div>
              {auspiciousList.map(({ detail, daysFromNow, isWeekend }) => (
                <div
                  key={detail.dateKey}
                  className="p-3 rounded-xl border border-[#E6E6E3] hover:border-[#FCA5A5] bg-white flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#191918]">{detail.dateKey}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          isWeekend ? 'text-[#DC2626]' : 'text-[#787774]'
                        }`}
                      >
                        {detail.weekdayCN}
                      </span>
                      <span className="text-xs font-bold text-[#B45309]">
                        农历{detail.lunarFullText}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#DC2626] font-medium">
                        {daysFromNow === 0 ? '今天' : `${daysFromNow}天后`}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#787774] mt-1">
                      {detail.ganZhiYear}年 {detail.ganZhiMonth}月 {detail.ganZhiDay}日 · 值神{detail.zhiShen} · 宜：
                      {detail.yi.join('、')}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToDate(detail.dateKey)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E6E6E3] hover:bg-[#F3F3F1] text-xs text-[#191918] cursor-pointer"
                    >
                      查看当天
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToDate(detail.dateKey, topic)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer"
                    >
                      定在这一天
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
 * 子弹窗组件 5：全部日程事项总览
 * ============================================================================ */
function AllEventsModal({
  events,
  onClose,
  onToggleDone,
  onEdit,
  onDelete,
  onAdd,
}: {
  events: CalendarEventItem[]
  onClose: () => void
  onToggleDone: (id: string) => void
  onEdit: (ev: CalendarEventItem) => void
  onDelete: (id: string) => void
  onAdd: () => void
}) {
  const sorted = useMemo(
    () =>
      [...events].sort(
        (a, b) => a.dateKey.localeCompare(b.dateKey) || a.time.localeCompare(b.time)
      ),
    [events]
  )

  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[520px] max-w-full bg-white rounded-xl border border-[#E6E6E3] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] overflow-hidden flex flex-col max-h-[82vh]"
      >
        <div className="px-5 py-3.5 border-b border-[#E6E6E3] bg-[#FBFBFA] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#191918]">全部日程与提醒事项 ({sorted.length})</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onAdd}
              className="px-3 py-1 rounded-lg bg-[#1C1C1C] hover:bg-neutral-800 text-white text-xs font-semibold cursor-pointer"
            >
              + 新增
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto space-y-2 flex-1">
          {sorted.map((ev) => {
            const meta = CATEGORY_META[ev.category]
            return (
              <div
                key={ev.id}
                className="p-3 rounded-xl border border-[#E6E6E3] hover:bg-[#FBFBFA] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onToggleDone(ev.id)}
                    className={`w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer ${
                      ev.done ? `${meta.checkBg} text-white` : 'border border-[#D4D4D0] bg-white'
                    }`}
                  >
                    {ev.done && <Check className="w-3 h-3" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold truncate ${
                          ev.done ? 'line-through text-[#9A9996]' : 'text-[#191918]'
                        }`}
                      >
                        {ev.title}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded ${meta.pillBg} ${meta.pillText}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#787774]">
                      {ev.dateKey} {ev.time}
                      {ev.repeat && ev.repeat !== 'none'
                        ? ` · ${ev.repeat === 'daily' ? '每天' : '上班日'}`
                        : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onEdit(ev)}
                    className="p-1.5 rounded-lg text-[#787774] hover:bg-[#F3F3F1] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(ev.id)}
                    className="p-1.5 rounded-lg text-[#EF4444] hover:bg-[#FEE2E2]/50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
