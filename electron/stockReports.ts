import { ipcMain } from 'electron'
import type Store from 'electron-store'
import { fetchViaNet } from './proxy'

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
  /** 报告正文（markdown） */
  content: string
  /** 最近一次写入该文件的提交时间（ms） */
  updatedAt: number
  /** 从正文里抽出来的股票代码，详情页做联动用 */
  symbols: string[]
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
  }>
}

export interface StockReportsPayload {
  ok: boolean
  config: StockReportsConfig
  reports: StockReportFile[]
  /** 报告更新到的最新日期；用于「今天还没跑」的提示 */
  latestDate: string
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

async function githubJson(url: string): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const res = await fetchViaNet({
    url,
    headers: { Accept: 'application/vnd.github+json' },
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
  const catalog: Array<{ path: string; name: string; date: string; updatedAt: number }> = []
  if (index) {
    for (const item of index.reports) {
      const date = item.date || parseDateFromName(item.name)
      if (!date) continue
      catalog.push({
        path: `${index.reportsPath}/${item.path}`,
        name: item.name,
        date,
        updatedAt: Number(item.updatedAt) || 0,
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

  /* 3) 正文走 raw.githubusercontent.com：免鉴权、不占 API 额度 */
  const reports: StockReportFile[] = []
  const contents = await Promise.all(
    ordered.map(async (file) => {
      const res = await fetchViaNet({ url: rawUrl(config, file.path), timeout: 20000 })
      return { file, text: res.ok ? res.text : '' }
    }),
  )
  for (const { file, text } of contents) {
    if (!text) continue
    reports.push({
      name: file.name,
      path: file.path,
      date: file.date,
      content: text,
      updatedAt: file.updatedAt,
      symbols: extractSymbols(text),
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
    run: await fetchLatestRun(config.repo),
  }
  cache = { key, at: Date.now(), data: payload }
  return { ...payload, cachedAt: cache.at }
}

/**
 * 最近一次分析运行的状态。
 * 仓库是公开的，actions/runs 匿名可读；读不到就安静地不显示，不影响报告本身。
 */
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
  ipcMain.handle('stock-reports-token-status', () => hasTriggerToken(store))
  /* Token 只写不读：返回布尔值即可，避免明文出现在 DevTools / 日志里 */
  ipcMain.handle('stock-reports-save-token', (_event, token: string) => {
    const value = typeof token === 'string' ? token.trim() : ''
    if (value) store.set(TOKEN_KEY, value)
    else clearTriggerToken(store)
    return Boolean(value)
  })
}
