/*
 * 代理流量统计：按小时分桶累加上下行字节与峰值速率，再向上聚合出日 / 周 / 月 / 年。
 *
 * 为什么自己轮询 HTTP /connections，而不是复用 clashApi 的 WS /traffic：
 * 统计要的是「累计值」而不是「速率」。clashApi 的订阅只把两次推送的差值换算成 B/s 抛出来，
 * 用速率乘间隔反推字节，会在内核重启、WS 闪断重连这些边界上算错（重启后累计值归零，
 * 差值是负的，直接被 clamp 成 0，中间那段流量就丢了）。
 * GET /connections 一次就带回 uploadTotal / downloadTotal —— 语义就是「内核启动以来一共
 * 走了多少字节」，重启归零、应用重启后续上，全靠这两个数判断。
 *
 * 落盘走 bulkStore 而不是 electron-store：config.json 是整份 JSON 同步写回，
 * 统计这种每分钟都要写一次的 key 塞进去会把主进程拖卡（原因见 bulkStore 头注释）。
 *
 * 保留策略（体积是硬约束：这份 JSON 会一直躺在磁盘上）：
 * - 小时桶只留 35 天：小时视图（24 点）与日视图（30 天）都从这里出；
 * - 超过 35 天的小时桶在落盘前并进天桶（字节相加、峰值取最大），天桶留 5 年，
 *   月 / 年视图与更早的周视图从「天桶 + 小时桶」的并集里聚合；
 * - 两层加起来不到 2000 个桶、约 150KB，且写盘是防抖异步的，不占主线程。
 *
 * 为什么不做「每秒落盘」：采样 5s 一次已经足够精确（字节是累计值，不会漏），
 * 落盘频率只影响「崩溃时最多丢多少」，1 分钟的窗口换来的是主线程零压力。
 */
import { app, ipcMain } from 'electron'
import { CLASH_API_PORT, CLASH_API_SECRET } from './store'
import { bulkGet, bulkSet, flushBulkStoreSync } from '../bulkStore'

/* ===== 纯逻辑区（不依赖 Electron，单测按这对标记切片后直接跑） ===== */

export type TrafficRange = 'hour' | 'day' | 'week' | 'month' | 'year'

/**
 * 落盘用的桶。字段名刻意取短：整份文件是纯数组，字段名每多一个字母就多几 KB。
 * 时间一律用「本地时区的整点 / 整日」做起点 —— 用户看的是自己的钟点，
 * 按 UTC 分桶会让「凌晨 1 点」的数据跑到昨天那一格。
 */
export interface TrafficBucket {
  /** 桶起点（毫秒） */
  t: number
  /** 上行字节 */
  u: number
  /** 下行字节 */
  d: number
  /** 桶内上行峰值速率（字节/秒） */
  pu: number
  /** 桶内下行峰值速率（字节/秒） */
  pd: number
}

/** 渲染层拿到的聚合点（字段名展开，方便界面直接读） */
export interface TrafficPoint {
  t: number
  up: number
  down: number
  peakUp: number
  peakDown: number
}

export interface TrafficTotals {
  up: number
  down: number
  peakUp: number
  peakDown: number
}

export interface TrafficSeries {
  range: TrafficRange
  points: TrafficPoint[]
  totals: TrafficTotals
}

/** IPC 返回值：比 TrafficSeries 多一个「采样是否在跑」，界面据此提示代理没开 */
export interface TrafficStatsSnapshot extends TrafficSeries {
  sampling: boolean
}

/** 落盘文件结构。version 留着是为了以后改桶结构时能识别旧文件并安全丢弃 */
export interface TrafficStatsFile {
  version: 1
  /** 上次采样时内核的累计值：应用重启后据此「续上」，关闭期间跑的流量不会丢 */
  lastUp: number
  lastDown: number
  /** 上次采样时刻（毫秒）；0 表示还没有过采样 */
  lastAt: number
  hours: TrafficBucket[]
  days: TrafficBucket[]
}

/** 每个维度画多少个点。固定点数而不是「有多少给多少」，横轴才是连续的 */
export const RANGE_SPAN: Record<TrafficRange, number> = {
  hour: 24,
  day: 30,
  week: 12,
  month: 12,
  year: 5,
}

const HOUR_MS = 3600_000
/** 采样间隔超过它就不再更新峰值速率：休眠 / 挂起回来后算出的速率没有参考意义 */
export const MAX_RATE_GAP_MS = 30_000
/** 小时桶保留 35 天：比日视图的 30 天多留一点，避免跨月时最后一格被提前折叠 */
export const HOUR_RETENTION_DAYS = 35
/** 天桶保留 5 年：年视图刚好 5 格，再往上翻历史没有意义 */
export const DAY_RETENTION_DAYS = 5 * 365

export function emptyBucket(t: number): TrafficBucket {
  return { t, u: 0, d: 0, pu: 0, pd: 0 }
}

export function emptyFile(): TrafficStatsFile {
  return { version: 1, lastUp: 0, lastDown: 0, lastAt: 0, hours: [], days: [] }
}

export function startOfHour(ms: number): number {
  const date = new Date(ms)
  date.setMinutes(0, 0, 0)
  return date.getTime()
}

/** 某个时刻所属周期的起点。周以周一为界（ISO 8601），和日历的「周」对齐 */
export function periodStart(ms: number, range: TrafficRange): number {
  const date = new Date(ms)
  date.setMinutes(0, 0, 0)
  switch (range) {
    case 'hour':
      return date.getTime()
    case 'day':
      date.setHours(0, 0, 0, 0)
      return date.getTime()
    case 'week': {
      date.setHours(0, 0, 0, 0)
      // getDay() 周日是 0，先挪成「周一 = 0」再往回退
      date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
      return date.getTime()
    }
    case 'month':
      return new Date(date.getFullYear(), date.getMonth(), 1).getTime()
    case 'year':
      return new Date(date.getFullYear(), 0, 1).getTime()
  }
}

/**
 * 以周期为单位平移。用 Date 的日历字段而不是直接加减毫秒：
 * 夏令时切换那天只有 23 / 25 小时，按毫秒加减会把日 / 周的边界推歪。
 */
export function shiftPeriod(start: number, range: TrafficRange, steps: number): number {
  const date = new Date(start)
  switch (range) {
    case 'hour':
      // 小时桶先按毫秒平移再归一到整点，夏令时回拨那一小时才不会错位
      return startOfHour(start + steps * HOUR_MS)
    case 'day':
      date.setDate(date.getDate() + steps)
      return date.getTime()
    case 'week':
      date.setDate(date.getDate() + steps * 7)
      return date.getTime()
    case 'month':
      return new Date(date.getFullYear(), date.getMonth() + steps, 1).getTime()
    case 'year':
      return new Date(date.getFullYear() + steps, 0, 1).getTime()
  }
}

export function mergeBucket(base: TrafficBucket, incoming: TrafficBucket): TrafficBucket {
  return {
    t: base.t,
    u: base.u + incoming.u,
    d: base.d + incoming.d,
    pu: Math.max(base.pu, incoming.pu),
    pd: Math.max(base.pd, incoming.pd),
  }
}

export interface SampleDelta {
  up: number
  down: number
  upRate: number
  downRate: number
  /** 内核累计值变小了 = 内核重启过，本次从新的累计值重新起算 */
  restarted: boolean
}

/**
 * 两次采样之间真正走了多少字节。
 *
 * restarted 时把「当前累计值」整体当成增量：内核重启后累计值归零，重启到这次采样之间
 * 的流量确实发生过，丢掉就少算了；而下一次采样会从新的基线继续，不会重复计。
 * 间隔过长（> MAX_RATE_GAP_MS）只记字节不记速率：休眠回来后拿 2 小时的字节除以 2 小时
 * 得到的「峰值速率」是假的。
 */
export function deltaOf(
  prev: { up: number; down: number; at: number } | null,
  next: { up: number; down: number; at: number },
): SampleDelta {
  if (!prev || prev.at <= 0) return { up: 0, down: 0, upRate: 0, downRate: 0, restarted: false }
  const restarted = next.up < prev.up || next.down < prev.down
  const up = restarted ? next.up : next.up - prev.up
  const down = restarted ? next.down : next.down - prev.down
  const gap = next.at - prev.at
  const usable = gap > 0 && gap <= MAX_RATE_GAP_MS
  const seconds = usable ? gap / 1000 : 0
  return {
    up: Math.max(0, up),
    down: Math.max(0, down),
    upRate: usable ? Math.round(up / seconds) : 0,
    downRate: usable ? Math.round(down / seconds) : 0,
    restarted,
  }
}

/** 把一次采样的增量并进所属小时桶；桶不存在就新建 */
export function accumulate(file: TrafficStatsFile, at: number, delta: SampleDelta): TrafficStatsFile {
  const key = startOfHour(at)
  const hours = [...file.hours]
  const index = hours.findIndex((bucket) => bucket.t === key)
  const base = index >= 0 ? hours[index] : emptyBucket(key)
  const merged: TrafficBucket = {
    t: key,
    u: base.u + delta.up,
    d: base.d + delta.down,
    pu: Math.max(base.pu, delta.upRate),
    pd: Math.max(base.pd, delta.downRate),
  }
  if (index >= 0) hours[index] = merged
  else hours.push(merged)
  return { ...file, hours }
}

/**
 * 过期折叠：小时桶超期并进天桶，天桶超期直接丢。
 * 两层在时间上不重叠（并进来的小时桶会从 hours 里删掉），所以聚合时把两层拼起来
 * 就是完整历史，不需要再判断「这条该从哪层取」。
 */
export function rollup(file: TrafficStatsFile, now: number): TrafficStatsFile {
  const hourCutoff = periodStart(now, 'day') - (HOUR_RETENTION_DAYS - 1) * 24 * HOUR_MS
  const dayCutoff = periodStart(now, 'day') - (DAY_RETENTION_DAYS - 1) * 24 * HOUR_MS

  const keptHours: TrafficBucket[] = []
  const daysByKey = new Map<number, TrafficBucket>(file.days.map((bucket) => [bucket.t, bucket]))
  for (const bucket of file.hours) {
    if (bucket.t >= hourCutoff) {
      keptHours.push(bucket)
      continue
    }
    const dayKey = periodStart(bucket.t, 'day')
    const existing = daysByKey.get(dayKey)
    daysByKey.set(dayKey, existing ? mergeBucket(existing, bucket) : { ...bucket, t: dayKey })
  }

  const days = [...daysByKey.values()].filter((bucket) => bucket.t >= dayCutoff).sort((a, b) => a.t - b.t)
  keptHours.sort((a, b) => a.t - b.t)
  return { ...file, hours: keptHours, days }
}

/**
 * 按维度聚合成固定点数的序列。
 *
 * 没有数据的周期补 0 而不是跳过：横轴必须等距，缺口本身就是「那段时间没流量」的信息。
 * 小时维度只看小时桶就够了 —— 天桶里最老的数据也在 35 天前，落不进 24 小时的窗口；
 * 但这里仍然统一走并集，多一次判断不如少一条特殊路径。
 */
export function aggregate(file: TrafficStatsFile, range: TrafficRange, now: number): TrafficSeries {
  const span = RANGE_SPAN[range]
  const last = periodStart(now, range)
  const starts: number[] = []
  for (let i = span - 1; i >= 0; i -= 1) starts.push(shiftPeriod(last, range, -i))

  const points: TrafficPoint[] = starts.map((t) => ({ t, up: 0, down: 0, peakUp: 0, peakDown: 0 }))
  const slotOf = new Map<number, number>(starts.map((t, index) => [t, index]))

  for (const bucket of [...file.days, ...file.hours]) {
    const slot = slotOf.get(periodStart(bucket.t, range))
    if (slot === undefined) continue
    const point = points[slot]
    point.up += bucket.u
    point.down += bucket.d
    point.peakUp = Math.max(point.peakUp, bucket.pu)
    point.peakDown = Math.max(point.peakDown, bucket.pd)
  }

  const totals = points.reduce<TrafficTotals>(
    (sum, point) => ({
      up: sum.up + point.up,
      down: sum.down + point.down,
      peakUp: Math.max(sum.peakUp, point.peakUp),
      peakDown: Math.max(sum.peakDown, point.peakDown),
    }),
    { up: 0, down: 0, peakUp: 0, peakDown: 0 },
  )

  return { range, points, totals }
}

/** 读回来的文件可能是旧版本 / 被写坏的：结构不对就当空文件，宁可少算也不要崩 */
export function normalizeFile(raw: unknown): TrafficStatsFile {
  const empty = emptyFile()
  if (!raw || typeof raw !== 'object') return empty
  const file = raw as Partial<TrafficStatsFile>
  if (file.version !== 1) return empty
  const list = (value: unknown): TrafficBucket[] =>
    Array.isArray(value)
      ? value
          .filter((item): item is TrafficBucket => Boolean(item) && typeof item === 'object' && Number.isFinite((item as TrafficBucket).t))
          .map((item) => ({
            t: item.t,
            u: Math.max(0, Number(item.u) || 0),
            d: Math.max(0, Number(item.d) || 0),
            pu: Math.max(0, Number(item.pu) || 0),
            pd: Math.max(0, Number(item.pd) || 0),
          }))
      : []
  return {
    version: 1,
    lastUp: Math.max(0, Number(file.lastUp) || 0),
    lastDown: Math.max(0, Number(file.lastDown) || 0),
    lastAt: Math.max(0, Number(file.lastAt) || 0),
    hours: list(file.hours),
    days: list(file.days),
  }
}

/* ===== 纯逻辑区结束 ===== */

/* ---------------- 采样 / 落盘 / IPC ---------------- */

const STORE_KEY = 'proxy-traffic-stats'
/** 采样间隔：字节是累计值，5 秒一次不会漏，只会漏掉「峰值速率」的瞬时尖峰 */
const SAMPLE_INTERVAL_MS = 5_000
/** 落盘间隔：只影响崩溃时最多丢多少数据 */
const FLUSH_INTERVAL_MS = 60_000

let state: TrafficStatsFile | null = null
let dirty = false
/** 最近一次采样是否成功（内核没起 / API 不通时为 false） */
let sampling = false
let registered = false
let sampleTimer: ReturnType<typeof setInterval> | null = null
let flushTimer: ReturnType<typeof setInterval> | null = null
/** 上一次采样还没回来时不再发新请求：内核卡住时避免堆一串悬挂的 fetch */
let inFlight = false

async function fetchTotals(): Promise<{ up: number; down: number } | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${CLASH_API_PORT}/connections`, {
      headers: { Authorization: `Bearer ${CLASH_API_SECRET}` },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return null
    const payload = (await response.json()) as Record<string, unknown>
    // Clash 规范字段是 uploadTotal / downloadTotal；upTotal / downTotal 是 WS /traffic 的叫法，
    // 一并兜住，免得不同版本的内核因为字段名不同就整份统计失效
    const up = Number(payload.uploadTotal ?? payload.upTotal)
    const down = Number(payload.downloadTotal ?? payload.downTotal)
    if (!Number.isFinite(up) || !Number.isFinite(down)) return null
    return { up: Math.max(0, up), down: Math.max(0, down) }
  } catch {
    return null
  }
}

async function sampleOnce(): Promise<void> {
  if (inFlight || !state) return
  inFlight = true
  try {
    const totals = await fetchTotals()
    if (!totals || !state) {
      sampling = false
      return
    }
    const now = Date.now()
    const prev = state.lastAt > 0 ? { up: state.lastUp, down: state.lastDown, at: state.lastAt } : null
    const delta = deltaOf(prev, { up: totals.up, down: totals.down, at: now })
    // 首次采样（或刚重启）没有增量可记，只把基线记下来；下次采样才会算差值
    if (prev) state = accumulate(state, now, delta)
    state = { ...state, lastUp: totals.up, lastDown: totals.down, lastAt: now }
    sampling = true
    if (prev) dirty = true
  } finally {
    inFlight = false
  }
}

function persist(): void {
  if (!state || !dirty) return
  state = rollup(state, Date.now())
  bulkSet(STORE_KEY, state)
  dirty = false
}

/**
 * 注册流量统计的 IPC 与采样定时器。
 *
 * main.ts 只需要调用一次：采样在主进程常驻，和「代理页是否打开」无关 ——
 * 用户关掉工作台时流量照样在走，统计不该跟着界面停。
 */
export function registerTrafficStatsIpc(): void {
  if (registered) return
  registered = true
  state = normalizeFile(bulkGet(STORE_KEY))

  ipcMain.handle('traffic-stats:get', (_event, range: unknown): TrafficStatsSnapshot => {
    const file = state ?? emptyFile()
    const safeRange: TrafficRange =
      range === 'hour' || range === 'day' || range === 'week' || range === 'month' || range === 'year' ? range : 'hour'
    return { ...aggregate(file, safeRange, Date.now()), sampling }
  })

  sampleTimer = setInterval(() => void sampleOnce(), SAMPLE_INTERVAL_MS)
  flushTimer = setInterval(persist, FLUSH_INTERVAL_MS)
  void sampleOnce()

  /*
   * 退出前把还没落盘的统计写掉。
   * bulkSet 自带 500ms 防抖，退出路径上等不起，所以这里直接同步 flush 一次；
   * main.ts 在 will-quit 里也会 flushBulkStoreSync，两处都调是幂等的。
   */
  app.on('before-quit', () => {
    if (sampleTimer) clearInterval(sampleTimer)
    if (flushTimer) clearInterval(flushTimer)
    sampleTimer = null
    flushTimer = null
    persist()
    flushBulkStoreSync()
  })
}
