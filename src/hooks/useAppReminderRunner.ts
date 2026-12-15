import { platform } from '../platform'
/*
 * 全局提醒调度：定时任务 + 日历事项到点提醒。
 *
 * 以前写在 CalendarTool 里，离开日历页就哑火。挂到 DashboardLayout 后，
 * 只要主窗口还在，久坐提醒 / 每日行情巡检都会继续跑。
 *
 * 检查本身每秒跑一次，节拍由主进程推送（桌面端）或渲染层定时器（Web / Capacitor）提供，
 * 原因见下方 useEffect 里的注释。
 *
 * 通知出口按任务的 notifyMode 分流（both / system / in-app），日历事项固定两条都发。
 */

import { useEffect, useRef } from 'react'
import {
  useCalendarStore,
  type TimedTaskNotifyMode,
  type TimedTaskItem,
} from '../store/calendarStore'
import { formatDateKey, getDayWorkStatus } from '../utils/lunarCalendar'
import { collectMarketDigest } from '../utils/marketDigest'

type ToastFn = (message: string, tone?: 'default' | 'error') => void

/*
 * 补发窗口：计划时刻已过但还没触发时，多久之内还补发。
 * 30 分钟足够覆盖「定时器被后台节流 / 短暂休眠 / 窗口刚从托盘唤回」造成的漂移，
 * 又不会让应用隔了一整天再打开时把当天所有提醒一次性刷出来。
 */
const CATCH_UP_MINUTES = 30

/** 计划时刻（HH:mm）距现在多少分钟；只算今天，还没到返回负数，解析不了返回 Infinity */
function minutesSinceScheduled(hhmm: string, now: Date): number {
  const [h, m] = hhmm.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return Infinity
  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0)
  return (now.getTime() - scheduled.getTime()) / 60_000
}

/*
 * 系统通知失败要出声：主进程那边等 show / failed 事件，失败会返回 { ok:false, reason }，
 * 但渲染层一直是 `void` 掉 —— 打包版换了 bundle id（com.devnotes.app），通知授权是一条全新条目，
 * 用户没在 系统设置 › 通知 里放行时 macOS 会直接把通知丢掉，界面上一点反馈都没有，
 * 这就是「打包之后提醒好像没什么用」的直接观感。同一次运行只提示一次，免得每条提醒都刷一遍。
 */
let systemNotifyFailureShown = false
function notifySystem(title: string, body: string, showToast?: ToastFn) {
  const pending = platform.notifications.show?.(title, body, { focusMainWindow: true })
  if (!pending) return
  void pending
    .then((res) => {
      if (!res || res.ok !== false || systemNotifyFailureShown) return
      systemNotifyFailureShown = true
      showToast?.(`系统通知没能弹出（${res.reason ?? '未知原因'}），请到 系统设置 › 通知 里允许 devNotes`, 'error')
    })
    .catch(() => {})
}

function resolveNotifyMode(task: TimedTaskItem): TimedTaskNotifyMode {
  return task.notifyMode || 'both'
}

/**
 * 按任务的「通知方式」分别走两条出口：
 * 应用内 Toast 和系统通知互不依赖——用户可能正把窗口切走或藏到托盘里。
 */
function dispatchNotify(task: TimedTaskItem, title: string, body: string, showToast?: ToastFn) {
  const mode = resolveNotifyMode(task)
  if (mode !== 'in-app') {
    /* focusMainWindow：点通知能把藏到托盘的主窗口唤回来，否则点一下没有任何反馈 */
    notifySystem(title, body, showToast)
  }
  if (mode !== 'system') {
    showToast?.(`${task.title}：${task.description || '时间到了'}`, 'default')
  }
}

function markTaskFired(task: TimedTaskItem, now: number, dateKey: string) {
  const state = useCalendarStore.getState()
  const countBase = task.todayCountDateKey === dateKey ? task.todayTriggeredCount || 0 : 0
  const patch: Partial<TimedTaskItem> = {
    lastFiredAt: now,
    todayTriggeredCount: countBase + 1,
    todayCountDateKey: dateKey,
  }
  if (task.mode === 'interval') {
    patch.nextFireAt = now + Math.max(1, task.intervalMinutes) * 60 * 1000
  }
  state.updateTimedTask(task.id, patch)
}

async function runTaskAction(task: TimedTaskItem, showToast?: ToastFn) {
  const action = task.action || 'remind'
  const mode = resolveNotifyMode(task)
  const viaSystem = mode !== 'in-app'
  const viaToast = mode !== 'system'

  if (action === 'market_digest') {
    try {
      const digest = await collectMarketDigest({
        changeThreshold: task.digestChangeThreshold,
        includeNews: task.digestIncludeNews,
      })
      if (!digest.notable) {
        /* 「发现行情才通知」：太平淡就静默，只在 toast 里轻轻带一句（关掉应用内提醒时彻底静默） */
        if (viaToast) showToast?.(`${task.title}：暂无显著行情`, 'default')
        return
      }
      if (viaSystem) {
        notifySystem(digest.title, digest.body, showToast)
      }
      if (viaToast) showToast?.(`${digest.title}`, 'default')
    } catch (err) {
      const message = err instanceof Error ? err.message : '行情巡检失败'
      if (viaSystem) {
        notifySystem(`${task.title} · 巡检失败`, message, showToast)
      }
      if (viaToast) showToast?.(message, 'error')
    }
    return
  }

  dispatchNotify(
    task,
    task.mode === 'daily-time' ? `每日定时 · ${task.title}` : `定时提醒 · ${task.title}`,
    task.description ||
      (task.mode === 'interval'
        ? `已满 ${task.intervalMinutes} 分钟，请起身活动放松一下！`
        : `时间到了（${task.dailyTime}）`),
    showToast,
  )
}

/**
 * 在应用壳层挂一次即可。showToast 可选；没有 Toast 上下文时只走系统通知。
 */
export function useAppReminderRunner(showToast?: ToastFn) {
  const toastRef = useRef(showToast)
  toastRef.current = showToast
  /* 防止行情巡检并发叠两轮 */
  const digestBusyRef = useRef(false)

  useEffect(() => {
    const tick = () => {
      const now = Date.now()
      const curDate = new Date(now)
      const curDateKey = formatDateKey(curDate)

      const state = useCalendarStore.getState()
      const isWorkday = getDayWorkStatus(curDate, state.workSchedule) === 'work'

      for (const task of state.timedTasks) {
        if (!task.enabled) continue
        if (task.workdaysOnly && !isWorkday) continue

        if (task.mode === 'interval') {
          if (!task.nextFireAt) {
            state.updateTimedTask(task.id, {
              nextFireAt: now + Math.max(1, task.intervalMinutes) * 60 * 1000,
            })
            continue
          }
          if (now < task.nextFireAt) continue

          markTaskFired(task, now, curDateKey)
          if (task.action === 'market_digest') {
            if (digestBusyRef.current) continue
            digestBusyRef.current = true
            void runTaskAction(task, toastRef.current).finally(() => {
              digestBusyRef.current = false
            })
          } else {
            void runTaskAction(task, toastRef.current)
          }
        } else if (task.mode === 'daily-time') {
          /*
           * 每天定点：原来是「必须落在这一分钟的前两秒」，定时器被后台节流或系统休眠
           * 打断一次就整分钟错过，而且当天不再补。改成「这一刻已过、今天还没触发过就补发」。
           */
          const late = minutesSinceScheduled(task.dailyTime, curDate)
          const firedToday =
            task.todayCountDateKey === curDateKey && (task.todayTriggeredCount ?? 0) > 0
          if (late < 0 || late > CATCH_UP_MINUTES || firedToday) continue

          markTaskFired(task, now, curDateKey)
          if (task.action === 'market_digest') {
            if (digestBusyRef.current) continue
            digestBusyRef.current = true
            void runTaskAction(task, toastRef.current).finally(() => {
              digestBusyRef.current = false
            })
          } else {
            void runTaskAction(task, toastRef.current)
          }
        }
      }

      /* 日历事项到点提醒：同样改成「已过点且今天还没提醒过就补发」，窗口见 CATCH_UP_MINUTES */
      for (const ev of state.events) {
        if (ev.done || !ev.remindEnabled) continue
        const matchDay =
          ev.dateKey === curDateKey ||
          ev.repeat === 'daily' ||
          (ev.repeat === 'workdays' && isWorkday)
        if (!matchDay || ev.lastNotifiedDate === curDateKey) continue
        const late = minutesSinceScheduled(ev.time, curDate)
        if (late < 0 || late > CATCH_UP_MINUTES) continue

        /*
         * 标记仍然立刻落盘（否则通知失败时会每秒重试、连发半小时），但失败不再静默：
         * 主进程返回的 { ok:false } 会由 notifySystem 冒泡成一条提示。
         */
        state.updateEvent(ev.id, { lastNotifiedDate: curDateKey })
        notifySystem(
          ` 日历事项提醒 · ${ev.title}`,
          `计划时间 ${ev.time}${ev.note ? ` · ${ev.note}` : ''}`,
          toastRef.current,
        )
        toastRef.current?.(` 事项提醒：${ev.title} (${ev.time})`, 'default')
      }
    }

    /*
     * 节拍来源：桌面端由主进程每秒推一次。主窗口开着后台节流，窗口收进托盘或被完全盖住时
     * 渲染层自己的定时器会被 Chromium 冻结（再往后只剩每分钟一次），只有主进程的推送不受影响，
     * 所以藏起来也必须靠这条推送才能到点提醒。Web / Capacitor 没有主进程，退回渲染层定时器。
     */
    const unsubscribe = window.electronAPI?.onReminderTick?.(tick)
    if (unsubscribe) return unsubscribe

    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [])
}

/** 立刻跑一次任务动作（日历弹窗「测试」按钮 / AI 调试） */
export async function runTimedTaskNow(task: TimedTaskItem, showToast?: ToastFn) {
  await runTaskAction(task, showToast)
}
