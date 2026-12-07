import { ipcMain } from 'electron'
import type Store from 'electron-store'
import { fetchViaNet } from './netFetch'

/*
 * AI 股票研判报告：从「我们自己 fork 的 daily_stock_analysis 仓库」拉最新报告。
 *
 * 为什么不在客户端内置 Python 引擎：
 * 研判要接 akshare / litellm / pandas 一整套重依赖，塞进 Electron 里既撑大安装包，
 * 又要给每台机器装 venv、处理 Python 版本与网络，维护成本远大于收益。
 * 现在分析跑在 GitHub Actions（工作日定时 + 手动触发），产物是 markdown；
 * App 只负责把这批 markdown 读回来渲染 —— 数据源就是公开仓库的 raw 文件，
 * 没有额外服务、没有端口、不依赖对方站点是否在线。
 *
 * 为什么不直接走 api.github.com 的 Contents API：
 * raw.githubusercontent.com 免鉴权、不限频、单文件直接拿；Contents API 匿名每小时
 * 只有 60 次，而且返回的是 base64（大报告要再解码一次），没必要。
 * 「有哪些报告」通过仓库的提交记录（API）确定，再逐个走 raw 拉正文并落缓存。
 */

export interface StockReportsConfig {
  /** `owner/repo`；留空视为未配置 */
  repo: string
  /** 报告在仓库里的目录；同步工作流固定推到 .dsa/ */
  reportsPath: string
  /** 分支 */
  branch: string
}

export interface StockReportFile {
  /** 文件名，如 report_20261116.md */
  name: string
  /** 仓库内完整路径 */
  path: string
  /** 日期串 yyyy-mm-dd，用来做列表排序与标题 */
  date: string
  /** 报告正文（markdown）；有 data 字段时仍保留作备份 */
  content: string
  /** 最近一次写入该文件的提交时间（ms） */
  updatedAt: number
  /** 从正文里抽出来的股票代码，详情页做联动用 */
  symbols: string[]
  /** 结构化 JSON（report_YYYYMMDD.json），有则优先用；没有说明该报告是旧格式 */
  data?: StockReportData
}

export interface StockReportsIndex {
  /** 索引生成时间（ms），界面用来显示「报告同步于 …」 */
  generatedAt: number
  /** 报告在仓库里的目录（通常是 .dsa） */
  reportsPath: string
  /** 这次同步的来源：本机同步 = local，云端 Action 同步 = action */
  source: string
  reports: Array<{
    name: string
    /** 相对 reportsPath 的路径 */
    path: string
    date: string
    updatedAt: number
    symbols: string[]
    /**
     * 同名结构化 JSON（report_YYYYMMDD.json）的路径。
     * 只有同步工作流跑过新逻辑之后产出的日期才有；界面要自己再解析 markdown 时用不到。
     */
    dataPath?: string
  }>
}

/** 单只股票的分析结果；字段来自上游 AnalysisResult.to_dict()，这里只挑界面要用的 */
export interface StockAnalysisItem {
  code: string
  name: string | null
  reportType: string | null
  sentimentScore: number | null
  trendPrediction: string | null
  operationAdvice: string | null
  action: string | null
  actionLabel: string | null
  confidenceLevel: string | null
  currentPrice: number | null
  changePct: number | null
  modelUsed: string | null
  analysisSummary: string | null
  keyPoints: string | null
  riskWarning: string | null
  newsSummary: string | null
  /** 上游提示词的结构化仪表盘：core_conclusion / data_perspective / intelligence / battle_plan */
  dashboard: Record<string, unknown> | null
  plan: {
    idealBuy: number | null
    secondaryBuy: number | null
    stopLoss: number | null
    takeProfit: number | null
  }
  createdAt: string | null
}

/** 加密货币那段的分析快照；日报里只有 markdown，这里给的是可渲染的指标 */
export interface CryptoAnalysisItem {
  coin: string
  symbol: string
  name: string
  price: number
  prevClose: number
  changePct: number
  trend: string
  metrics: Record<string, number>
  high20: number | null
  low20: number | null
  avgVol20: number | null
  lastDate: string
  /** 那段日报正文（markdown），可以直接按笔记内核渲染 */
  markdown: string
}

/** report_YYYYMMDD.json 的结构，由 .dsa/run_analysis.py 写出 */
export interface StockReportData {
  version: number
  date: string
  generatedAt: string
  stocks: StockAnalysisItem[]
  crypto: CryptoAnalysisItem[]
}

export interface StockRunStep {
  name: string
  status: string
  conclusion: string | null
  number: number
  startedAt: string | null
  completedAt: string | null
}

export interface StockRunProgress {
  active: boolean
  runId?: number
  workflowName?: string
  status?: string
  conclusion?: string | null
  createdAt?: string
  startedAt?: string
  updatedAt?: string
  htmlUrl?: string
  currentStepName?: string
  completedSteps?: number
  totalSteps?: number
  steps?: StockRunStep[]
}
export interface StockReportsPayload {
  ok: boolean
  config: StockReportsConfig
  reports: StockReportFile[]
  /** 报告更新到的最新日期；用于「今天还没跑」的提示 */
  latestDate: string
  /**
   * 最新一份报告的结构化数据（report_YYYYMMDD.json）。
   * 有它就不用解析 markdown；老报告没有这个文件时这里是 undefined，界面回退到正文。
   */
  data?: StockReportData
  /** 最近一次「手动触发」运行的状态，用来在界面上提示跑成功还是失败 */
  run?: {
    status: string
    conclusion: string | null
    createdAt: string
    htmlUrl: string
  }
  error?: string
  /** 缓存命中时带上，界面不用再显示加载骨架 */
  cachedAt?: number
}

/*
 * 默认指向自己的 fork：分析 Action 跑在 fork 里，报告也只同步回 fork 的 .dsa/，
 * 上游模板仓库里永远没有报告。换仓库在面板左上角设置里改即可。
 */
const DEFAULT_CONFIG: StockReportsConfig = {
  repo: 'lzyszds/daily_stock_analysis',
  reportsPath: '.dsa',
  branch: 'main',
}

const CONFIG_KEY = 'stock-reports-config'
/** 自选清单：界面上可增删排序，触发运行时直接写进 workflow 的 inputs */
const WATCHLIST_KEY = 'stock-reports-watchlist'
/** 远程触发用的 PAT：只写不读，界面上永远看不到明文 */
const TOKEN_KEY = 'stock-reports-token'

export interface StockReportsWatchlistItem {
  /** 提交给 DSA 的代码：AAPL / hk00700 / BTC / ETH */
  code: string
  /** 界面显示名 */
  label: string
  kind: 'us' | 'cn' | 'hk' | 'crypto'
}

/*
 * 默认清单：只放美股 + 加密货币（用户主要玩美股和合约）。
 * 选这些代码的原因见 README 里的注释，核心是「上游数据源确实能拿到」。
 */
const DEFAULT_WATCHLIST: StockReportsWatchlistItem[] = [
  { code: 'BTC', label: '比特币', kind: 'crypto' },
  { code: 'ETH', label: '以太坊', kind: 'crypto' },
  { code: 'MU', label: '美光科技', kind: 'us' },
  { code: 'SNDK', label: '闪迪', kind: 'us' },
  { code: 'NVDA', label: '英伟达', kind: 'us' },
  { code: 'MSFT', label: '微软', kind: 'us' },
  { code: 'SPCX', label: 'SpaceX（私有份额标的）', kind: 'us' },
  { code: 'APLD', label: 'Applied Digital（合约常见标的）', kind: 'us' },
  { code: 'AAPL', label: '苹果', kind: 'us' },
]

export function getWatchlist(store: Store): StockReportsWatchlistItem[] {
  const raw = store.get(WATCHLIST_KEY)
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_WATCHLIST
  return raw
    .filter((item): item is StockReportsWatchlistItem => Boolean(item && typeof item === 'object' && (item as { code?: unknown }).code))
    .map((item) => ({
      code: String(item.code).trim().toUpperCase(),
      label: String(item.label ?? '').trim() || String(item.code).toUpperCase(),
      kind: ['us', 'cn', 'hk', 'crypto'].includes(String(item.kind)) ? item.kind : 'us',
    }))
    .filter((item) => item.code)
}

export function setWatchlist(store: Store, items: StockReportsWatchlistItem[]): StockReportsWatchlistItem[] {
  const cleaned = (Array.isArray(items) ? items : [])
    .map((item) => ({
      code: String(item?.code ?? '').trim().toUpperCase(),
      label: String(item?.label ?? '').trim(),
      kind: (['us', 'cn', 'hk', 'crypto'].includes(String(item?.kind)) ? item.kind : 'us') as StockReportsWatchlistItem['kind'],
    }))
    .filter((item) => /^[A-Z0-9.^-]{1,12}$/.test(item.code))
    .map((item) => ({ ...item, label: item.label || item.code }))
  store.set(WATCHLIST_KEY, cleaned)
  // 清单变了，之前的运行状态不再代表最新输入
  cache = null
  return cleaned
}

/** 提交给 GitHub 的 STOCK_LIST：加密货币写成 COINUSD（上游 split 会把 BTC 当美股 ticker） */
export function toStockList(items: StockReportsWatchlistItem[]): string {
  return items
    .map((item) => (item.kind === 'crypto' ? `${item.code}USD` : item.code))
    .join(',')
}

export function hasTriggerToken(store: Store): boolean {
  return Boolean(String(store.get(TOKEN_KEY) ?? '').trim())
}

export function clearTriggerToken(store: Store): void {
  store.delete(TOKEN_KEY)
}
/** 报告一天最多跑两次（定时 + 偶尔手动），5 分钟缓存足够，免得频繁切 Tab 就刷一次 */
const CACHE_TTL_MS = 5 * 60_000
const MAX_REPORTS = 20

let cache: { key: string; at: number; data: StockReportsPayload } | null = null
/** 到期清空缓存的定时器；不持有它引用的数据，只让事件循环能按时跑一次 */
let expireTimer: ReturnType<typeof setTimeout> | null = null

function normalizeConfig(raw: unknown): StockReportsConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<StockReportsConfig>
  const repo = String(obj.repo ?? '').trim() || DEFAULT_CONFIG.repo
  /* 允许用户直接粘 https://github.com/owner/repo 或末尾带 .git */
  const cleanedRepo = repo
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
  const branch = String(obj.branch ?? '').trim() || DEFAULT_CONFIG.branch
  const reportsPath =
    String(obj.reportsPath ?? '')
      .trim()
      .replace(/^\/+|\/+$/g, '') || DEFAULT_CONFIG.reportsPath
  return { repo: cleanedRepo, branch, reportsPath }
}

export function getStockReportsConfig(store: Store): StockReportsConfig {
  return normalizeConfig(store.get(CONFIG_KEY))
}

export function setStockReportsConfig(store: Store, patch: Partial<StockReportsConfig>): StockReportsConfig {
  const next = normalizeConfig({ ...getStockReportsConfig(store), ...patch })
  store.set(CONFIG_KEY, next)
  cache = null
  return next
}

function parseDateFromName(name: string): string {
  const match = name.match(/(\d{4})-?(\d{2})-?(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : ''
}

/**
 * 从报告正文里抽出被分析过的股票代码。
 * 上游报告里的写法是 `**贵州茅台(600519)**`、`(hk00700)`、`(AAPL)` 这几种，
 * 详情页的 symbol 则是 sh600000 / sz000001 / hk00700 / MU，
 * 所以这里统一吐「去掉市场前缀的大写代码」，渲染层再做宽松匹配。
 */
function extractSymbols(markdown: string): string[] {
  const found = new Set<string>()
  const re = /\(([a-zA-Z]{0,2})(\d{5,6}|[A-Z]{1,5})\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(markdown))) {
    found.add((match[1] + match[2]).toUpperCase())
  }
  return Array.from(found)
}

function rawUrl(config: StockReportsConfig, path: string): string {
  /* 分支名里的 / 不能编码：raw 的路径按 / 切段，feat%2Fx 会被当成一段 404 */
  return `https://raw.githubusercontent.com/${config.repo}/${config.branch}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
}

/** 排序口径：文件名里的日期优先（report_20261116.md 比任何 mtime 都可靠） */
function dateKey(file: { name: string; date: string }): string {
  return `${file.date}-${file.name}`
}

async function fetchReportsIndex(config: StockReportsConfig): Promise<StockReportsIndex | null> {
  const res = await fetchViaNet({ url: rawUrl(config, `${config.reportsPath}/index.json`), timeout: 12000 })
  if (!res.ok) return null
  try {
    const data = JSON.parse(res.text) as StockReportsIndex
    return Array.isArray(data?.reports) ? data : null
  } catch {
    return null
  }
}

async function githubJson(
  url: string,
  token?: string,
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetchViaNet({
    url,
    headers,
    timeout: 15000,
  })
  if (!res.ok) {
    /* 403/429 基本是匿名限频；412 之类少见，统一把状态码抛给界面说清楚 */
    const hint =
      res.status === 403 || res.status === 429
        ? 'GitHub 接口限频（匿名每小时 60 次），稍后再试'
        : `GitHub 返回 ${res.status}`
    return { ok: false, status: res.status, data: null, error: hint }
  }
  try {
    return { ok: true, status: res.status, data: JSON.parse(res.text) }
  } catch {
    return { ok: false, status: res.status, data: null, error: 'GitHub 返回内容不是 JSON' }
  }
}

export async function fetchStockReports(
  store: Store,
  options: { force?: boolean } = {},
): Promise<StockReportsPayload> {
  const config = getStockReportsConfig(store)
  const key = `${config.repo}@${config.branch}/${config.reportsPath}`
  if (!options.force && cache && cache.key === key && Date.now() - cache.at < CACHE_TTL_MS) {
    return { ...cache.data, cachedAt: cache.at }
  }

  const empty = (error: string): StockReportsPayload => ({
    ok: false,
    config,
    reports: [],
    latestDate: '',
    error,
  })

  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo)) {
    return empty('仓库格式应为主人/仓库名，例如 owner/daily_stock_analysis')
  }

  /* 1) 先找仓库里的索引文件。索引由同步端生成，一次请求就知道有哪些报告、各自更新时间，
        不必再为每个文件去敲提交接口（匿名 60 次/小时的额度经不起按文件消耗）。 */
  const index = await fetchReportsIndex(config)
  const catalog: Array<{ path: string; name: string; date: string; updatedAt: number; dataPath?: string }> = []
  if (index) {
    for (const item of index.reports) {
      const date = item.date || parseDateFromName(item.name)
      if (!date) continue
      catalog.push({
        path: `${index.reportsPath}/${item.path}`,
        name: item.name,
        date,
        updatedAt: Number(item.updatedAt) || 0,
        ...(item.dataPath ? { dataPath: `${index.reportsPath}/${item.dataPath}` } : {}),
      })
    }
  } else {
    /* 2) 没有索引（还没跑过同步工作流 / 目录不同）：退回提交记录探测，拿到报告文件清单 */
    const commits = await githubJson(
      `https://api.github.com/repos/${config.repo}/commits?path=${encodeURIComponent(
        config.reportsPath,
      )}&sha=${encodeURIComponent(config.branch)}&per_page=${MAX_REPORTS}`,
    )
    if (!commits.ok) return empty(commits.error || '读取仓库提交失败')
    const seen = new Set<string>()
    for (const commit of Array.isArray(commits.data) ? (commits.data as Array<Record<string, unknown>>) : []) {
      const commitSha = String(commit.sha ?? '')
      if (!commitSha) continue
      const date = String((commit.commit as { committer?: { date?: string } })?.committer?.date ?? '')
      const updatedAt = date ? Date.parse(date) : 0
      const detail = await githubJson(`https://api.github.com/repos/${config.repo}/commits/${commitSha}`)
      const changed = detail.ok ? ((detail.data as { files?: Array<{ filename: string }> }).files ?? []) : []
      for (const file of changed) {
        if (!file.filename?.startsWith(`${config.reportsPath}/`)) continue
        if (!/\.md$/i.test(file.filename)) continue
        const name = file.filename.slice(config.reportsPath.length + 1)
        const day = parseDateFromName(name)
        if (!day || seen.has(file.filename)) continue
        seen.add(file.filename)
        catalog.push({ path: file.filename, name, date: day, updatedAt })
      }
    }
  }

  catalog.sort((a, b) => (a.name < b.name ? 1 : -1))
  const ordered = catalog.slice(0, MAX_REPORTS)

  /* 3) 正文 + 结构化 JSON 并发拉取；JSON 有就用，没有说明是旧报告 */
  const reports: StockReportFile[] = []
  const contents = await Promise.all(
    ordered.map(async (file) => {
      const [mdRes, jsonData] = await Promise.all([
        fetchViaNet({ url: rawUrl(config, file.path), timeout: 20000 }),
        file.dataPath ? fetchReportData(config, file.dataPath) : Promise.resolve(null),
      ])
      return { file, text: mdRes.ok ? mdRes.text : '', jsonData }
    }),
  )
  for (const { file, text, jsonData } of contents) {
    if (!text && !jsonData) continue
    reports.push({
      name: file.name,
      path: file.path,
      date: file.date,
      content: text,
      updatedAt: file.updatedAt,
      symbols: jsonData?.stocks?.map(s => s.code) ?? extractSymbols(text),
      data: jsonData ?? undefined,
    })
  }

  if (!reports.length) {
    return empty(
      `仓库 ${config.repo} 里还没有报告。先跑一次「每日股票分析」，再跑「同步分析报告」把结果推到 .dsa/`,
    )
  }

  const payload: StockReportsPayload = {
    ok: true,
    config,
    reports,
    latestDate: reports[0].date,
    data: reports[0].data,
    run: await fetchLatestRun(config.repo),
  }
  cache = { key, at: Date.now(), data: payload }
  // 到期主动清空：payload 是全量研判报告，不读它也别让它一直占着主进程内存
  if (!expireTimer) {
    expireTimer = setTimeout(() => {
      expireTimer = null
      if (cache && Date.now() - cache.at >= CACHE_TTL_MS) cache = null
    }, CACHE_TTL_MS)
    expireTimer.unref?.()
  }
  return { ...payload, cachedAt: cache.at }
}

/** 拉最新一份结构化报告；格式不对就当没有，宁可回退解析正文也不让界面报错 */
async function fetchReportData(
  config: StockReportsConfig,
  path: string,
): Promise<StockReportData | null> {
  const res = await fetchViaNet({ url: rawUrl(config, path), timeout: 15000 })
  if (!res.ok) return null
  try {
    const data = JSON.parse(res.text) as StockReportData
    if (!Array.isArray(data?.stocks) || !Array.isArray(data?.crypto)) return null
    return data
  } catch {
    return null
  }
}

/**
 * 实时查询 GitHub Actions 工作流运行进度（含 Job Steps 细粒度阶段）。
 * 同时支持监测「每日股票分析」与后续自动触发的「同步分析报告」两阶段工作流。
 */
export async function fetchStockRunProgress(store: Store): Promise<StockRunProgress> {
  const config = getStockReportsConfig(store)
  if (!/^[\w.-]+\/[\w.-]+$/.test(config.repo)) return { active: false }
  const token = String(store.get(TOKEN_KEY) ?? '').trim() || undefined

  const res = await githubJson(
    `https://api.github.com/repos/${config.repo}/actions/runs?per_page=6`,
    token,
  )
  if (!res.ok || !Array.isArray((res.data as { workflow_runs?: unknown[] })?.workflow_runs)) {
    return { active: false }
  }

  const runs = (res.data as { workflow_runs: Array<Record<string, unknown>> }).workflow_runs
  if (!runs.length) return { active: false }

  /* 优先找正在排队 / 运行中的工作流；若都已结束，则取最近一次非 skipped 的运行 */
  const activeRun = runs.find((r) => {
    const st = String(r.status ?? '')
    return st === 'in_progress' || st === 'queued' || st === 'waiting' || st === 'pending'
  })
  const latestRelevant =
    activeRun ??
    runs.find((r) => String(r.conclusion ?? '') !== 'skipped') ??
    runs[0]

  if (!latestRelevant) return { active: false }

  const runId = Number(latestRelevant.id)
  const status = String(latestRelevant.status ?? '')
  const conclusion =
    latestRelevant.conclusion == null ? null : String(latestRelevant.conclusion)
  const isRunning =
    status === 'in_progress' ||
    status === 'queued' ||
    status === 'waiting' ||
    status === 'pending'

  const base: StockRunProgress = {
    active: isRunning,
    runId,
    workflowName: String(latestRelevant.name ?? '每日股票分析'),
    status,
    conclusion,
    createdAt: String(latestRelevant.created_at ?? ''),
    startedAt: String(
      latestRelevant.run_started_at ?? latestRelevant.created_at ?? '',
    ),
    updatedAt: String(latestRelevant.updated_at ?? ''),
    htmlUrl: String(latestRelevant.html_url ?? ''),
  }

  /* 仅在运行中或刚结束 3 分钟内拉取 jobs steps，节省请求次数 */
  const updatedMs = base.updatedAt ? Date.parse(base.updatedAt) : 0
  const recentlyFinished =
    !isRunning && updatedMs > 0 && Date.now() - updatedMs < 3 * 60_000

  if (runId && (isRunning || recentlyFinished)) {
    const jobsRes = await githubJson(
      `https://api.github.com/repos/${config.repo}/actions/runs/${runId}/jobs`,
      token,
    )
    if (
      jobsRes.ok &&
      Array.isArray((jobsRes.data as { jobs?: unknown[] })?.jobs)
    ) {
      const jobs = (jobsRes.data as { jobs: Array<Record<string, unknown>> })
        .jobs
      const job =
        jobs.find((j) => String(j.status) === 'in_progress') ?? jobs[0]
      if (job && Array.isArray(job.steps)) {
        /* 过滤掉 Set up job 和 Post 清理步骤，只算真实业务步骤 */
        const rawSteps = job.steps as Array<Record<string, unknown>>
        const steps: StockRunStep[] = rawSteps
          .filter((s) => {
            const name = String(s.name ?? '')
            return !/^Set up job$/i.test(name) && !/^Post /i.test(name) && !/^Complete job$/i.test(name)
          })
          .map((s) => ({
            name: String(s.name ?? ''),
            status: String(s.status ?? ''),
            conclusion: s.conclusion == null ? null : String(s.conclusion),
            number: Number(s.number ?? 0),
            startedAt: s.started_at == null ? null : String(s.started_at),
            completedAt: s.completed_at == null ? null : String(s.completed_at),
          }))

        const completedSteps = steps.filter(
          (s) => s.status === 'completed',
        ).length
        const currentStep =
          steps.find((s) => s.status === 'in_progress') ??
          steps.find((s) => s.status === 'pending' || s.status === 'queued')

        base.steps = steps
        base.completedSteps = completedSteps
        base.totalSteps = steps.length
        base.currentStepName =
          currentStep?.name ??
          (isRunning ? '准备运行环境…' : conclusion === 'success' ? '已完成' : '已结束')
      }
    }
  }

  return base
}
async function fetchLatestRun(repo: string): Promise<StockReportsPayload['run']> {
  const res = await githubJson(
    `https://api.github.com/repos/${repo}/actions/runs?per_page=1&event=workflow_dispatch&status=completed`,
  )
  if (!res.ok || !Array.isArray((res.data as { workflow_runs?: unknown[] })?.workflow_runs)) {
    return undefined
  }
  const runs = (res.data as { workflow_runs: Array<Record<string, unknown>> }).workflow_runs
  const run = runs[0]
  if (!run) return undefined
  return {
    status: String(run.status ?? ''),
    conclusion: run.conclusion == null ? null : String(run.conclusion),
    createdAt: String(run.created_at ?? ''),
    htmlUrl: String(run.html_url ?? ''),
  }
}

/** 手动触发一次分析（需要有 workflow 写权限的 PAT；没配就只在界面上引导去网页点） */
/**
 * 手动触发一次分析。
 *
 * 为什么要 PAT：workflow_dispatch 必须有 actions:write 权限，匿名接口做不到。
 * Token 只存在 electron-store 里（本机），不会回传渲染层，也不会写进报告仓库。
 */
export async function triggerStockAnalysis(
  store: Store,
  options: { stocks?: string } = {},
): Promise<{ ok: boolean; message: string; htmlUrl?: string; error?: string }> {
  const config = getStockReportsConfig(store)
  const webUrl = `https://github.com/${config.repo}/actions/workflows/00-daily-analysis.yml`
  const token = String(store.get(TOKEN_KEY) ?? '').trim()
  if (!token) {
    return {
      ok: false,
      message: '需要先在「AI研判 → 设置」里填 actions:write 权限的 GitHub Token',
      htmlUrl: webUrl,
    }
  }
  const stocks = options.stocks?.trim() || toStockList(getWatchlist(store))
  const res = await fetchViaNet({
    url: `https://api.github.com/repos/${config.repo}/actions/workflows/00-daily-analysis.yml/dispatches`,
    method: 'POST',
    timeout: 15000,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: config.branch, inputs: { stock_list: stocks, force_run: 'true' } }),
  })
  if (res.status === 204) {
    cache = null
    return {
      ok: true,
      message: `已提交，正在分析 ${stocks.split(',').length} 个标的（约 3~5 分钟，完成后点刷新）`,
      htmlUrl: webUrl,
    }
  }
  /* 404 常见于：Workflow 文件不在该分支 / Token 对仓库没有权限 */
  const hint =
    res.status === 401
      ? 'Token 无效或已过期'
      : res.status === 403
        ? 'Token 缺少 actions:write 权限'
        : res.status === 404
          ? '找不到工作流（仓库或分支不对，或 Token 没有该仓库权限）'
          : `触发失败（HTTP ${res.status}）`
  return { ok: false, message: hint, htmlUrl: webUrl }
}

export function registerStockReportsIpc(store: Store): void {
  ipcMain.handle('stock-reports-config', () => getStockReportsConfig(store))
  ipcMain.handle('stock-reports-save-config', (_event, patch: Partial<StockReportsConfig>) =>
    setStockReportsConfig(store, patch ?? {}),
  )
  ipcMain.handle('stock-reports-list', (_event, payload?: { force?: boolean }) =>
    fetchStockReports(store, { force: !!payload?.force }),
  )
  ipcMain.handle('stock-reports-watchlist', () => ({
    items: getWatchlist(store),
    stockList: toStockList(getWatchlist(store)),
  }))
  ipcMain.handle('stock-reports-save-watchlist', (_event, items: StockReportsWatchlistItem[]) => {
    const saved = setWatchlist(store, items)
    return { items: saved, stockList: toStockList(saved) }
  })
  ipcMain.handle('stock-reports-run', (_event, payload?: { stocks?: string }) =>
    triggerStockAnalysis(store, { stocks: payload?.stocks }),
  )
  ipcMain.handle('stock-reports-progress', () => fetchStockRunProgress(store))
  ipcMain.handle('stock-reports-token-status', () => hasTriggerToken(store))
  /* Token 只写不读：返回布尔值即可，避免明文出现在 DevTools / 日志里 */
  ipcMain.handle('stock-reports-save-token', (_event, token: string) => {
    const value = typeof token === 'string' ? token.trim() : ''
    if (value) store.set(TOKEN_KEY, value)
    else clearTriggerToken(store)
    return Boolean(value)
  })
}
