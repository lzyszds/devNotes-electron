import { platform } from '../platform'
/*
 * 行情资讯巡检：给定时任务 market_digest 用。
 *
 * 只做「采集 + 规则摘要」，不在后台偷偷调大模型（费钱、也难控频率）。
 * 发现显著涨跌或要闻时返回通知文案；太平淡则返回 null，由调度层选择是否静默。
 */

import { useMarketBoardStore } from '../store/marketBoardStore'

export type MarketDigestResult = {
  /** 是否值得弹系统通知（有显著行情或要闻） */
  notable: boolean
  title: string
  body: string
  movers: { symbol: string; name: string; changePercent: number; price: number }[]
  news: { title: string; sentiment: string; url: string }[]
}

function fmtPct(n: number): string {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}%`
}

export async function collectMarketDigest(options?: {
  changeThreshold?: number
  includeNews?: boolean
  newsLimit?: number
}): Promise<MarketDigestResult> {
  const threshold = Math.max(0.5, options?.changeThreshold ?? 3)
  const includeNews = options?.includeNews !== false
  const newsLimit = Math.min(8, Math.max(1, options?.newsLimit ?? 5))

  const store = useMarketBoardStore.getState()
  const watchlist = store.watchlist
  const spot = watchlist.filter((x) => x.kind === 'spot').map((x) => x.symbol)
  const contracts = watchlist.filter((x) => x.kind === 'contract').map((x) => x.symbol)

  let quotes = store.quotesCache
  const quotesApi = platform.native.marketQuotes
  if (quotesApi && (spot.length || contracts.length)) {
    try {
      const fresh = await quotesApi({ spot, contracts })
      if (fresh?.length) {
        quotes = fresh
        store.setQuotesCache(fresh)
        store.setLastUpdated(Date.now())
      }
    } catch {
      /* 用缓存 */
    }
  }

  const movers = [...quotes]
    .filter((q) => Number.isFinite(q.changePercent) && Math.abs(q.changePercent) >= threshold)
    .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent))
    .slice(0, 8)
    .map((q) => ({
      symbol: q.symbol,
      name: q.name,
      changePercent: q.changePercent,
      price: q.price,
    }))

  let news: MarketDigestResult['news'] = []
  if (includeNews) {
    const newsApi = platform.native.marketNews
    let items = store.newsCache?.items ?? []
    if (newsApi) {
      try {
        const result = await newsApi({ page: 1, pageSize: 20, force: false })
        if (result?.items?.length) {
          items = result.items
          store.setNewsCache({
            items,
            nextPage: Math.max(2, (result.page ?? 1) + 1),
            totalCount: result.totalCount ?? items.length,
            hasMore: Boolean(result.hasMore),
            updatedAt: Date.now(),
          })
        }
      } catch {
        /* 用缓存 */
      }
    }
    news = items.slice(0, newsLimit).map((n) => ({
      title: n.title,
      sentiment: n.sentiment,
      url: n.url,
    }))
  }

  const notableNews = news.filter((n) => n.sentiment === 'bull' || n.sentiment === 'bear')
  const notable = movers.length > 0 || notableNews.length > 0

  const moverLine = movers.length
    ? movers
        .slice(0, 4)
        .map((m) => `${m.symbol} ${fmtPct(m.changePercent)}`)
        .join(' · ')
    : '自选暂无大幅波动'

  const newsLine = notableNews.length
    ? notableNews
        .slice(0, 2)
        .map((n) => `「${n.title.slice(0, 28)}${n.title.length > 28 ? '…' : ''}」`)
        .join(' ')
    : news[0]
      ? `要闻「${news[0].title.slice(0, 28)}${news[0].title.length > 28 ? '…' : ''}」`
      : ''

  const bodyParts = [moverLine]
  if (newsLine) bodyParts.push(newsLine)
  bodyParts.push('打开「合约与股票」查看详情，自行决定是否下单。')

  return {
    notable,
    title: notable ? '行情巡检 · 发现值得关注的波动' : '行情巡检 · 暂无显著行情',
    body: bodyParts.join('\n'),
    movers,
    news,
  }
}
