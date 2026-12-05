import { platform } from '../../../platform'
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BrainCircuit,
  Newspaper,
  Activity,
  TrendingDown,
  TrendingUp,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import {
  type MarketQuoteSnap,
  type MarketWatchItem,
  useMarketBoardStore,
} from "../../../store/marketBoardStore";
import { marketIconFallback, marketIconUrl } from "../../../utils/marketSymbolIcon";

type CandleInterval = "1h" | "4h" | "1d";

type Props = {
  item: MarketWatchItem;
  quote?: MarketQuoteSnap;
  onBack: () => void;
  /** 切到 AI 研判 Tab 并锁定这只标的；由看板父组件决定怎么跳 */
  onOpenResearch?: () => void;
};

type SymbolNewsItem = {
  id: string;
  title: string;
  content: string;
  source: string;
  publishedAt: string;
  category: "equity" | "crypto" | "exchange";
  sentiment: "bull" | "bear" | "neutral";
  url?: string;
};

type TradeFlow = {
  items: Array<{
    id: string;
    side: "buy" | "sell";
    price: number;
    amount: number;
    notional: number;
    at: number;
  }>;
  buyNotional: number;
  sellNotional: number;
  sampleCount: number;
  updatedAt: number;
};

const INTERVALS: { value: CandleInterval; label: string }[] = [
  { value: "1h", label: "1 小时" },
  { value: "4h", label: "4 小时" },
  { value: "1d", label: "日线" },
];

const baseSymbol = (symbol: string) =>
  symbol.replace(/USDT$/i, "").toUpperCase();

const fmt = (n: number, digits = 2) => {
  if (!Number.isFinite(n)) return "--";
  return n.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

function money(n: number | undefined, currency = "USDT"): string {
  if (n == null || !Number.isFinite(n)) return "--";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const digits = abs >= 100 ? 2 : abs >= 1 ? 2 : 4;
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (currency === "USDT" || currency === "USD") return `${sign}$${formatted}`;
  if (currency === "CNY") return `${sign}¥${formatted}`;
  if (currency === "HKD") return `${sign}HK$${formatted}`;
  return `${sign}${formatted} ${currency}`;
}

function formatCompact(value?: number, currency = "USDT") {
  if (value == null || !Number.isFinite(value)) return "--";
  const prefix =
    currency === "USDT" || currency === "USD"
      ? "$"
      : currency === "CNY"
      ? "¥"
      : "";
  const suffix = currency === "HKD" ? " HKD" : "";
  if (value >= 1e9) return `${prefix}${(value / 1e9).toFixed(1)}B${suffix}`;
  if (value >= 1e6) return `${prefix}${(value / 1e6).toFixed(1)}M${suffix}`;
  return `${prefix}${fmt(value, 0)}${suffix}`;
}

/** 市值字段腾讯按「亿元」给，统一成可读文案 */
function formatYiCap(value?: number, currency = "CNY") {
  if (value == null || !Number.isFinite(value) || value <= 0) return "--";
  if (currency === "USD") return `$${fmt(value, 2)} 亿`;
  if (currency === "HKD") return `HK$${fmt(value, 2)} 亿`;
  return `¥${fmt(value, 2)} 亿`;
}

function SymbolIcon({
  item,
  size,
}: {
  item: { symbol: string; name?: string };
  size: number;
}) {
  const symbol = item.symbol;
  const src = marketIconUrl(symbol);
  const fallback = marketIconFallback(symbol, item.name);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [symbol]);
  return (
    <span
      className="shrink-0 rounded-full border border-[var(--cf-line)] bg-[var(--cf-glass-fill)] overflow-hidden inline-flex items-center justify-center text-[10px] font-semibold text-[var(--cf-muted)] leading-none"
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
      aria-hidden
    >
      {!failed && src ? (
        <img
          key={src}
          src={src}
          alt=""
          width={size}
          height={size}
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="select-none">{fallback}</span>
      )}
    </span>
  );
}

function buildChartPath(
  series: number[],
  width: number,
  height: number,
): { line: string; area: string; positive: boolean } {
  if (series.length < 2) return { line: "", area: "", positive: true };
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  const padY = 8;
  const eff = height - padY * 2;
  const points = series.map((v, i) => {
    const x = (i / (series.length - 1)) * width;
    const y = height - padY - ((v - min) / range) * eff;
    return { x, y };
  });
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const area = `M ${first.x.toFixed(1)} ${height} L ${points
    .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" L ")} L ${last.x.toFixed(1)} ${height} Z`;
  const positive = series[series.length - 1]! >= series[0]!;
  return { line, area, positive };
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl bg-[var(--cf-glass-fill)]/80 border border-[var(--cf-line)] px-3 py-2.5">
      <div className="text-[10px] text-[var(--cf-faint)]">{label}</div>
      <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-[var(--cf-ink)] truncate">
        {value}
      </div>
    </div>
  );
}

/**
 * 看板内全屏详情：大走势图 + 盘口/基本面 + 相关资讯。
 * 状态不持久化；返回由父组件关 detailOpen。
 */
export default function MarketSymbolDetail({
  item,
  quote,
  onBack,
  onOpenResearch,
}: Props) {
  const [candleInterval, setCandleInterval] = useState<CandleInterval>("1h");
  const [series, setSeries] = useState<number[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [symbolNews, setSymbolNews] = useState<SymbolNewsItem[] | null>(null);
  const [symbolNewsLoading, setSymbolNewsLoading] = useState(false);
  const [tradeFlow, setTradeFlow] = useState<TradeFlow | null>(null);
  const [tradeLoading, setTradeLoading] = useState(false);
  const seqRef = useRef(0);
  const newsSeq = useRef(0);
  const tradeSeq = useRef(0);

  const refreshIntervalSec = useMarketBoardStore((s) => s.refreshIntervalSec);
  const [refreshingAll, setRefreshingAll] = useState(false);

  const positive = (quote?.changePercent ?? 0) >= 0;
  const currency = quote?.currency ?? "USDT";
  const isContract = item.kind === "contract";
  const isEquity = item.asset === "equity";

  const fetchChart = useCallback(
    async (silent = false) => {
      const api = platform.native.marketCandles;
      if (!api) return;
      const seq = ++seqRef.current;
      if (!silent) setChartLoading(true);
      try {
        const result = await api({
          symbol: item.symbol,
          kind: item.kind,
          interval: candleInterval,
        });
        if (seq === seqRef.current) setSeries(Array.isArray(result) ? result : []);
      } catch {
        if (!silent && seq === seqRef.current) setSeries([]);
      } finally {
        if (!silent && seq === seqRef.current) setChartLoading(false);
      }
    },
    [item.symbol, item.kind, candleInterval],
  );

  const fetchTrades = useCallback(
    async (silent = false) => {
      const api = platform.native.marketTrades;
      if (!api) return;
      const seq = ++tradeSeq.current;
      if (!silent) setTradeLoading(true);
      try {
        const result = await api({
          symbol: item.symbol,
          kind: item.kind,
          asset: item.asset,
          limit: 500,
        });
        if (seq === tradeSeq.current) setTradeFlow(result);
      } catch {
        if (!silent && seq === tradeSeq.current) setTradeFlow(null);
      } finally {
        if (!silent && seq === tradeSeq.current) setTradeLoading(false);
      }
    },
    [item.symbol, item.kind, item.asset],
  );

  const fetchNews = useCallback(
    async (options?: { force?: boolean; silent?: boolean }) => {
      const api = platform.native.marketSymbolNews;
      if (!api) return;
      const seq = ++newsSeq.current;
      if (!options?.silent) {
        setSymbolNewsLoading(true);
        if (symbolNews === null) setSymbolNews(null);
      }
      try {
        const result = await api({
          currency: item.symbol,
          name: item.name,
          asset: item.asset,
          limit: 20,
          force: options?.force,
        });
        if (seq === newsSeq.current) setSymbolNews(result);
      } catch {
        if (!options?.silent && seq === newsSeq.current) setSymbolNews([]);
      } finally {
        if (!options?.silent && seq === newsSeq.current) setSymbolNewsLoading(false);
      }
    },
    [item.symbol, item.name, item.asset, symbolNews],
  );

  // 标的或周期变动时初始化拉取
  useEffect(() => {
    void fetchChart(false);
  }, [fetchChart]);

  useEffect(() => {
    void fetchTrades(false);
  }, [fetchTrades]);

  useEffect(() => {
    void fetchNews({ force: false, silent: false });
  }, [item.symbol, item.name, item.asset]);

  // 定时静默轮询：如果用户设置了自动刷新，按设定的频率定时静默刷新
  useEffect(() => {
    if (refreshIntervalSec <= 0) return;
    // 资金流成交流可跟随设定的节奏（保底 3s 刷新）
    const tradeInterval = Math.max(3, refreshIntervalSec) * 1000;
    const tradeTimer = setInterval(() => {
      void fetchTrades(true);
    }, tradeInterval);

    // 资讯和走势图相对低频（保底 15s 刷新），跳过缓存拉取最新消息
    const newsInterval = Math.max(15, refreshIntervalSec) * 1000;
    const newsTimer = setInterval(() => {
      void fetchNews({ force: true, silent: true });
      void fetchChart(true);
    }, newsInterval);

    return () => {
      clearInterval(tradeTimer);
      clearInterval(newsTimer);
    };
  }, [refreshIntervalSec, fetchTrades, fetchNews, fetchChart]);

  const handleRefreshAll = async () => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    try {
      await Promise.allSettled([
        fetchChart(false),
        fetchTrades(false),
        fetchNews({ force: true, silent: false }),
      ]);
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleOpenNews = (url?: string) => {
    if (!url) return;
    if (platform.shell.openExternal) {
      void platform.shell.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const chart = useMemo(
    () => buildChartPath(series, 640, 200),
    [series],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4 overflow-y-auto thin-scrollbar pr-4">
      {/* 顶栏：返回 + 标的头 */}
      <div className="flex items-start justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-[var(--cf-line)] bg-white text-xs text-[var(--cf-ink-2)] hover:bg-[var(--cf-glass-fill)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshingAll}
            title="刷新走势、资金流与资讯"
            className="shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-[var(--cf-line)] bg-white text-xs text-[var(--cf-ink-2)] hover:bg-[var(--cf-glass-fill)] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                refreshingAll ? "animate-spin text-[var(--cf-ink)]" : "text-[var(--cf-muted)]"
              }`}
            />
            刷新
          </button>
          {/* 只有股票才进 AI 研判：日报只覆盖 A 股 / 港股 / 美股，数字货币没有对应报告 */}
          {isEquity && onOpenResearch && (
            <button
              type="button"
              onClick={onOpenResearch}
              title="查看这只股票的 AI 研判报告"
              className="shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-[var(--cf-line)] bg-[var(--cf-accent)] text-white text-xs hover:bg-[var(--cf-accent)]"
            >
              <BrainCircuit className="w-3.5 h-3.5" />
              AI 研判
            </button>
          )}
          <SymbolIcon item={item} size={36} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[var(--cf-ink)] truncate">
                {item.name || baseSymbol(item.symbol)}
              </h2>
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-[var(--cf-wash)] text-[var(--cf-muted)] font-medium">
                {isContract
                  ? "永续合约"
                  : isEquity
                  ? "股票"
                  : "现货"}
              </span>
            </div>
            <div className="text-[11px] font-mono text-[var(--cf-faint)] mt-0.5">
              {item.symbol}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div
            className={`text-xl font-bold font-mono tabular-nums ${
              positive ? "text-[var(--cf-jade)]" : "text-[var(--cf-danger)]"
            }`}
          >
            {money(quote?.price, currency)}
          </div>
          <div
            className={`mt-0.5 inline-flex items-center gap-1 text-xs font-mono ${
              positive ? "text-[var(--cf-jade)]" : "text-[var(--cf-danger)]"
            }`}
          >
            {positive ? (
              <TrendingUp className="w-3.5 h-3.5" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5" />
            )}
            {quote
              ? `${positive ? "+" : ""}${fmt(quote.changePercent)}% · ${money(
                  quote.change,
                  currency,
                )}`
              : "--"}
          </div>
        </div>
      </div>

      {/* 大走势图 */}
      <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="text-xs font-bold text-[var(--cf-ink)]">价格走势</div>
          <div className="flex items-center gap-1 bg-[var(--cf-wash)]/90 p-0.5 rounded-lg">
            {INTERVALS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCandleInterval(opt.value)}
                className={`px-2.5 py-1 rounded-md text-[11px] transition-colors ${
                  candleInterval === opt.value
                    ? "bg-[var(--cf-accent)] text-white"
                    : "text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="relative h-[200px] rounded-xl bg-gradient-to-b from-[var(--cf-glass-fill)]/80 to-white border border-[var(--cf-line)] overflow-hidden">
          {chart.line ? (
            <svg
              className="w-full h-full"
              viewBox="0 0 640 200"
              preserveAspectRatio="none"
              aria-label={`${item.symbol} ${candleInterval} 走势`}
            >
              <defs>
                <linearGradient id="detail-area" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={chart.positive ? "var(--cf-jade)" : "var(--cf-danger)"}
                    stopOpacity="0.22"
                  />
                  <stop
                    offset="100%"
                    stopColor={chart.positive ? "var(--cf-jade)" : "var(--cf-danger)"}
                    stopOpacity="0"
                  />
                </linearGradient>
              </defs>
              <path d={chart.area} fill="url(#detail-area)" />
              <polyline
                points={chart.line}
                fill="none"
                stroke={chart.positive ? "var(--cf-jade)" : "var(--cf-danger)"}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--cf-faint)]">
              {chartLoading ? "走势加载中…" : "暂无该周期走势数据"}
            </div>
          )}
        </div>
        {series.length >= 2 && (
          <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-[var(--cf-faint)]">
            <span>低 {money(Math.min(...series), currency)}</span>
            <span>
              {series.length} 点 ·{" "}
              {INTERVALS.find((i) => i.value === candleInterval)?.label}
            </span>
            <span>高 {money(Math.max(...series), currency)}</span>
          </div>
        )}
      </section>

      {/* 盘口 */}
      <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs space-y-3">
        <div className="text-xs font-bold text-[var(--cf-ink)]">盘口摘要</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {isEquity || !isContract ? (
            <>
              <Metric label="今开" value={money(quote?.open, currency)} />
              <Metric label="昨收" value={money(quote?.prevClose, currency)} />
              <Metric label="最高" value={money(quote?.high24h, currency)} />
              <Metric label="最低" value={money(quote?.low24h, currency)} />
              <Metric
                label="成交额"
                value={formatCompact(quote?.turnover24h, currency)}
              />
              <Metric
                label="成交量"
                value={
                  quote?.volume != null && Number.isFinite(quote.volume)
                    ? fmt(quote.volume, 0)
                    : "--"
                }
              />
              <Metric
                label="振幅"
                value={
                  quote?.amplitude != null
                    ? `${fmt(quote.amplitude)}%`
                    : "--"
                }
              />
              <Metric
                label="换手率"
                value={
                  quote?.turnoverRate != null
                    ? `${fmt(quote.turnoverRate)}%`
                    : "--"
                }
              />
            </>
          ) : (
            <>
              <Metric
                label="标记价格"
                value={money(quote?.markPrice, "USDT")}
              />
              <Metric
                label="持仓总量 OI"
                value={formatCompact(quote?.openInterest)}
              />
              <Metric label="最高" value={money(quote?.high24h, currency)} />
              <Metric label="最低" value={money(quote?.low24h, currency)} />
              <Metric
                label="24h 成交额"
                value={formatCompact(quote?.turnover24h)}
              />
              <Metric
                label="资金费率"
                value={
                  quote?.fundingRate != null
                    ? `${quote.fundingRate >= 0 ? "+" : ""}${quote.fundingRate.toFixed(4)}%`
                    : "--"
                }
              />
              <Metric
                label="多头占比"
                value={
                  quote?.longRatio != null
                    ? `${(quote.longRatio * 100).toFixed(1)}%`
                    : "--"
                }
              />
              <Metric
                label="费率周期"
                value={
                  quote?.fundingIntervalHours != null
                    ? `${fmt(quote.fundingIntervalHours, 0)}h`
                    : "--"
                }
              />
            </>
          )}
        </div>
      </section>

      {/* 基本面：仅股票 */}
      {isEquity && (
        <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs space-y-3">
          <div className="text-xs font-bold text-[var(--cf-ink)]">基本面</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Metric
              label="市盈率 PE"
              value={quote?.pe != null ? fmt(quote.pe) : "--"}
            />
            <Metric
              label="市净率 PB"
              value={quote?.pb != null ? fmt(quote.pb) : "--"}
            />
            <Metric
              label="总市值"
              value={formatYiCap(quote?.marketCap, currency)}
            />
            <Metric
              label="流通市值"
              value={formatYiCap(quote?.floatMarketCap, currency)}
            />
          </div>
          <p className="text-[10px] text-[var(--cf-faint)]">
            基本面取自腾讯行情字段，仅供参考；部分美股/港股可能暂无数据。
          </p>
        </section>
      )}

      {/* 实时资金流：公开成交记录按主动买卖方向聚合，口径不冒充大单或账户净流入 */}
      <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs font-bold text-[var(--cf-ink)] flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[var(--cf-muted)]" />
            资金流向（近 500 笔成交）
          </div>
          <span className="text-[10px] text-[var(--cf-faint)]">
            {tradeFlow?.sampleCount
              ? `${tradeFlow.sampleCount} 笔 · ${new Date(tradeFlow.updatedAt).toLocaleTimeString()}`
              : "公开成交统计"}
          </span>
        </div>
        {tradeLoading ? (
          <div className="text-[11px] text-[var(--cf-faint)] py-4 text-center">资金流加载中…</div>
        ) : tradeFlow?.sampleCount ? (
          <div className="grid grid-cols-2 gap-2">
            <Metric
              label="主动买入成交额"
              value={formatCompact(tradeFlow.buyNotional, currency)}
            />
            <Metric
              label="主动卖出成交额"
              value={formatCompact(tradeFlow.sellNotional, currency)}
            />
            <Metric
              label="买入占比（样本）"
              value={`${(
                (tradeFlow.buyNotional /
                  Math.max(1, tradeFlow.buyNotional + tradeFlow.sellNotional)) *
                100
              ).toFixed(1)}%`}
            />
            <Metric
              label="卖出占比（样本）"
              value={`${(
                (tradeFlow.sellNotional /
                  Math.max(1, tradeFlow.buyNotional + tradeFlow.sellNotional)) *
                100
              ).toFixed(1)}%`}
            />
          </div>
        ) : (
          <div className="text-[11px] text-[var(--cf-faint)] py-4 text-center">
            暂时无法取得该标的公开成交数据
          </div>
        )}
        <p className="text-[10px] text-[var(--cf-faint)]">
          仅统计 Gate 最近成交样本，不等于全市场资金净流入或大单数据。
        </p>
      </section>

      {/* 时间线：最近成交按时间倒序，买卖方向用颜色区分 */}
      <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs font-bold text-[var(--cf-ink)]">时间线（最近成交）</div>
          <span className="text-[10px] text-[var(--cf-faint)]">Gate 公开成交流</span>
        </div>
        {tradeLoading ? (
          <div className="text-[11px] text-[var(--cf-faint)] py-4 text-center">成交加载中…</div>
        ) : tradeFlow?.items?.length ? (
          <ul className="divide-y divide-[var(--cf-line)]">
            {tradeFlow.items.slice(0, 12).map((trade) => (
              <li
                key={trade.id}
                className="grid grid-cols-[4.5rem_2rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 sm:gap-3 py-1.5 text-[11px] font-mono tabular-nums"
              >
                <span className="whitespace-nowrap text-[var(--cf-faint)]">
                  {new Date(trade.at).toLocaleTimeString()}
                </span>
                <span
                  className={`whitespace-nowrap text-center font-sans ${
                    trade.side === "buy" ? "text-[var(--cf-jade)]" : "text-[var(--cf-danger)]"
                  }`}
                >
                  {trade.side === "buy" ? "买入" : "卖出"}
                </span>
                <span className="whitespace-nowrap text-right text-[var(--cf-ink-2)]">
                  {money(trade.price, currency)}
                </span>
                <span className="whitespace-nowrap text-right text-[var(--cf-muted)]">
                  {formatCompact(trade.notional, currency)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[11px] text-[var(--cf-faint)] py-4 text-center">
            暂时无法取得该标的成交时间线
          </div>
        )}
      </section>

      {/* 相关资讯：股票标的聚合东财个股资讯与 Gate 快讯，加密货币走 Gate Moments */}
      <section className="rounded-2xl border border-[var(--cf-line)]/80 bg-white p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs font-bold text-[var(--cf-ink)] flex items-center gap-1.5">
            <Newspaper className="w-3.5 h-3.5 text-[var(--cf-muted)]" />
            相关资讯
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-[var(--cf-faint)]">
              {isEquity ? "东财财经 · 权威资讯" : "Gate Moments · 快讯"}
            </span>
            <button
              type="button"
              onClick={() => void fetchNews({ force: true, silent: false })}
              disabled={symbolNewsLoading}
              title="刷新相关资讯"
              className="p-1 rounded-md text-[var(--cf-faint)] hover:text-[var(--cf-ink-2)] hover:bg-[var(--cf-wash)] disabled:opacity-40 transition-colors"
            >
              <RefreshCw
                className={`w-3 h-3 ${symbolNewsLoading ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        </div>
        {symbolNewsLoading && symbolNews === null ? (
          <div className="text-[11px] text-[var(--cf-faint)] py-6 text-center">资讯加载中…</div>
        ) : symbolNews?.length ? (
          <ul className="space-y-1.5">
            {symbolNews.map((news) => (
              <li
                key={news.id || `${news.title}-${news.publishedAt}`}
                className={
                  news.url
                    ? "rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--cf-glass-fill)]/80 cursor-pointer group"
                    : "rounded-xl px-2.5 py-2"
                }
                onClick={() => news.url && handleOpenNews(news.url)}
              >
                <div>
                  <div className="text-xs font-medium text-[var(--cf-ink)] group-hover:text-[var(--cf-accent)] flex items-start justify-between gap-2">
                    <span className="leading-snug">{news.title}</span>
                    {news.url && (
                      <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-[var(--cf-faint)] group-hover:text-[var(--cf-accent)] transition-colors" />
                    )}
                  </div>
                  {news.content && (
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--cf-muted)] line-clamp-3">
                      {news.content}
                    </p>
                  )}
                  <div className="mt-1.5 text-[10px] text-[var(--cf-faint)] flex items-center gap-2">
                    <span className="font-medium text-[var(--cf-muted)]">{news.source}</span>
                    <span className="font-mono">
                      {news.publishedAt
                        ? new Date(news.publishedAt).toLocaleString()
                        : ""}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--cf-line)] bg-[var(--cf-glass-fill)]/60 px-4 py-8 text-center text-[11px] text-[var(--cf-faint)]">
            {symbolNews === null
              ? "正在查询该标的资讯…"
              : `暂无与「${item.name || baseSymbol(item.symbol)}」相关的资讯`}
          </div>
        )}
      </section>

      <p className="text-[10px] text-[var(--cf-faint)] pb-2">
        行情与资讯仅供参考，不构成投资建议。价格预警请在右侧栏设置。
      </p>
    </div>
  );
}
