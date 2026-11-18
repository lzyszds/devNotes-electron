/* AI 研判报告 JSON 结构（v1）
 * 与 electron/stockReports.ts 里的 StockAnalysisItem / CryptoAnalysisItem 对齐。
 */

export interface ReportPricePosition {
  current_price?: number | null;
  ma5?: number | null;
  ma10?: number | null;
  ma20?: number | null;
  bias_ma5?: number | null;
  bias_status?: string;
  support_level?: number | null;
  resistance_level?: number | null;
}

export interface ReportTrendStatus {
  ma_alignment?: string;
  is_bullish?: boolean;
  trend_score?: number | null;
}

export interface ReportVolumeAnalysis {
  volume_ratio?: number | null;
  volume_status?: string;
  turnover_rate?: number | null;
  volume_meaning?: string;
}

export interface ReportDataPerspective {
  trend_status?: ReportTrendStatus;
  price_position?: ReportPricePosition;
  volume_analysis?: ReportVolumeAnalysis;
  chip_unavailable_reason?: string;
}

export interface ReportPositionAdvice {
  no_position?: string;
  has_position?: string;
}

export interface ReportCoreConclusion {
  one_sentence?: string;
  signal_type?: string;
  time_sensitivity?: string;
  position_advice?: ReportPositionAdvice;
}

export interface ReportSignalAttribution {
  technical_indicators?: number;
  news_sentiment?: number;
  fundamentals?: number;
  market_conditions?: number;
  strongest_bullish_signal?: string;
  strongest_bearish_signal?: string;
}

export interface ReportIntelligence {
  latest_news?: string;
  risk_alerts?: string[];
  confidence_reason?: string;
  data_limitations?: string[];
}

export interface ReportDashboard {
  core_conclusion?: ReportCoreConclusion;
  data_perspective?: ReportDataPerspective;
  intelligence?: ReportIntelligence;
  signal_attribution?: ReportSignalAttribution;
  sentiment_score?: number;
  operation_advice?: string;
  decision_type?: string;
  [key: string]: unknown;
}

export interface ReportPlan {
  idealBuy?: number | null;
  secondaryBuy?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
}

/** 对应 electron/stockReports.ts 的 StockAnalysisItem */
export interface ReportStock {
  code: string;
  name?: string | null;
  reportType?: string | null;
  sentimentScore?: number | null;
  trendPrediction?: string | null;
  operationAdvice?: string | null;
  action?: string | null;    // buy | hold | watch | reduce | sell
  actionLabel?: string | null;
  confidenceLevel?: string | null;
  currentPrice?: number | null;
  changePct?: number | null;
  modelUsed?: string | null;
  analysisSummary?: string | null;
  keyPoints?: string | null;
  riskWarning?: string | null;
  newsSummary?: string | null;
  dashboard?: ReportDashboard | null;
  plan?: ReportPlan | null;
  createdAt?: string | null;
}

/** 对应 electron/stockReports.ts 的 CryptoAnalysisItem */
export interface ReportCrypto {
  coin?: string;
  symbol?: string;      // e.g. "BTC", "ETH"
  name?: string;
  price?: number;
  prevClose?: number;
  changePct?: number;
  trend?: string;
  metrics?: Record<string, number>;
  high20?: number | null;
  low20?: number | null;
  avgVol20?: number | null;
  lastDate?: string;
  /** 该段原始 markdown，用于展示 */
  markdown?: string;
}

export interface ReportJson {
  version?: number;
  date?: string;
  generatedAt?: string;
  stocks?: ReportStock[];
  crypto?: ReportCrypto[];
}
