const GATE_ICON_BASE = "https://icon.staticimgs.com/images/coin_icon/64";

const TICKER_ALIASES: Record<string, string> = {
  XBT: "btc",
};

/**
 * 统一市场标的图标映射。
 * 股票代码不是 Gate 币种 ticker，不能直接拼 coin_icon URL；这类标的交给文字兜底，
 * 避免请求到错误的币种图标（例如 sh600000 被误当成一个币）。
 */
export function normalizeMarketIconSymbol(raw: string): string {
  const value = raw
    .trim()
    .toUpperCase()
    .replace(/[-_]?USDT$/i, "")
    .replace(/[-_]?USD$/i, "");
  if (!value) return "";
  if (/^(SH|SZ|HK)\d{4,6}$/.test(value)) return "";
  return TICKER_ALIASES[value] ?? value.toLowerCase();
}

export function marketIconUrl(raw: string): string | null {
  const symbol = normalizeMarketIconSymbol(raw);
  return symbol ? `${GATE_ICON_BASE}/${symbol}.png` : null;
}

export function marketIconFallback(raw: string, name?: string): string {
  const value = raw
    .trim()
    .replace(/[-_]?USDT$/i, "")
    .replace(/[-_]?USD$/i, "");
  return (name?.trim() || value || raw.trim() || "?").slice(0, 2).toUpperCase();
}
