import { platform } from '../../platform'
/*
 * 首批可被智聊调用的应用工具实现。
 *
 * 原则：直接复用现有 IPC / utils，不在这里重写业务；结果压成短 JSON 给模型，
 * 卡片只留一行摘要 + 可选预览（二维码图）。
 */

import QRCode from 'qrcode'
import { lookupIpGeo } from '../ipGeoClient'
import { AI_JUDGE_HANDLERS } from './handlersAiJudge'
import { formatDateKey, getLunarDayDetail } from '../lunarCalendar'
import { useCalendarStore } from '../../store/calendarStore'
import { useMarketBoardStore } from '../../store/marketBoardStore'
import type { AiAppToolDefinition, AiAppToolExecuteResult } from './types'
import { DEV_TOOL_HANDLERS } from './handlersDevTools'
import { CONFIG_TOOL_HANDLERS } from './handlersConfig'

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function okResult(
  payload: Record<string, unknown>,
  summary: string,
  preview?: AiAppToolExecuteResult['preview'],
): AiAppToolExecuteResult {
  return {
    ok: true,
    contentForModel: JSON.stringify(payload),
    summary,
    preview,
  }
}

function failResult(error: string): AiAppToolExecuteResult {
  return {
    ok: false,
    contentForModel: JSON.stringify({ ok: false, error }),
    summary: error,
    error,
  }
}

/* ---------------- IP ---------------- */

const lookupIp: AiAppToolDefinition = {
  name: 'lookup_ip',
  label: 'IP 地址检测',
  description:
    '查询 IP 归属地（国家 / 省市区 / ISP / ASN / 时区 / 坐标）。ip 为空时查本机公网出口。',
  parameters: {
    type: 'object',
    properties: {
      ip: {
        type: 'string',
        description: '要查询的 IPv4/IPv6；省略则查本机出口 IP',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const ip = asString(args.ip)
    try {
      const geo = await lookupIpGeo(ip || undefined)
      if (!geo.ok) return failResult(geo.error || 'IP 查询失败')
      const place = [geo.country, geo.region, geo.city].filter(Boolean).join(' · ')
      return okResult(
        {
          ok: true,
          ip: geo.ip,
          place,
          country: geo.country,
          region: geo.region,
          city: geo.city,
          timezone: geo.timezone,
          asn: geo.asn,
          organization: geo.organization,
          latitude: geo.latitude,
          longitude: geo.longitude,
          source: geo.sourceLabel,
          isSelfLookup: geo.isSelfLookup,
        },
        `${geo.ip}${place ? ` · ${place}` : ''}${geo.organization ? ` · ${geo.organization}` : ''}`,
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : 'IP 查询异常')
    }
  },
}

/* ---------------- 二维码 ---------------- */

const generateQr: AiAppToolDefinition = {
  name: 'generate_qr',
  label: '二维码',
  description: '把文本 / URL 编码成二维码图片，返回可预览的 data URL。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '要编码的文本或链接' },
      size: {
        type: 'number',
        description: '边长像素，默认 240，范围 128–512',
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(args) {
    const text = asString(args.text)
    if (!text) return failResult('缺少要编码的文本')
    const sizeRaw = asNumber(args.size) ?? 240
    const size = Math.min(512, Math.max(128, Math.round(sizeRaw)))
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: size,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      })
      const short = text.length > 48 ? `${text.slice(0, 48)}…` : text
      return okResult(
        {
          ok: true,
          text,
          size,
          /* 模型不需要整段 base64，只告诉它已生成、可在界面预览 */
          imageReady: true,
          note: '二维码已在对话卡片中展示，可让用户下载或复制原文',
        },
        short,
        { type: 'image', dataUrl, alt: `二维码：${short}` },
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '二维码生成失败')
    }
  },
}

/* ---------------- 天气 + 日历摘要 ---------------- */

const getWeather: AiAppToolDefinition = {
  name: 'get_weather',
  label: '天气',
  description:
    '查询日历模块当前城市（或指定坐标）的实时天气与未来几日预报。默认用用户在日历里选好的城市。',
  parameters: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '城市显示名，仅作标注；真正查天气靠 lat/lon' },
      lat: { type: 'number', description: '纬度；省略则用日历已选城市' },
      lon: { type: 'number', description: '经度；省略则用日历已选城市' },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const stored = useCalendarStore.getState().city
    const lat = asNumber(args.lat) ?? stored.lat
    const lon = asNumber(args.lon) ?? stored.lon
    const cityName = asString(args.city) || stored.name || '当前位置'
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return failResult('没有可用的城市坐标，请先在日历里选城或定位')
    }
    try {
      let weather: CalendarDetailedWeatherResult | null = null
      if (platform.native.calendarFetchWeather) {
        weather = await platform.native.calendarFetchWeather({
          city: cityName,
          lat,
          lon,
        })
      } else {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
          `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation_probability,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,uv_index,visibility` +
          `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
          `&timezone=auto&forecast_days=7`
        const resp = await fetch(url)
        if (!resp.ok) throw new Error(`天气接口 HTTP ${resp.status}`)
        const data = (await resp.json()) as Record<string, any>
        const dailyMap: CalendarDetailedWeatherResult['daily'] = {}
        const times: string[] = data?.daily?.time || []
        times.forEach((t, idx) => {
          dailyMap[t] = {
            date: t,
            weatherCode: Number(data.daily.weather_code?.[idx] ?? 2),
            weatherText: '',
            tempMax: Math.round(Number(data.daily.temperature_2m_max?.[idx] ?? 0)),
            tempMin: Math.round(Number(data.daily.temperature_2m_min?.[idx] ?? 0)),
            precipProb: Math.round(Number(data.daily.precipitation_probability_max?.[idx] ?? 0)),
          }
        })
        const now = new Date()
        weather = {
          ok: true,
          city: cityName,
          updatedAt: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
          current: {
            temp: Math.round(Number(data?.current?.temperature_2m ?? 0)),
            feelsLike: Math.round(Number(data?.current?.apparent_temperature ?? 0)),
            weatherCode: Number(data?.current?.weather_code ?? 2),
            weatherText: '',
            precipProb: Math.round(Number(data?.current?.precipitation_probability ?? 0)),
            windDirection: '',
            windSpeed: Math.round(Number(data?.current?.wind_speed_10m ?? 0)),
            humidity: Math.round(Number(data?.current?.relative_humidity_2m ?? 0)),
            aqi: 0,
            aqiLevel: '',
            uvIndex: Math.round(Number(data?.current?.uv_index ?? 0)),
            pressure: Math.round(Number(data?.current?.surface_pressure ?? 0)),
            visibilityKm: Math.round(Number(data?.current?.visibility ?? 0) / 1000),
          },
          hourly: [],
          daily: dailyMap,
        }
      }
      if (!weather || weather.ok === false) {
        return failResult(weather?.error || '天气查询失败')
      }
      const cur = weather.current
      const daily = Object.values(weather.daily || {})
        .slice(0, 5)
        .map((d) => ({
          date: d.date,
          high: d.tempMax,
          low: d.tempMin,
          precipProb: d.precipProb,
          code: d.weatherCode,
          text: d.weatherText || undefined,
        }))
      const summary = `${weather.city || cityName} ${cur.temp}°C` +
        (cur.weatherText ? ` ${cur.weatherText}` : '') +
        ` · 体感 ${cur.feelsLike}°C · 湿度 ${cur.humidity}%`
      return okResult(
        {
          ok: true,
          city: weather.city || cityName,
          updatedAt: weather.updatedAt,
          current: {
            temp: cur.temp,
            feelsLike: cur.feelsLike,
            humidity: cur.humidity,
            precipProb: cur.precipProb,
            windSpeed: cur.windSpeed,
            windDirection: cur.windDirection || undefined,
            uvIndex: cur.uvIndex,
            weatherCode: cur.weatherCode,
            weatherText: cur.weatherText || undefined,
          },
          daily,
        },
        summary,
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '天气查询异常')
    }
  },
}

const calendarToday: AiAppToolDefinition = {
  name: 'calendar_today',
  label: '日历',
  description:
    '读取今天的农历、节气/节日、宜忌，以及用户在日历里登记的今日事项与定时提醒摘要。',
  parameters: {
    type: 'object',
    properties: {
      date: {
        type: 'string',
        description: 'YYYY-MM-DD；省略则为今天',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const dateArg = asString(args.date)
    const dateKey = dateArg || formatDateKey(new Date())
    try {
      const lunar = getLunarDayDetail(dateKey)
      const { events, timedTasks, city } = useCalendarStore.getState()
      const dayEvents = events
        .filter((e) => e.dateKey === dateKey)
        .map((e) => ({
          title: e.title,
          time: e.time,
          category: e.category,
          done: e.done,
          note: e.note || undefined,
        }))
      const activeTasks = timedTasks
        .filter((t) => t.enabled)
        .map((t) => ({
          title: t.title,
          mode: t.mode,
          intervalMinutes: t.mode === 'interval' ? t.intervalMinutes : undefined,
          dailyTime: t.mode === 'daily-time' ? t.dailyTime : undefined,
          workdaysOnly: t.workdaysOnly,
          notifyMode: t.notifyMode || 'both',
        }))
      const festivalBits = [lunar.festival, lunar.solarTerm, lunar.statutory?.label]
        .filter(Boolean)
        .join(' · ')
      const summary =
        `${dateKey} ${lunar.weekdayCN} · ${lunar.lunarFullText}` +
        (festivalBits ? ` · ${festivalBits}` : '') +
        (dayEvents.length ? ` · ${dayEvents.length} 件事项` : '')
      return okResult(
        {
          ok: true,
          dateKey,
          weekday: lunar.weekdayCN,
          lunar: lunar.lunarFullText,
          ganZhiDay: lunar.ganZhiDay,
          zodiac: lunar.zodiac,
          festival: lunar.festival,
          solarTerm: lunar.solarTerm,
          statutory: lunar.statutory || undefined,
          yi: lunar.yi?.slice(0, 8),
          ji: lunar.ji?.slice(0, 8),
          city: city?.name,
          events: dayEvents,
          timedTasks: activeTasks,
        },
        summary,
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '日历读取失败')
    }
  },
}

/* ---------------- 行情 / 资讯 ---------------- */

const marketQuotes: AiAppToolDefinition = {
  name: 'market_quotes',
  label: '行情',
  description:
    '读取合约与股票看板的自选行情。可指定 symbol；不传则返回全部自选最新价与涨跌幅。仅桌面版可实时拉取。',
  parameters: {
    type: 'object',
    properties: {
      symbol: {
        type: 'string',
        description: '可选，如 BTCUSDT / AAPL / sh600000；不传返回全部自选',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const symbolFilter = asString(args.symbol).toUpperCase()
    const store = useMarketBoardStore.getState()
    const watchlist = store.watchlist

    const spot = watchlist.filter((x) => x.kind === 'spot').map((x) => x.symbol)
    const contracts = watchlist.filter((x) => x.kind === 'contract').map((x) => x.symbol)

    let quotes = store.quotesCache
    const api = platform.native.marketQuotes
    if (api && (spot.length || contracts.length)) {
      try {
        const fresh = await api({ spot, contracts })
        if (fresh?.length) {
          quotes = fresh
          store.setQuotesCache(fresh)
          store.setLastUpdated(Date.now())
        }
      } catch {
        /* 有缓存就继续用缓存 */
      }
    }

    if (!quotes.length && !api) {
      return failResult('请在桌面版查看实时行情')
    }
    if (!quotes.length) {
      return failResult('暂无行情数据，请先在「合约与股票」里添加自选')
    }

    let rows = quotes.map((q) => ({
      symbol: q.symbol,
      name: q.name,
      kind: q.kind,
      asset: q.asset,
      price: q.price,
      changePercent: q.changePercent,
      change: q.change,
      currency: q.currency,
    }))
    if (symbolFilter) {
      rows = rows.filter(
        (q) =>
          q.symbol.toUpperCase() === symbolFilter ||
          q.symbol.toUpperCase().replace(/[-_]/g, '') === symbolFilter.replace(/[-_]/g, '') ||
          q.name.toUpperCase().includes(symbolFilter),
      )
      if (!rows.length) return failResult(`自选里没有 ${symbolFilter}`)
    }

    const head = rows
      .slice(0, 3)
      .map((q) => `${q.symbol} ${q.price} (${q.changePercent >= 0 ? '+' : ''}${q.changePercent.toFixed(2)}%)`)
      .join(' · ')
    const more = rows.length > 3 ? ` 等 ${rows.length} 只` : ''
    return okResult(
      {
        ok: true,
        count: rows.length,
        updatedAt: store.lastUpdated,
        quotes: rows.slice(0, 40),
      },
      head + more,
    )
  },
}

const marketNews: AiAppToolDefinition = {
  name: 'market_news',
  label: '资讯',
  description: '拉取 Gate Moments 行情资讯摘要（标题 / 来源 / 情绪 / 链接）。仅桌面版可用。',
  parameters: {
    type: 'object',
    properties: {
      limit: {
        type: 'number',
        description: '返回条数，默认 8，最大 20',
      },
      category: {
        type: 'string',
        enum: ['all', 'crypto', 'equity', 'exchange'],
        description: '分类过滤，默认 all',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const limit = Math.min(20, Math.max(1, Math.round(asNumber(args.limit) ?? 8)))
    const category = asString(args.category) || 'all'
    const store = useMarketBoardStore.getState()
    let items = store.newsCache?.items ?? []

    const api = platform.native.marketNews
    if (api) {
      try {
        const result = await api({ page: 1, pageSize: Math.max(limit, 20), force: false })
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
        /* 走缓存 */
      }
    }

    if (!items.length && !api) return failResult('请在桌面版查看资讯')
    if (!items.length) return failResult('暂无资讯')

    let filtered = items
    if (category !== 'all') {
      filtered = items.filter((n) => n.category === category)
    }
    const slice = filtered.slice(0, limit).map((n) => ({
      title: n.title,
      source: n.source,
      publishedAt: n.publishedAt,
      category: n.category,
      sentiment: n.sentiment,
      url: n.url,
    }))
    if (!slice.length) return failResult('该分类暂无资讯')

    return okResult(
      { ok: true, count: slice.length, items: slice },
      slice[0]?.title || `${slice.length} 条资讯`,
    )
  },
}

/* ---------------- 持仓与资产（买卖规划用） ---------------- */

const marketPortfolio: AiAppToolDefinition = {
  name: 'market_portfolio',
  label: '持仓与资产',
  description:
    '读取 Gate 账户的合约持仓、现货余额、可用保证金、未实现盈亏等，用于帮用户做买卖/减仓/风控规划。只读，不会下单。需已在「合约与股票」配置 API Key。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      includeSpotDust: {
        type: 'boolean',
        description: '是否包含极小额现货灰尘余额；默认 false（过滤 available+locked < 1 的）',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const api = platform.native
    if (!api?.marketAccount) return failResult('持仓数据仅桌面版可用')

    try {
      let status = null
      try {
        status = await api.gateCredentialsStatus?.()
      } catch {
        // 非 Electron 平台该能力直接抛错，当作「未知」继续，由 marketAccount 自己报不可用
      }
      if (status && !status.configured) {
        return failResult('尚未配置 Gate API Key，请先在「合约与股票」里填写')
      }

      const data = await api.marketAccount()
      useMarketBoardStore.getState().setAccountCache(data)

      const includeDust = args.includeSpotDust === true
      const positions = (data.openPositions ?? []).map((p) => ({
        contract: p.contract,
        symbol: p.symbol,
        side: p.side,
        mode: p.mode,
        size: p.size,
        value: p.value,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        unrealisedPnl: p.unrealisedPnl,
        pnlPercent: p.pnlPercent,
        leverage: p.leverage,
        liqPrice: p.liqPrice,
        margin: p.margin,
      }))

      const spotBalances = (data.spotBalances ?? [])
        .filter((b) => includeDust || b.available + b.locked >= 1)
        .map((b) => ({
          currency: b.currency,
          available: b.available,
          locked: b.locked,
          total: b.available + b.locked,
        }))

      const totalAsset =
        data.totalAsset != null && data.unrealisedPnl != null
          ? data.totalAsset + data.unrealisedPnl
          : data.totalAsset

      const summaryParts: string[] = []
      if (totalAsset != null) summaryParts.push(`总资产估值 ≈ ${totalAsset.toFixed(2)} USDT`)
      if (data.unrealisedPnl != null) {
        const sign = data.unrealisedPnl >= 0 ? '+' : ''
        summaryParts.push(`浮盈亏 ${sign}${data.unrealisedPnl.toFixed(2)}`)
      }
      summaryParts.push(`持仓 ${positions.length} 笔`)
      if (data.partial) summaryParts.push('部分接口失败')

      return okResult(
        {
          ok: true,
          disclaimer: '只读快照，非投资建议；不会代为下单。规划时请提示风险与仓位管理。',
          updatedAt: data.updatedAt,
          partial: Boolean(data.partial),
          errors: {
            balance: data.balanceError || undefined,
            position: data.positionError || undefined,
            spot: data.spotError || undefined,
          },
          assets: {
            /** 合约账户权益相关 */
            futuresTotal: data.total,
            futuresAvailable: data.available,
            unrealisedPnl: data.unrealisedPnl,
            /** 合约 total + 现货 USDT */
            totalAsset: data.totalAsset,
            totalAssetSpot: data.totalAssetSpot,
            /** 总资产估值 ≈ totalAsset + unrealisedPnl */
            estimatedEquity: totalAsset,
          },
          openPositions: positions,
          spotBalances,
        },
        summaryParts.join(' · ') || '已读取账户快照',
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '读取持仓失败')
    }
  },
}

export const APP_TOOL_HANDLERS: AiAppToolDefinition[] = [
  lookupIp,
  generateQr,
  getWeather,
  calendarToday,
  marketQuotes,
  marketNews,
  marketPortfolio,
  ...DEV_TOOL_HANDLERS,
  ...AI_JUDGE_HANDLERS,
  ...CONFIG_TOOL_HANDLERS,
]
