import { platform } from '../platform'
import { dayKey } from './usageLog'

/*
 * 操作明细日志（usage journal）。
 *
 * 和 usageLog 的区别：usageLog 存的是「计数」（某模块用了多少次、多少秒），
 * 这里存的是「流水」—— 每一次操作一条记录（什么时候、在哪个模块、做了什么）。
 * 两者互补：计数用于快速聚合展示，流水用于事后回溯「具体都干了些什么」。
 *
 * 存储与性能：
 * - 和 usageLog 同一套思路，纯内存追加，1.5s 防抖批量 storeSet 落盘；
 *   pagehide / beforeunload 时同步 flush，保证不丢最后几笔。
 * - 环形缓冲（默认 2000 条）：流水只做近期回溯，不做无限增长；超出丢最旧的。
 * - 整条日志作为一个值存进 electron-store 的固定 key，云同步时按白名单带上。
 */

const JOURNAL_KEY = 'fehelper-usage-journal'
const JOURNAL_LIMIT = 2000

export interface UsageEvent {
  /** 毫秒时间戳 */
  t: number
  /** 模块 / 工具 id，如 'markdown-notes'、'network-proxy' */
  tool: string
  /** 动作类型，如 'open' / 'action' / 'time' */
  kind: string
  /** 人类可读的动作描述，如按钮名；没有就省略 */
  label?: string
}

let memoryJournal: UsageEvent[] | null = null
let pending = false
let flushTimer: number | null = null
let hydrateStarted = false

function writeJSON(value: unknown): void {
  try {
    void platform.native.storeSet(JOURNAL_KEY, value).catch(() => undefined)
  } catch {
    /* 无原生存储时不落盘 */
  }
}

function writeJSONSync(value: unknown): void {
  try {
    platform.store.flushSync?.(JOURNAL_KEY, value)
  } catch {
    /* ignore */
  }
}

function flush(forceSync: boolean): void {
  if (flushTimer) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
  if (!pending || !memoryJournal) return
  ;(forceSync ? writeJSONSync : writeJSON)(memoryJournal)
  pending = false
}

function scheduleFlush(): void {
  if (flushTimer) return
  flushTimer = window.setTimeout(() => {
    flushTimer = null
    flush(false)
  }, 1500)
}

/** 读取整份流水（进内存；首次调用异步从存储回填） */
export function readJournal(): UsageEvent[] {
  if (!memoryJournal) {
    memoryJournal = []
    if (!hydrateStarted) {
      hydrateStarted = true
      try {
        void platform.native.storeGet(JOURNAL_KEY).then((stored) => {
          if (!Array.isArray(stored)) return
          // 内存里已经追加了新记录时以内存为准，避免异步回填把新记录盖掉
          if (pending && memoryJournal?.length) return
          memoryJournal = stored as UsageEvent[]
        })
      } catch {
        /* 无原生存储：只留内存副本 */
      }
    }
  }
  return memoryJournal
}

/** 追加一条操作流水。tool 必填；kind 默认 'action'；label 可选 */
export function recordEvent(tool: string, kind = 'action', label?: string): void {
  if (!tool) return
  const journal = readJournal()
  journal.push({ t: Date.now(), tool, kind, ...(label ? { label } : {}) })
  // 环形上限：只留最近 JOURNAL_LIMIT 条
  if (journal.length > JOURNAL_LIMIT) journal.splice(0, journal.length - JOURNAL_LIMIT)
  pending = true
  scheduleFlush()
}

/** 按日聚合：'YYYY-MM-DD' -> 当天事件数（供统计/趋势使用） */
export function countByDay(events: UsageEvent[] = readJournal()): Record<string, number> {
  const out: Record<string, number> = {}
  for (const event of events) {
    const key = dayKey(new Date(event.t))
    out[key] = (out[key] ?? 0) + 1
  }
  return out
}

/** 某模块最近 N 条流水 */
export function recentEventsFor(tool: string, limit = 50): UsageEvent[] {
  const journal = readJournal()
  const out: UsageEvent[] = []
  for (let i = journal.length - 1; i >= 0 && out.length < limit; i--) {
    if (journal[i].tool === tool) out.push(journal[i])
  }
  return out
}

/** 立即落盘（设置里「导出 / 立即同步」等场景可主动调） */
export function flushJournal(): void {
  flush(false)
}

if (typeof window !== 'undefined') {
  const syncFlush = () => flush(true)
  window.addEventListener('pagehide', syncFlush)
  window.addEventListener('beforeunload', syncFlush)
}
