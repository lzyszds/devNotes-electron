import { useEffect, useMemo, useState } from "react";
import { marked } from "marked";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Coins,
  FileText,
  Globe,
  Landmark,
  Layers,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type { ReportJson, ReportStock, ReportCrypto } from "./reportTypes";
import { marketIconFallback, marketIconUrl } from "../../../utils/marketSymbolIcon";
import { catalogDisplayName } from "../../../utils/marketSymbolCatalog";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "../../ui";

/* ── 市场复盘分类与正文信息提取 ─────────────────────────────── */
export type MarketReviewKind = "us" | "cn" | "crypto" | "general";

function classifyMarketReview(stock: ReportStock): {
  kind: MarketReviewKind;
  title: string;
  badge: string;
  subtitle: string;
  score: number | null;
  statusLabel: string;
} {
  const text = `${stock.analysisSummary ?? ""}\n${stock.newsSummary ?? ""}`;
  let kind: MarketReviewKind = "general";
  if (/比特币|以太坊|BTC|ETH|加密|币圈|永续|USDT/i.test(text)) {
    kind = "crypto";
  } else if (/纳指|纳斯达克|标普500|道琼斯|道指|美股|VIX/i.test(text)) {
    kind = "us";
  } else if (/上证|深证|创业板|科创50|沪深300|两市成交|涨停/i.test(text)) {
    kind = "cn";
  }

  const title =
    kind === "us"
      ? "美股大盘复盘"
      : kind === "crypto"
      ? "加密市场复盘"
      : kind === "cn"
      ? "A股大盘复盘"
      : "宏观大盘复盘";

  const badge =
    kind === "us"
      ? "美股"
      : kind === "crypto"
      ? "加密"
      : kind === "cn"
      ? "A股"
      : "宏观";

  /* 从 Markdown 引用块 `> ...` 或盘面总览里抽一句真实摘要，替换无意义的“查看复盘” */
  const quoteMatch = (stock.newsSummary ?? "").match(/^>\s*(.+)$/m);
  const scoreMatch = (stock.newsSummary ?? "").match(
    /盘面信号\*\*：\s*(\d+)\s*\/\s*100(?:（([^）]+)）)?/,
  );
  const parsedScore = scoreMatch
    ? Number(scoreMatch[1])
    : stock.sentimentScore ?? null;
  const parsedStatus = scoreMatch?.[2]?.split(/[，,]/)[0]?.trim() || "复盘";

  const subtitle = quoteMatch?.[1]
    ? quoteMatch[1].replace(/\*\*/g, "").trim()
    : stock.analysisSummary || "点击查看市场指数与主线复盘";

  return {
    kind,
    title,
    badge,
    subtitle,
    score: parsedScore,
    statusLabel: parsedStatus,
  };
}

/* ── 清洗加密货币 TrendStatus 原始枚举与提取 Markdown 结论/评分 ── */
const CRYPTO_TREND_MAP: Record<
  string,
  { label: string; tone: "bull" | "bear" | "neutral" }
> = {
  STRONG_BULL: { label: "强势看多", tone: "bull" },
  BULL: { label: "看多", tone: "bull" },
  WEAK_BULL: { label: "偏多", tone: "bull" },
  SIDEWAYS: { label: "横盘震荡", tone: "neutral" },
  NEUTRAL: { label: "震荡", tone: "neutral" },
  WEAK_BEAR: { label: "偏空", tone: "bear" },
  BEAR: { label: "看空", tone: "bear" },
  STRONG_BEAR: { label: "强空趋势", tone: "bear" },
};

function parseCryptoMeta(item: ReportCrypto): {
  cleanSymbol: string;
  displayName: string;
  trendLabel: string;
  tone: "bull" | "bear" | "neutral";
  score: number | null;
  oneLine: string;
} {
  const rawSym = (item.coin || item.symbol || "?").toUpperCase();
  const cleanSymbol = rawSym.replace(/[-_]?USDT?$/i, "");
  const displayName =
    item.name || catalogDisplayName(cleanSymbol) || cleanSymbol;

  const rawTrend = String(item.trend ?? "").trim();
  const enumKey = rawTrend.replace(/^TrendStatus\./i, "").toUpperCase();
  let mapped = CRYPTO_TREND_MAP[enumKey];
  if (!mapped) {
    if (/空|跌|BEAR/i.test(rawTrend)) {
      mapped = {
        label: rawTrend.includes("TrendStatus") ? "看空" : rawTrend,
        tone: "bear",
      };
    } else if (/多|涨|BULL/i.test(rawTrend)) {
      mapped = {
        label: rawTrend.includes("TrendStatus") ? "看多" : rawTrend,
        tone: "bull",
      };
    } else {
      mapped = {
        label:
          rawTrend && !rawTrend.includes("TrendStatus") ? rawTrend : "震荡",
        tone: "neutral",
      };
    }
  }

  const md = item.markdown ?? "";
  const scoreMatch = md.match(/评分[：:]\s*(\d+)/);
  const score = scoreMatch ? Number(scoreMatch[1]) : null;

  const oneLineMatch = md.match(/###\s*💭\s*一句话结论\s*\n+([^\n#]+)/);
  const oneLine = oneLineMatch?.[1]?.trim() || displayName;

  return {
    cleanSymbol,
    displayName,
    trendLabel: mapped.label,
    tone: mapped.tone,
    score,
    oneLine,
  };
}

/* ── 标的与大盘专属图标（复用 Gate 64px 图标库 + 大盘专属矢量徽标） ── */
function ReportSymbolIcon({
  symbol,
  name,
  marketKind,
  size = 32,
}: {
  symbol: string;
  name?: string | null;
  marketKind?: MarketReviewKind;
  size?: number;
}) {
  const isMarket = symbol.toUpperCase() === "MARKET" || Boolean(marketKind);
  const src = isMarket ? null : marketIconUrl(symbol);
  const fallback = marketIconFallback(symbol, name ?? undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [symbol]);

  /* 大盘复盘给专属精美矢量图标（美股 / 加密 / A股），告别干瘪的文字圈 */
  if (isMarket) {
    const iconSize = Math.round(size * 0.5);
    const toneCls =
      marketKind === "us"
        ? "bg-[#1C1C1C] text-white border-[#1C1C1C]"
        : marketKind === "crypto"
        ? "bg-amber-500 text-white border-amber-500"
        : "bg-neutral-800 text-white border-[#1C1C1C]";
    return (
      <span
        className={`shrink-0 rounded-full border overflow-hidden inline-flex items-center justify-center select-none shadow-2xs ${toneCls}`}
        style={{ width: size, height: size, minWidth: size, minHeight: size }}
        aria-hidden
      >
        {marketKind === "crypto" ? (
          <Coins style={{ width: iconSize, height: iconSize }} />
        ) : marketKind === "cn" ? (
          <Landmark style={{ width: iconSize, height: iconSize }} />
        ) : (
          <Globe style={{ width: iconSize, height: iconSize }} />
        )}
      </span>
    );
  }

  return (
    <span
      className="shrink-0 rounded-full border border-[#E6E6E3] bg-[#FBFBFA] overflow-hidden inline-flex items-center justify-center text-[10px] font-semibold text-[#787774] leading-none select-none"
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
        <span>{fallback}</span>
      )}
    </span>
  );
}

/* ── 决策色（克制单色标，不糊满屏彩色底） ─────────────────────────────── */
const ACTION: Record<
  string,
  {
    dot: string;
    bar: string;
    badge: string;
    text: string;
    label: string;
  }
> = {
  buy: {
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    text: "text-emerald-600",
    label: "买入",
  },
  hold: {
    dot: "bg-amber-500",
    bar: "bg-amber-500",
    badge: "bg-amber-50 text-amber-700 border-amber-200/80",
    text: "text-amber-600",
    label: "持有",
  },
  watch: {
    dot: "bg-[#9A9996]",
    bar: "bg-[#9A9996]",
    badge: "bg-[#F3F3F1] text-[#2F2F2E] border-[#E6E6E3]/80",
    text: "text-[#787774]",
    label: "观望",
  },
  reduce: {
    dot: "bg-orange-500",
    bar: "bg-orange-500",
    badge: "bg-orange-50 text-orange-700 border-orange-200/80",
    text: "text-orange-600",
    label: "减仓",
  },
  sell: {
    dot: "bg-rose-500",
    bar: "bg-rose-500",
    badge: "bg-rose-50 text-rose-700 border-rose-200/80",
    text: "text-rose-600",
    label: "卖出",
  },
};
const getA = (a?: string | null) => ACTION[a ?? ""] ?? ACTION.watch;

/* ── 格式化 ──────────────────────────────────────────────── */
const fp = (n?: number | null) => {
  if (n == null || !Number.isFinite(n)) return null;
  if (n >= 1000)
    return n.toLocaleString("en-US", {
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    });
  return n >= 1 ? n.toFixed(2) : n.toPrecision(4);
};

const moneyStr = (n?: number | null) => {
  const s = fp(n);
  return s ? `$${s}` : "—";
};

const fpc = (n?: number | null) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : (n > 0 ? "+" : "") + n.toFixed(2) + "%";

/* ── 统一分析条目类型（把大盘、个股、加密统一进同一套列表+检查器） ────────── */
type UnifiedItem =
  | { kind: "stock"; key: string; stock: ReportStock }
  | { kind: "crypto"; key: string; crypto: ReportCrypto };

/* ── 关键价位区间标尺（把止损 / 支撑 / 现价 / 压力 / 目标画成直观量尺） ──── */
function PriceRangeRail({
  current,
  stopLoss,
  support,
  idealBuy,
  resistance,
  takeProfit,
}: {
  current?: number | null;
  stopLoss?: number | null;
  support?: number | null;
  idealBuy?: number | null;
  resistance?: number | null;
  takeProfit?: number | null;
}) {
  const points = [
    { key: "stop", label: "止损", val: stopLoss, tone: "text-rose-600", dot: "bg-rose-500" },
    { key: "support", label: "支撑", val: support, tone: "text-emerald-600", dot: "bg-emerald-500" },
    { key: "buy", label: "理想买点", val: idealBuy, tone: "text-[#191918]", dot: "bg-[#1C1C1C]" },
    { key: "resist", label: "压力", val: resistance, tone: "text-amber-600", dot: "bg-amber-500" },
    { key: "target", label: "目标", val: takeProfit, tone: "text-emerald-600", dot: "bg-emerald-600" },
  ].filter((p) => p.val != null && Number.isFinite(p.val as number)) as {
    key: string;
    label: string;
    val: number;
    tone: string;
    dot: string;
  }[];

  if (!points.length) return null;

  const allVals = [
    ...points.map((p) => p.val),
    ...(current != null && Number.isFinite(current) ? [current] : []),
  ];
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const span = max - min;

  const posOf = (v: number) => {
    if (span <= 0) return 50;
    return Math.max(4, Math.min(96, ((v - min) / span) * 92 + 4));
  };

  return (
    <div className="rounded-xl border border-[#E6E6E3]/80 bg-[#FBFBFA]/50 p-4 space-y-3.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[#191918]">
          作战点位与价格坐标
        </span>
        {current != null && Number.isFinite(current) && (
          <span className="text-[11px] font-mono tabular-nums text-[#787774]">
            当前价 <strong className="text-[#191918]">${fp(current)}</strong>
          </span>
        )}
      </div>

      {/* 视觉进度轨：仅当至少有 2 个不同价格点时展示空间分布 */}
      {span > 0 && (
        <div className="pt-4 pb-2 px-2">
          <div className="relative h-1.5 rounded-full bg-[#E6E6E3]/80">
            {/* 支撑到压力的安全交易带 */}
            {support != null &&
              resistance != null &&
              resistance > support && (
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-[#1C1C1C]/15"
                  style={{
                    left: `${posOf(support)}%`,
                    width: `${Math.max(2, posOf(resistance) - posOf(support))}%`,
                  }}
                />
              )}
            {/* 各关键点位锚点 */}
            {points.map((p) => (
              <div
                key={p.key}
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-white ${p.dot}`}
                style={{ left: `${posOf(p.val)}%` }}
                title={`${p.label}: $${fp(p.val)}`}
              />
            ))}
            {/* 现价游标 */}
            {current != null && Number.isFinite(current) && (
              <div
                className="absolute -top-5 -translate-x-1/2 flex flex-col items-center"
                style={{ left: `${posOf(current)}%` }}
              >
                <span className="px-1.5 py-0.5 rounded bg-[#1C1C1C] text-white text-[9.5px] font-mono tabular-nums font-semibold leading-none whitespace-nowrap shadow-xs">
                  现价 ${fp(current)}
                </span>
                <span className="w-0.5 h-3 bg-[#1C1C1C] mt-0.5 rounded-full" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 精确数值网格（與 MarketSymbolDetail 的 Metric 单元格风格严格一致） */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {points.map((p) => {
          const diffPct =
            current && current > 0 ? ((p.val - current) / current) * 100 : null;
          return (
            <div
              key={p.key}
              className="rounded-xl border border-[#E6E6E3]/70 bg-white px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px] text-[#9A9996]">
                <span className="inline-flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${p.dot}`} />
                  {p.label}
                </span>
                {diffPct != null && Math.abs(diffPct) >= 0.05 && (
                  <span className="font-mono tabular-nums text-[10px] text-[#9A9996]">
                    {diffPct > 0 ? "+" : ""}
                    {diffPct.toFixed(1)}%
                  </span>
                )}
              </div>
              <div
                className={`mt-1 text-sm font-bold font-mono tabular-nums ${p.tone}`}
              >
                ${fp(p.val)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── 右侧单标的深度研判检查器（Inspector） ─────────────────────────────── */
function StockInspector({ stock }: { stock: ReportStock }) {
  const a = getA(stock.action);
  const pct = stock.changePct ?? 0;
  const dash = stock.dashboard ?? {};
  const pp = dash.data_perspective?.price_position ?? {};
  const ts = dash.data_perspective?.trend_status ?? {};
  const va = dash.data_perspective?.volume_analysis ?? {};
  const cc = dash.core_conclusion ?? {};
  const pa = cc.position_advice ?? {};
  const sa = dash.signal_attribution;
  const intel = dash.intelligence ?? {};
  const plan = stock.plan ?? {};

  const isMarket =
    stock.code.toUpperCase() === "MARKET" ||
    stock.reportType === "market_review";
  const marketMeta = isMarket ? classifyMarketReview(stock) : null;
  const displayName = marketMeta
    ? marketMeta.title
    : stock.name || catalogDisplayName(stock.code) || stock.code;
  const hasPrice =
    stock.currentPrice != null &&
    Number.isFinite(stock.currentPrice) &&
    stock.currentPrice > 0;

  /* 大盘复盘专属渲染：把 newsSummary 里的完整复盘 Markdown（含指数表格、板块主线、交易计划）按标准 Markdown 渲染 */
  if (isMarket && marketMeta) {
    return (
      <div className="p-5 space-y-5">
        <div className="pb-4 border-b border-[#EAEAE7] flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <ReportSymbolIcon
              symbol={stock.code}
              name={marketMeta.title}
              marketKind={marketMeta.kind}
              size={40}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[#191918] tracking-tight">
                  {marketMeta.title}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-[#1C1C1C] text-white text-[10.5px] font-semibold">
                  {marketMeta.badge}宏观
                </span>
                <span className="px-2 py-0.5 rounded-md border border-[#E6E6E3] bg-[#FBFBFA] text-[11px] font-medium text-[#787774]">
                  {marketMeta.statusLabel}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-[#9A9996]">
                {marketMeta.score != null && (
                  <span className="font-mono tabular-nums">
                    盘面信号评分{" "}
                    <strong className="text-[#191918]">
                      {marketMeta.score}
                    </strong>
                    /100
                  </span>
                )}
                {stock.createdAt && (
                  <span className="font-mono">
                    · {stock.createdAt.slice(0, 16)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {stock.newsSummary ? (
          <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-5">
            <article
              className="market-report-body text-xs text-[#2F2F2E] leading-relaxed max-w-none"
              dangerouslySetInnerHTML={{
                __html: String(marked.parse(stock.newsSummary)),
              }}
            />
          </div>
        ) : (
          <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-5 text-xs text-[#787774]">
            {stock.analysisSummary || "暂无复盘正文"}
          </div>
        )}
      </div>
    );
  }

  const maItems = [
    ["MA5", pp.ma5],
    ["MA10", pp.ma10],
    ["MA20", pp.ma20],
  ].filter(([, v]) => v != null && Number.isFinite(v as number)) as [
    string,
    number,
  ][];

  const attrBars = sa
    ? [
        { l: "技术面", v: sa.technical_indicators ?? 0, cls: "bg-[#1C1C1C]" },
        { l: "基本面", v: sa.fundamentals ?? 0, cls: "bg-emerald-500" },
        { l: "消息情绪", v: sa.news_sentiment ?? 0, cls: "bg-amber-500" },
        { l: "市场环境", v: sa.market_conditions ?? 0, cls: "bg-[#787774]" },
      ].filter((b) => b.v > 0)
    : [];

  return (
    <div className="p-5 space-y-5">
      {/* 1. 顶部标的头 + 核心结论 */}
      <div className="pb-4 border-b border-[#EAEAE7] space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <ReportSymbolIcon symbol={stock.code} name={displayName} size={40} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[#191918] font-mono tracking-tight">
                  {isMarket ? "大盘复盘" : stock.code}
                </h2>
                {!isMarket && displayName && displayName !== stock.code && (
                  <span className="text-xs font-medium text-[#787774] truncate">
                    {displayName}
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${a.badge}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${a.dot}`} />
                  {stock.actionLabel || a.label}
                </span>
                {stock.trendPrediction &&
                  stock.trendPrediction !== stock.actionLabel && (
                    <span className="px-2 py-0.5 rounded-md bg-[#F3F3F1] text-[11px] font-medium text-[#787774]">
                      {stock.trendPrediction}
                    </span>
                  )}
                {stock.confidenceLevel && (
                  <span className="px-2 py-0.5 rounded-md bg-[#F3F3F1] text-[11px] text-[#787774]">
                    置信度 {stock.confidenceLevel}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-[#9A9996]">
                {stock.sentimentScore != null && (
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                    情绪评分
                    <strong className={`text-xs ${a.text}`}>
                      {stock.sentimentScore}
                    </strong>
                    / 100
                  </span>
                )}
                {cc.time_sensitivity && (
                  <span>· 时效：{cc.time_sensitivity}</span>
                )}
              </div>
            </div>
          </div>

          {hasPrice && (
            <div className="text-right shrink-0">
              <div className="text-xl font-bold font-mono tabular-nums text-[#191918]">
                {moneyStr(stock.currentPrice)}
              </div>
              {stock.changePct != null && (
                <div
                  className={`mt-0.5 inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-semibold ${
                    pct > 0
                      ? "text-emerald-600"
                      : pct < 0
                      ? "text-rose-600"
                      : "text-[#9A9996]"
                  }`}
                >
                  {pct > 0 ? (
                    <ArrowUp className="w-3 h-3" />
                  ) : pct < 0 ? (
                    <ArrowDown className="w-3 h-3" />
                  ) : null}
                  {fpc(pct)}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 一句话核心定调 */}
        {cc.one_sentence && (
          <div className="rounded-xl bg-[#1C1C1C] text-white px-4 py-3 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] font-medium text-[#9A9996] mb-0.5">
                AI 核心结论
              </div>
              <p className="text-xs font-medium leading-relaxed text-[#FBFBFA]">
                {cc.one_sentence}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 2. 作战点位与价格坐标 */}
      <PriceRangeRail
        current={stock.currentPrice}
        stopLoss={plan.stopLoss}
        support={pp.support_level}
        idealBuy={plan.idealBuy}
        resistance={pp.resistance_level}
        takeProfit={plan.takeProfit}
      />

      {/* 3. 空仓 / 持仓分轨策略 */}
      {(pa.no_position || pa.has_position) && (
        <div className="grid sm:grid-cols-2 gap-3">
          {pa.no_position && (
            <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#191918] mb-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#1C1C1C]" />
                空仓应对策略
              </div>
              <p className="text-xs text-[#787774] leading-relaxed">
                {pa.no_position}
              </p>
            </div>
          )}
          {pa.has_position && (
            <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#191918] mb-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                持仓应对策略
              </div>
              <p className="text-xs text-[#787774] leading-relaxed">
                {pa.has_position}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 4. 均线结构与量能 */}
      {(ts.ma_alignment ||
        maItems.length > 0 ||
        pp.bias_ma5 != null ||
        va.volume_meaning) && (
        <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#191918]">
              技术面：均线与量能
            </span>
            {ts.trend_score != null && (
              <span className="text-[11px] font-mono tabular-nums text-[#787774]">
                趋势强度{" "}
                <strong className="text-[#191918]">{ts.trend_score}</strong>/100
              </span>
            )}
          </div>

          {ts.ma_alignment && (
            <div className="flex items-center gap-2 text-xs text-[#2F2F2E] bg-[#FBFBFA] rounded-lg px-3 py-2 border border-[#EAEAE7]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  ts.is_bullish ? "bg-emerald-500" : "bg-rose-500"
                }`}
              />
              <span className="font-medium">{ts.ma_alignment}</span>
            </div>
          )}

          {(maItems.length > 0 || pp.bias_ma5 != null) && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {maItems.map(([label, val]) => (
                <div
                  key={label}
                  className="rounded-lg bg-[#FBFBFA]/80 border border-[#EAEAE7] px-3 py-2"
                >
                  <div className="text-[10px] text-[#9A9996]">{label}</div>
                  <div className="mt-0.5 text-xs font-bold font-mono tabular-nums text-[#191918]">
                    ${fp(val)}
                  </div>
                </div>
              ))}
              {pp.bias_ma5 != null && (
                <div className="rounded-lg bg-[#FBFBFA]/80 border border-[#EAEAE7] px-3 py-2">
                  <div className="text-[10px] text-[#9A9996]">
                    MA5 乖离 {pp.bias_status ? `· ${pp.bias_status}` : ""}
                  </div>
                  <div
                    className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                      pp.bias_status === "危险"
                        ? "text-rose-600"
                        : pp.bias_status === "安全"
                        ? "text-emerald-600"
                        : "text-amber-600"
                    }`}
                  >
                    {fpc(pp.bias_ma5)}
                  </div>
                </div>
              )}
            </div>
          )}

          {va.volume_meaning && (
            <p className="text-xs text-[#787774] leading-relaxed pt-0.5">
              量能研判：{va.volume_meaning}
            </p>
          )}
        </div>
      )}

      {/* 5. 信号权重归因 + 多空主因子 */}
      {sa &&
        (attrBars.length > 0 ||
          sa.strongest_bullish_signal ||
          sa.strongest_bearish_signal) && (
          <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-4 space-y-3">
            <div className="text-xs font-bold text-[#191918]">AI 信号归因</div>

            {attrBars.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
                {attrBars.map((b) => (
                  <div key={b.l} className="flex items-center gap-2.5">
                    <span className="w-14 text-[11px] text-[#787774] shrink-0">
                      {b.l}
                    </span>
                    <div className="flex-1 h-1.5 rounded-full bg-[#F3F3F1] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${b.cls}`}
                        style={{ width: `${Math.min(100, b.v)}%` }}
                      />
                    </div>
                    <span className="w-8 text-right text-[11px] font-mono tabular-nums text-[#787774]">
                      {b.v}%
                    </span>
                  </div>
                ))}
              </div>
            )}

            {(sa.strongest_bullish_signal || sa.strongest_bearish_signal) && (
              <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                {sa.strongest_bullish_signal && (
                  <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/40 px-3 py-2.5">
                    <div className="text-[10.5px] font-semibold text-emerald-700 mb-1 flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" />
                      最强看多支撑
                    </div>
                    <p className="text-xs text-[#2F2F2E] leading-relaxed">
                      {sa.strongest_bullish_signal}
                    </p>
                  </div>
                )}
                {sa.strongest_bearish_signal && (
                  <div className="rounded-lg border border-rose-200/70 bg-rose-50/40 px-3 py-2.5">
                    <div className="text-[10.5px] font-semibold text-rose-700 mb-1 flex items-center gap-1">
                      <TrendingDown className="w-3 h-3" />
                      最大看空阻力
                    </div>
                    <p className="text-xs text-[#2F2F2E] leading-relaxed">
                      {sa.strongest_bearish_signal}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

      {/* 6. 风险预警 */}
      {intel.risk_alerts && intel.risk_alerts.length > 0 && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-4 space-y-2">
          <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            风险警示 ({intel.risk_alerts.length})
          </div>
          <ul className="space-y-1.5">
            {intel.risk_alerts.map((r, i) => (
              <li
                key={i}
                className="text-xs text-amber-950/90 leading-relaxed flex items-start gap-2"
              >
                <span className="w-1 h-1 rounded-full bg-amber-500 mt-2 shrink-0" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 7. 深度分析摘要 & 消息面 */}
      {(stock.analysisSummary || stock.newsSummary) && (
        <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-4 space-y-3.5">
          {stock.analysisSummary && (
            <div>
              <div className="text-xs font-bold text-[#191918] mb-1.5">
                AI 逻辑详述
              </div>
              <p className="text-xs text-[#787774] leading-relaxed whitespace-pre-line">
                {stock.analysisSummary}
              </p>
            </div>
          )}
          {stock.newsSummary && (
            <div
              className={
                stock.analysisSummary ? "pt-3 border-t border-[#EAEAE7]" : ""
              }
            >
              <div className="text-xs font-bold text-[#191918] mb-1.5">
                近期消息与催化
              </div>
              <p className="text-xs text-[#787774] leading-relaxed whitespace-pre-line">
                {stock.newsSummary}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 底部模型与时间信息 */}
      {(stock.modelUsed || stock.createdAt) && (
        <div className="flex items-center justify-between text-[11px] font-mono text-[#9A9996] pt-1">
          <span>
            {stock.modelUsed ? `推理模型：${stock.modelUsed}` : ""}
          </span>
          <span>
            {stock.createdAt ? stock.createdAt.slice(0, 16).replace("T", " ") : ""}
          </span>
        </div>
      )}
    </div>
  );
}

/* ── 右侧加密货币检查器（兼容大小写指标键 + 汉化趋势枚举） ───────────────────── */
function CryptoInspector({ item }: { item: ReportCrypto }) {
  const pct = item.changePct ?? 0;
  const meta = parseCryptoMeta(item);
  const isBear = meta.tone === "bear";
  const isBull = meta.tone === "bull";
  const m = item.metrics ?? {};

  const pickMetric = (...keys: string[]): number | null => {
    for (const k of keys) {
      const v = m[k];
      if (v != null && Number.isFinite(v)) return v;
    }
    return null;
  };

  const maItems = [
    ["MA5", pickMetric("MA5", "ma5")],
    ["MA10", pickMetric("MA10", "ma10")],
    ["MA20", pickMetric("MA20", "ma20")],
    ["MA60", pickMetric("MA60", "ma60")],
    ["RSI6", pickMetric("RSI6", "rsi6")],
    ["RSI12", pickMetric("RSI12", "rsi12")],
  ].filter(([, v]) => v != null) as [string, number][];

  return (
    <div className="p-5 space-y-5">
      <div className="pb-4 border-b border-[#EAEAE7] space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <ReportSymbolIcon
              symbol={meta.cleanSymbol}
              name={meta.displayName}
              size={40}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold font-mono text-[#191918]">
                  {meta.cleanSymbol}
                </h2>
                {meta.displayName && meta.displayName !== meta.cleanSymbol && (
                  <span className="text-xs font-medium text-[#787774]">
                    {meta.displayName}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200/80 text-[10.5px] font-semibold">
                  加密大盘
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    isBear
                      ? "bg-rose-50 text-rose-700 border-rose-200/80"
                      : isBull
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                      : "bg-[#F3F3F1] text-[#2F2F2E] border-[#E6E6E3]/80"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isBear
                        ? "bg-rose-500"
                        : isBull
                        ? "bg-emerald-500"
                        : "bg-[#9A9996]"
                    }`}
                  />
                  {meta.trendLabel}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-[#9A9996]">
                {meta.score != null && (
                  <span className="font-mono tabular-nums">
                    技术评分{" "}
                    <strong
                      className={
                        isBear
                          ? "text-rose-600"
                          : isBull
                          ? "text-emerald-600"
                          : "text-[#191918]"
                      }
                    >
                      {meta.score}
                    </strong>
                    /100
                  </span>
                )}
                {item.lastDate && (
                  <span className="font-mono">
                    · 数据快照：{item.lastDate}
                  </span>
                )}
              </div>
            </div>
          </div>

          {item.price != null && (
            <div className="text-right shrink-0">
              <div className="text-xl font-bold font-mono tabular-nums text-[#191918]">
                {moneyStr(item.price)}
              </div>
              {item.changePct != null && (
                <div
                  className={`mt-0.5 inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-semibold ${
                    pct > 0
                      ? "text-emerald-600"
                      : pct < 0
                      ? "text-rose-600"
                      : "text-[#9A9996]"
                  }`}
                >
                  {pct > 0 ? (
                    <ArrowUp className="w-3 h-3" />
                  ) : pct < 0 ? (
                    <ArrowDown className="w-3 h-3" />
                  ) : null}
                  {fpc(pct)}
                </div>
              )}
            </div>
          )}
        </div>

        {meta.oneLine && meta.oneLine !== meta.displayName && (
          <div className="rounded-xl bg-[#1C1C1C] text-white px-4 py-3 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] font-medium text-[#9A9996] mb-0.5">
                加密技术面核心定调
              </div>
              <p className="text-xs font-medium leading-relaxed text-[#FBFBFA]">
                {meta.oneLine}
              </p>
            </div>
          </div>
        )}
      </div>

      <PriceRangeRail
        current={item.price}
        support={item.low20}
        resistance={item.high20}
      />

      {maItems.length > 0 && (
        <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-4 space-y-2.5">
          <div className="text-xs font-bold text-[#191918]">
            技术指标（均线 & RSI）
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {maItems.map(([l, v]) => (
              <div
                key={l}
                className="rounded-lg bg-[#FBFBFA] border border-[#EAEAE7] px-3 py-2"
              >
                <div className="text-[10px] text-[#9A9996]">{l}</div>
                <div className="mt-0.5 text-xs font-bold font-mono tabular-nums text-[#191918]">
                  {l.startsWith("RSI") ? v.toFixed(1) : `$${fp(v)}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {item.markdown && (
        <div className="rounded-xl border border-[#E6E6E3]/80 bg-white p-4">
          <div className="text-xs font-bold text-[#191918] mb-2">
            深度技术面研判
          </div>
          <div
            className="market-report-body text-xs text-[#787774] leading-relaxed"
            dangerouslySetInnerHTML={{
              __html: String(marked.parse(item.markdown)),
            }}
          />
        </div>
      )}
    </div>
  );
}

/* ── 主组件：高密度信号表格（左） + 深度研判检查器（右） ──────────────── */
export default function ReportRenderer({
  report,
  markdown,
  highlightSymbol,
  onSelectSymbol,
}: {
  report?: ReportJson | null;
  markdown?: string | null;
  highlightSymbol?: string | null;
  onSelectSymbol?: (symbol: string) => void;
}) {
  const stocks = report?.stocks ?? [];
  const crypto = report?.crypto ?? [];
  const hasStructured = stocks.length > 0 || crypto.length > 0;

  const [viewMode, setViewMode] = useState<"split" | "markdown">("split");
  const [marketFilter, setMarketFilter] = useState<"all" | "us" | "crypto">(
    "all",
  );
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [activeKey, setActiveKey] = useState<string>("");

  /* 信号统计计数（仅统计真实个股，不含 MARKET 大盘复盘） */
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    stocks.forEach((s) => {
      if (s.code.toUpperCase() === "MARKET" || s.reportType === "market_review")
        return;
      const k = s.action ?? "watch";
      c[k] = (c[k] ?? 0) + 1;
    });
    return c;
  }, [stocks]);

  /*
   * 组合成统一列表：
   * 1) 过滤掉 A 股大盘复盘（用户只看美股与加密货币）；
   * 2) 给每条 MARKET 生成唯一 key（如 MARKET_US、MARKET_CRYPTO），避免同名 key 碰撞；
   * 3) 加密货币统一塞进“大盘复盘”之后或按分类展示，key 统一归一化为 cleanSymbol（如 BTC、ETH）。
   */
  const items = useMemo<UnifiedItem[]>(() => {
    const list: UnifiedItem[] = [];

    stocks.forEach((s, idx) => {
      const isMarket =
        s.code.toUpperCase() === "MARKET" || s.reportType === "market_review";

      if (isMarket) {
        const meta = classifyMarketReview(s);
        // 排除 A 股大盘复盘，只保留美股大盘或加密大盘
        if (meta.kind === "cn") return;
        if (marketFilter === "us" && meta.kind === "crypto") return;
        if (marketFilter === "crypto" && meta.kind === "us") return;
        if (actionFilter !== "all") return;
        list.push({
          kind: "stock",
          key: `MARKET_${meta.kind.toUpperCase()}_${idx}`,
          stock: s,
        });
        return;
      }

      if (marketFilter === "crypto") return;
      if (actionFilter !== "all" && (s.action ?? "watch") !== actionFilter) {
        return;
      }

      list.push({
        kind: "stock",
        key: s.code.toUpperCase(),
        stock: s,
      });
    });

    if (marketFilter !== "us" && actionFilter === "all") {
      crypto.forEach((c, idx) => {
        const meta = parseCryptoMeta(c);
        list.push({
          kind: "crypto",
          key: meta.cleanSymbol || `CRYPTO_${idx}`,
          crypto: c,
        });
      });
    }
    return list;
  }, [stocks, crypto, marketFilter, actionFilter]);

  /* 外部联动或切换报告时选中目标行（优先锁定非 MARKET 的第一只真股，或外部指定标的） */
  useEffect(() => {
    const norm = highlightSymbol
      ? highlightSymbol
          .toUpperCase()
          .replace(/[-_]?USDT$/i, "")
          .replace(/[-_]?USD$/i, "")
      : null;
    if (norm && items.some((i) => i.key === norm)) {
      setActiveKey(norm);
      return;
    }
    if (activeKey && items.some((i) => i.key === activeKey)) return;
    const firstReal =
      items.find((i) => !i.key.startsWith("MARKET_")) ?? items[0] ?? null;
    setActiveKey(firstReal?.key ?? "");
  }, [items, highlightSymbol]);

  const currentItem = useMemo(
    () => items.find((i) => i.key === activeKey) ?? items[0] ?? null,
    [items, activeKey],
  );

  if (!hasStructured && !markdown?.trim()) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center py-20 gap-2 text-[#9A9996]">
        <Sparkles className="w-5 h-5 opacity-60" />
        <span className="text-xs">暂无分析数据</span>
      </div>
    );
  }

  /* Markdown 原文模式 */
  if (!hasStructured || (viewMode === "markdown" && markdown?.trim())) {
    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {hasStructured && (
          <div className="shrink-0 px-4 py-2 border-b border-[#EAEAE7] bg-[#FBFBFA]/50 flex items-center justify-between">
            <span className="text-[11px] text-[#787774]">
              原始 Markdown 归档报告
            </span>
            <button
              type="button"
              onClick={() => setViewMode("split")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E6E6E3] bg-white hover:bg-[#FBFBFA] text-[11px] font-medium text-[#2F2F2E]"
            >
              <Layers className="w-3 h-3" />
              返回分栏看板
            </button>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar px-6 py-5">
          <article
            className="market-report-body text-xs text-[#2F2F2E] leading-relaxed max-w-3xl mx-auto"
            dangerouslySetInnerHTML={{
              __html: String(marked.parse(markdown || "")),
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* ── 次级筛选条：市场维度（全部 / 美股 / 加密货币） + 信号维度 ── */}
      <div className="shrink-0 px-4 py-2 border-b border-[#EAEAE7] bg-[#FBFBFA]/40 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {/* 市场切换器：区分美股与加密货币复盘 */}
          <div className="flex items-center gap-0.5 bg-[#E6E6E3]/60 p-0.5 rounded-lg text-[11px]">
            {(
              [
                ["all", "全部市场"],
                ["us", "美股"],
                ["crypto", "加密货币"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setMarketFilter(k);
                  if (k === "crypto") setActionFilter("all");
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                  marketFilter === k
                    ? "bg-white text-[#191918] shadow-2xs"
                    : "text-[#787774] hover:text-[#191918]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="h-3.5 w-px bg-[#E6E6E3] hidden sm:inline-block" />

          {/* 信号过滤胶囊 */}
          <div className="flex items-center gap-1 flex-wrap">
            {(["buy", "hold", "watch", "reduce", "sell"] as const)
              .filter((k) => counts[k] > 0)
              .map((k) => {
                const a = ACTION[k];
                const on = actionFilter === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setMarketFilter("all");
                      setActionFilter(on ? "all" : k);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                      on
                        ? "bg-[#1C1C1C] text-white"
                        : "text-[#787774] hover:bg-[#E6E6E3]/70"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        on ? "bg-white" : a.dot
                      }`}
                    />
                    {a.label}
                    <span
                      className={`font-mono tabular-nums text-[10px] ${
                        on ? "text-[#9A9996]" : "text-[#9A9996]"
                      }`}
                    >
                      {counts[k]}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {report?.generatedAt && (
            <span className="hidden sm:inline text-[10.5px] font-mono text-[#9A9996]">
              生成于 {report.generatedAt.slice(0, 16).replace("T", " ")}
            </span>
          )}
          {markdown?.trim() && (
            <button
              type="button"
              onClick={() => setViewMode("markdown")}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E6E6E3]/80 bg-white hover:bg-[#FBFBFA] text-[11px] text-[#787774] transition-colors"
              title="查看原始 Markdown 报告"
            >
              <FileText className="w-3 h-3 text-[#9A9996]" />
              原文
            </button>
          )}
        </div>
      </div>

      {/* ── 主工作区：左侧紧凑信号列表 + 右侧深度研判检查器（支持拖拽分栏比例） ── */}
      <ResizablePanelGroup
        direction="horizontal"
        autoSaveId="market-report-workbench-split"
        className="flex-1 min-h-0 overflow-hidden"
      >
        {/* 左栏：标的研判信号表（列宽充裕不挤破、Logo 正常加载） */}
        <ResizablePanel
          defaultSize={38}
          minSize={26}
          maxSize={56}
          className="flex flex-col min-h-0 bg-white"
        >
          {/* 表头 */}
          <div className="shrink-0 h-8 px-3.5 border-b border-[#EAEAE7] bg-[#FBFBFA]/60 grid grid-cols-[minmax(0,1fr)_84px_92px] items-center gap-2 text-[10.5px] font-medium text-[#9A9996] select-none">
            <span>标的 / 核心判词</span>
            <span className="text-center">信号 · 评分</span>
            <span className="text-right">现价 / 涨跌</span>
          </div>

          {/* 列表体 */}
          <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar divide-y divide-[#EAEAE7]">
            {items.map((entry) => {
              const selected = currentItem?.key === entry.key;

              if (entry.kind === "stock") {
                const s = entry.stock;
                const a = getA(s.action);
                const isMarket =
                  s.code.toUpperCase() === "MARKET" ||
                  s.reportType === "market_review";
                const marketMeta = isMarket ? classifyMarketReview(s) : null;
                const displayName = marketMeta
                  ? marketMeta.title
                  : s.name || catalogDisplayName(s.code) || s.code;
                const summary = marketMeta
                  ? marketMeta.subtitle
                  : s.dashboard?.core_conclusion?.one_sentence ||
                    s.operationAdvice ||
                    s.trendPrediction ||
                    "点击查看深度研判";
                const score = marketMeta
                  ? marketMeta.score
                  : s.sentimentScore ?? null;
                const hasPrice =
                  s.currentPrice != null &&
                  Number.isFinite(s.currentPrice) &&
                  s.currentPrice > 0;
                const pct = s.changePct ?? 0;

                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setActiveKey(entry.key);
                      if (!isMarket) onSelectSymbol?.(s.code);
                    }}
                    className={`relative w-full text-left px-3.5 py-2.5 grid grid-cols-[minmax(0,1fr)_84px_92px] items-center gap-2 transition-colors ${
                      selected ? "bg-[#F3F3F1]/90" : "hover:bg-[#FBFBFA]/80"
                    }`}
                  >
                    <span
                      className={`absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-[#1C1C1C] transition-opacity ${
                        selected ? "opacity-100" : "opacity-0"
                      }`}
                    />

                    {/* 第 1 列：图标 + 标的名 + 一句话判词 */}
                    <div className="flex items-center gap-2.5 min-w-0 pr-1">
                      <ReportSymbolIcon
                        symbol={s.code}
                        name={displayName}
                        marketKind={marketMeta?.kind}
                        size={30}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-xs text-[#191918] font-mono truncate">
                            {marketMeta ? marketMeta.title : s.code}
                          </span>
                          {marketMeta ? (
                            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-[#1C1C1C] text-white font-medium leading-none">
                              {marketMeta.badge}
                            </span>
                          ) : (
                            displayName &&
                            displayName !== s.code && (
                              <span className="text-[11px] text-[#9A9996] truncate">
                                {displayName}
                              </span>
                            )
                          )}
                        </div>
                        <div className="text-[11px] text-[#787774] truncate mt-0.5">
                          {summary}
                        </div>
                      </div>
                    </div>

                    {/* 第 2 列：信号胶囊 + 细进度条评分（严格限制宽度不溢出） */}
                    <div className="flex flex-col items-center justify-center gap-1 min-w-0">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap max-w-full truncate ${a.badge}`}
                      >
                        <span
                          className={`w-1 h-1 rounded-full shrink-0 ${a.dot}`}
                        />
                        <span className="truncate">
                          {marketMeta
                            ? marketMeta.statusLabel
                            : s.actionLabel || a.label}
                        </span>
                      </span>
                      {score != null && (
                        <div className="flex items-center gap-1 w-14">
                          <div className="flex-1 h-1 rounded-full bg-[#E6E6E3]/80 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${a.bar}`}
                              style={{
                                width: `${Math.min(100, Math.max(0, score))}%`,
                              }}
                            />
                          </div>
                          <span className="text-[10px] font-mono tabular-nums text-[#9A9996] leading-none">
                            {score}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* 第 3 列：最新价 + 涨跌幅 */}
                    <div className="text-right min-w-0">
                      {hasPrice ? (
                        <>
                          <div className="text-xs font-mono tabular-nums font-semibold text-[#191918] leading-tight truncate">
                            {moneyStr(s.currentPrice)}
                          </div>
                          <div
                            className={`mt-0.5 text-[10.5px] font-mono tabular-nums font-medium ${
                              pct > 0
                                ? "text-emerald-600"
                                : pct < 0
                                ? "text-rose-600"
                                : "text-[#9A9996]"
                            }`}
                          >
                            {fpc(pct)}
                          </div>
                        </>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#F3F3F1] text-[10px] font-medium text-[#787774]">
                          指数复盘
                        </span>
                      )}
                    </div>
                  </button>
                );
              }

              /* 加密货币复盘行（BTC / ETH）：Logo 正常显示 + 枚举已汉化 + 带评分条与一句话结论 */
              const c = entry.crypto;
              const meta = parseCryptoMeta(c);
              const isBear = meta.tone === "bear";
              const isBull = meta.tone === "bull";
              const pct = c.changePct ?? 0;

              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => {
                    setActiveKey(entry.key);
                    onSelectSymbol?.(meta.cleanSymbol);
                  }}
                  className={`relative w-full text-left px-3.5 py-2.5 grid grid-cols-[minmax(0,1fr)_84px_92px] items-center gap-2 transition-colors ${
                    selected ? "bg-[#F3F3F1]/90" : "hover:bg-[#FBFBFA]/80"
                  }`}
                >
                  <span
                    className={`absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-[#1C1C1C] transition-opacity ${
                      selected ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  <div className="flex items-center gap-2.5 min-w-0 pr-1">
                    <ReportSymbolIcon
                      symbol={meta.cleanSymbol}
                      name={meta.displayName}
                      size={30}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-xs text-[#191918] font-mono truncate">
                          {meta.cleanSymbol}
                        </span>
                        <span className="text-[11px] text-[#9A9996] truncate">
                          {meta.displayName}
                        </span>
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200/70 font-medium leading-none">
                          加密
                        </span>
                      </div>
                      <div className="text-[11px] text-[#787774] truncate mt-0.5">
                        {meta.oneLine}
                      </div>
                    </div>
                  </div>

                  {/* 第 2 列：汉化后的趋势胶囊 + 评分条（绝不再溢出碰撞右列价格） */}
                  <div className="flex flex-col items-center justify-center gap-1 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap max-w-full truncate ${
                        isBear
                          ? "bg-rose-50 text-rose-700 border-rose-200/80"
                          : isBull
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                          : "bg-[#F3F3F1] text-[#2F2F2E] border-[#E6E6E3]/80"
                      }`}
                    >
                      <span
                        className={`w-1 h-1 rounded-full shrink-0 ${
                          isBear
                            ? "bg-rose-500"
                            : isBull
                            ? "bg-emerald-500"
                            : "bg-[#9A9996]"
                        }`}
                      />
                      <span className="truncate">{meta.trendLabel}</span>
                    </span>
                    {meta.score != null && (
                      <div className="flex items-center gap-1 w-14">
                        <div className="flex-1 h-1 rounded-full bg-[#E6E6E3]/80 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isBear
                                ? "bg-rose-500"
                                : isBull
                                ? "bg-emerald-500"
                                : "bg-[#787774]"
                            }`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, meta.score),
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-[#9A9996] leading-none">
                          {meta.score}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="text-right min-w-0">
                    {c.price != null ? (
                      <>
                        <div className="text-xs font-mono tabular-nums font-semibold text-[#191918] leading-tight truncate">
                          {moneyStr(c.price)}
                        </div>
                        <div
                          className={`mt-0.5 text-[10.5px] font-mono tabular-nums font-medium ${
                            pct > 0
                              ? "text-emerald-600"
                              : pct < 0
                              ? "text-rose-600"
                              : "text-[#9A9996]"
                          }`}
                        >
                          {fpc(pct)}
                        </div>
                      </>
                    ) : (
                      <span className="text-[11px] text-[#9A9996]">—</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </ResizablePanel>

        <ResizableHandle variant="line" withHandle />

        {/* 右栏：选中标的深度研判报告（独立滚动） */}
        <ResizablePanel defaultSize={62} minSize={40} className="min-w-0 min-h-0">
          <div className="h-full min-w-0 min-h-0 overflow-y-auto thin-scrollbar bg-[#FBFBFA]/25">
            {currentItem ? (
              currentItem.kind === "stock" ? (
                <StockInspector key={currentItem.key} stock={currentItem.stock} />
              ) : (
                <CryptoInspector
                  key={currentItem.key}
                  item={currentItem.crypto}
                />
              )
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#9A9996]">
                从左侧选择一只标的查看深度研判
              </div>
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
