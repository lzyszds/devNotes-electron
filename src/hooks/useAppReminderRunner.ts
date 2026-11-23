import { platform } from '../platform'
/*
 * 全局提醒调度：定时任务 + 日历事项到点提醒。
 *
 * 以前写在 CalendarTool 里，离开日历页就哑火。挂到 DashboardLayout 后，
 * 只要主窗口还在，久坐提醒 / 每日行情巡检都会继续跑。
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
    void platform.notifications.show?.(title, body, { focusMainWindow: true })
  }
  if (mode !== 'system') {
    showToast?.(`⏰ ${task.title}：${task.description || '时间到了'}`, 'default')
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
        if (viaToast) showToast?.(`📡 ${task.title}：暂无显著行情`, 'default')
        return
      }
      if (viaSystem) {
        void platform.notifications.show?.(digest.title, digest.body, {
          focusMainWindow: true,
        })
      }
      if (viaToast) showToast?.(`📡 ${digest.title}`, 'default')
    } catch (err) {
      const message = err instanceof Error ? err.message : '行情巡检失败'
      if (viaSystem) {
        void platform.notifications.show?.(
          `📡 ${task.title} · 巡检失败`,
          message,
          { focusMainWindow: true },
        )
      }
      if (viaToast) showToast?.(message, 'error')
    }
    return
  }

  dispatchNotify(
    task,
    task.mode === 'daily-time' ? `🔔 每日定时 · ${task.title}` : `⏰ 定时提醒 · ${task.title}`,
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
    const timer = window.setInterval(() => {
      const now = Date.now()
      const curDate = new Date(now)
      const curDateKey = formatDateKey(curDate)
      const curHHmm = `${String(curDate.getHours()).padStart(2, '0')}:${String(curDate.getMinutes()).padStart(2, '0')}`
      const curSec = curDate.getSeconds()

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
        } else if (task.mode === 'daily-time' && curSec < 2 && task.dailyTime === curHHmm) {
          const alreadyFiredThisMinute =
            task.lastFiredAt && now - task.lastFiredAt < 65 * 1000
          if (alreadyFiredThisMinute) continue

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

      /* 日历事项到点提醒 */
      if (curSec < 3) {
        for (const ev of state.events) {
          if (ev.done || !ev.remindEnabled) continue
          const matchDay =
            ev.dateKey === curDateKey ||
            ev.repeat === 'daily' ||
            (ev.repeat === 'workdays' && isWorkday)
          if (matchDay && ev.time === curHHmm && ev.lastNotifiedDate !== curDateKey) {
            state.updateEvent(ev.id, { lastNotifiedDate: curDateKey })
            void platform.notifications.show?.(
              `📅 日历事项提醒 · ${ev.title}`,
              `计划时间 ${ev.time}${ev.note ? ` · ${ev.note}` : ''}`,
              { focusMainWindow: true },
            )
            toastRef.current?.(`📅 事项提醒：${ev.title} (${ev.time})`, 'default')
          }
        }
      }
    }, 1000)

    return () => window.clearInterval(timer)
  }, [])
}

/** 立刻跑一次任务动作（日历弹窗「测试」按钮 / AI 调试） */
export async function runTimedTaskNow(task: TimedTaskItem, showToast?: ToastFn) {
  await runTaskAction(task, showToast)
}
