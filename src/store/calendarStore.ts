import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { electronPersistStorage } from './electronPersistStorage'
import { formatDateKey, getMondayOfWeek, type WorkScheduleMode } from '../utils/lunarCalendar'

export type EventCategory = 'work' | 'life' | 'important' | 'reminder'

export type EventIconType =
  | 'monitor'
  | 'heart'
  | 'clock'
  | 'file'
  | 'coin'
  | 'check'
  | 'cake'
  | 'bell'
  | 'star'

export interface CalendarEventItem {
  id: string
  dateKey: string // YYYY-MM-DD
  title: string
  time: string // HH:mm
  category: EventCategory
  iconType: EventIconType
  done: boolean
  repeat?: 'none' | 'daily' | 'workdays'
  note?: string
  /** 是否开启到点桌面提醒 */
  remindEnabled?: boolean
  /** 最近一次触发通知的日期键（YYYY-MM-DD），防同一天重复弹窗 */
  lastNotifiedDate?: string
}

/**
 * 定时任务触发后做什么：
 * - remind：只弹系统通知（久坐 / 喝水等）
 * - market_digest：拉自选行情 + 资讯，发现显著波动或要闻时再通知（买卖观察用）
 */
export type TimedTaskAction = 'remind' | 'market_digest'

/**
 * 定时任务触发后的通知出口：
 * - both：应用内 Toast + 系统通知（默认，兼容旧数据）
 * - system：只走系统通知（窗口最小化到托盘也能看见）
 * - in-app：只弹应用内 Toast
 */
export type TimedTaskNotifyMode = 'both' | 'system' | 'in-app'

export interface TimedTaskItem {
  id: string
  title: string
  description: string
  mode: 'interval' | 'daily-time'
  /** 间隔分钟数（mode === 'interval' 时生效，如 45 / 60 分钟久坐提醒） */
  intervalMinutes: number
  /** 每日固定提醒时间（mode === 'daily-time' 时生效，如 "14:00"） */
  dailyTime: string
  /** 是否仅在上班日触发 */
  workdaysOnly: boolean
  enabled: boolean
  /** 通知方式；缺省按 both 处理，兼容旧数据 */
  notifyMode?: TimedTaskNotifyMode
  /** 触发动作；缺省按 remind 处理，兼容旧数据 */
  action?: TimedTaskAction
  /**
   * market_digest：|涨跌幅%| ≥ 此阈值才算「显著行情」并通知。
   * 默认 3。设得太低会刷屏。
   */
  digestChangeThreshold?: number
  /** market_digest：通知里是否附带资讯标题，默认 true */
  digestIncludeNews?: boolean
  /** 下一次触发的时间戳（ms，仅 interval 模式运行时维护） */
  nextFireAt?: number
  /** 最近一次触发时间戳 */
  lastFiredAt?: number
  /** 今日累计触发次数 */
  todayTriggeredCount?: number
  todayCountDateKey?: string
}

export interface CitySelection {
  name: string
  province?: string
  lat: number
  lon: number
  via?: string
  ip?: string
  dnsServer?: string
  isp?: string
}

interface CalendarState {
  events: CalendarEventItem[]
  timedTasks: TimedTaskItem[]
  workSchedule: {
    mode: WorkScheduleMode
    anchorMondayKey: string
    anchorIsSingleRest: boolean
    standardSubMode: 'double' | 'single'
  }
  cityMode: 'auto' | 'manual'
  city: CitySelection
  _hasHydrated: boolean

  setHasHydrated: (v: boolean) => void
  addEvent: (item: Omit<CalendarEventItem, 'id'>) => CalendarEventItem
  updateEvent: (id: string, patch: Partial<CalendarEventItem>) => void
  deleteEvent: (id: string) => void
  toggleEventDone: (id: string) => void

  addTimedTask: (item: Omit<TimedTaskItem, 'id'>) => TimedTaskItem
  updateTimedTask: (id: string, patch: Partial<TimedTaskItem>) => void
  deleteTimedTask: (id: string) => void
  toggleTimedTask: (id: string) => void
  resetIntervalTask: (id: string) => void

  setWorkScheduleMode: (mode: WorkScheduleMode) => void
  toggleAnchorWeekRest: () => void
  setStandardSubMode: (sub: 'double' | 'single') => void

  setCityMode: (mode: 'auto' | 'manual') => void
  setCity: (city: CitySelection) => void
}

/** 生成当月默认示例日程（与设计稿一致，让首次进入即具备完整视觉表现） */
function createInitialEvents(): CalendarEventItem[] {
  const now = new Date()
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const todayKey = formatDateKey(now)

  const list: CalendarEventItem[] = [
    {
      id: 'seed-1',
      dateKey: `${ym}-01`,
      title: '项目演示',
      time: '10:30',
      category: 'important',
      iconType: 'monitor',
      done: false,
      remindEnabled: true,
    },
    {
      id: 'seed-2',
      dateKey: `${ym}-04`,
      title: '体检',
      time: '08:30',
      category: 'important',
      iconType: 'heart',
      done: false,
      remindEnabled: true,
    },
    {
      id: 'seed-3',
      dateKey: `${ym}-08`,
      title: '久坐提醒',
      time: '14:00',
      category: 'reminder',
      iconType: 'clock',
      done: true,
      repeat: 'daily',
      remindEnabled: true,
    },
    {
      id: 'seed-4',
      dateKey: `${ym}-11`,
      title: '提交报告',
      time: '09:00',
      category: 'work',
      iconType: 'file',
      done: true,
      remindEnabled: true,
    },
    {
      id: 'seed-5',
      dateKey: `${ym}-15`,
      title: '下元节',
      time: '10:00',
      category: 'important',
      iconType: 'coin',
      done: false,
      remindEnabled: false,
    },
    {
      id: 'seed-6',
      dateKey: `${ym}-17`,
      title: '健身打卡',
      time: '20:00',
      category: 'reminder',
      iconType: 'check',
      done: false,
      remindEnabled: true,
    },
    {
      id: 'seed-7',
      dateKey: `${ym}-25`,
      title: '生日',
      time: '18:00',
      category: 'life',
      iconType: 'cake',
      done: false,
      remindEnabled: true,
    },
  ]

  // 确保今天也有跟设计稿右侧「今日事项」一致的三条事项（若今天不是 11 号则补充在今天）
  if (todayKey !== `${ym}-11`) {
    list.push(
      {
        id: 'seed-today-1',
        dateKey: todayKey,
        title: '提交报告',
        time: '09:00',
        category: 'work',
        iconType: 'file',
        done: true,
        remindEnabled: true,
      },
      {
        id: 'seed-today-2',
        dateKey: todayKey,
        title: '久坐提醒',
        time: '14:00',
        category: 'reminder',
        iconType: 'clock',
        done: true,
        repeat: 'daily',
        remindEnabled: true,
      },
      {
        id: 'seed-today-3',
        dateKey: todayKey,
        title: '健身打卡',
        time: '20:00',
        category: 'life',
        iconType: 'check',
        done: false,
        remindEnabled: true,
      }
    )
  }

  return list
}

function createInitialTimedTasks(): TimedTaskItem[] {
  const now = Date.now()
  return [
    {
      id: 'task-sedentary',
      title: '久坐提醒',
      description: '连续专注办公 45 分钟，起身活动肩颈、远眺放松一下',
      mode: 'interval',
      intervalMinutes: 45,
      dailyTime: '14:00',
      workdaysOnly: true,
      enabled: true,
      nextFireAt: now + 45 * 60 * 1000,
      todayTriggeredCount: 2,
      todayCountDateKey: formatDateKey(new Date()),
    },
    {
      id: 'task-water',
      title: '喝水补充水分',
      description: '定时喝一杯温水，保持身体代谢与专注力',
      mode: 'interval',
      intervalMinutes: 60,
      dailyTime: '10:30',
      workdaysOnly: false,
      enabled: true,
      nextFireAt: now + 60 * 60 * 1000,
      todayTriggeredCount: 1,
      todayCountDateKey: formatDateKey(new Date()),
    },
    {
      id: 'task-report',
      title: '每日工作复盘',
      description: '整理今日完成事项与明日待办计划',
      mode: 'daily-time',
      intervalMinutes: 60,
      dailyTime: '18:00',
      workdaysOnly: true,
      enabled: true,
    },
  ]
}

export const useCalendarStore = create<CalendarState>()(
  persist(
    (set) => ({
      events: createInitialEvents(),
      timedTasks: createInitialTimedTasks(),
      workSchedule: {
        mode: 'big-small',
        anchorMondayKey: formatDateKey(getMondayOfWeek(new Date())),
        anchorIsSingleRest: true, // 默认本周：单休，下周：双休
        standardSubMode: 'double',
      },
      cityMode: 'auto',
      city: {
        name: '上海市',
        province: '上海',
        lat: 31.2304,
        lon: 121.4737,
        via: '自动定位 (DNS 泄漏探测)',
      },
      _hasHydrated: false,

      setHasHydrated: (v) => set({ _hasHydrated: v }),

      addEvent: (item) => {
        const created: CalendarEventItem = {
          ...item,
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        }
        set((s) => ({ events: [...s.events, created] }))
        return created
      },

      updateEvent: (id, patch) =>
        set((s) => ({
          events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        })),

      deleteEvent: (id) =>
        set((s) => ({
          events: s.events.filter((e) => e.id !== id),
        })),

      toggleEventDone: (id) =>
        set((s) => ({
          events: s.events.map((e) => (e.id === id ? { ...e, done: !e.done } : e)),
        })),

      addTimedTask: (item) => {
        const now = Date.now()
        const created: TimedTaskItem = {
          ...item,
          id: `task-${ now }-${Math.random().toString(36).slice(2, 6)}`,
          nextFireAt:
            item.mode === 'interval' && item.enabled
              ? now + Math.max(1, item.intervalMinutes) * 60 * 1000
              : undefined,
        }
        set((s) => ({ timedTasks: [...s.timedTasks, created] }))
        return created
      },

      updateTimedTask: (id, patch) =>
        set((s) => ({
          timedTasks: s.timedTasks.map((t) => {
            if (t.id !== id) return t
            const next = { ...t, ...patch }
            if (
              next.mode === 'interval' &&
              next.enabled &&
              (patch.intervalMinutes !== undefined || patch.enabled === true)
            ) {
              next.nextFireAt = Date.now() + Math.max(1, next.intervalMinutes) * 60 * 1000
            }
            return next
          }),
        })),

      deleteTimedTask: (id) =>
        set((s) => ({
          timedTasks: s.timedTasks.filter((t) => t.id !== id),
        })),

      toggleTimedTask: (id) =>
        set((s) => ({
          timedTasks: s.timedTasks.map((t) => {
            if (t.id !== id) return t
            const enabled = !t.enabled
            return {
              ...t,
              enabled,
              nextFireAt:
                enabled && t.mode === 'interval'
                  ? Date.now() + Math.max(1, t.intervalMinutes) * 60 * 1000
                  : undefined,
            }
          }),
        })),

      resetIntervalTask: (id) =>
        set((s) => ({
          timedTasks: s.timedTasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  enabled: true,
                  nextFireAt: Date.now() + Math.max(1, t.intervalMinutes) * 60 * 1000,
                }
              : t
          ),
        })),

      setWorkScheduleMode: (mode) =>
        set((s) => ({
          workSchedule: { ...s.workSchedule, mode },
        })),

      toggleAnchorWeekRest: () =>
        set((s) => ({
          workSchedule: {
            ...s.workSchedule,
            anchorMondayKey: formatDateKey(getMondayOfWeek(new Date())),
            anchorIsSingleRest: !s.workSchedule.anchorIsSingleRest,
          },
        })),

      setStandardSubMode: (sub) =>
        set((s) => ({
          workSchedule: { ...s.workSchedule, standardSubMode: sub },
        })),

      setCityMode: (cityMode) => set({ cityMode }),
      setCity: (city) => set({ city }),
    }),
    {
      name: 'devnotes-calendar-store-v1',
      storage: createJSONStorage(() => electronPersistStorage),
      partialize: (state) => ({
        events: state.events,
        timedTasks: state.timedTasks,
        workSchedule: state.workSchedule,
        cityMode: state.cityMode,
        city: state.city,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
    }
  )
)
