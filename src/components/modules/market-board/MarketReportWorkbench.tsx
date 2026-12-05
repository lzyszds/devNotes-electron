import { platform } from '../../../platform'
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BrainCircuit,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { useToast } from "../../ui/Toast";
import DevToolboxLoader from "../../ui/DevToolboxLoader";
import ReportRenderer from "./ReportRenderer";

type RunStep = {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  startedAt: string | null;
  completedAt: string | null;
};

type RunProgress = {
  active: boolean;
  runId?: number;
  workflowName?: string;
  status?: string;
  conclusion?: string | null;
  createdAt?: string;
  startedAt?: string;
  updatedAt?: string;
  htmlUrl?: string;
  currentStepName?: string;
  completedSteps?: number;
  totalSteps?: number;
  steps?: RunStep[];
};

type Report = {
  name: string;
  path: string;
  date: string;
  content?: string;
  updatedAt: number;
  symbols: string[];
  data?: import("./reportTypes").ReportJson;
};

type WatchItem = {
  code: string;
  label: string;
  kind: "us" | "cn" | "hk" | "crypto";
};

type QuoteSnap = { symbol: string; price: number; changePercent: number };

type Config = { repo: string; reportsPath: string; branch: string };

interface Props {
  active?: boolean;
  selectedSymbol?: string | null;
  quotes?: QuoteSnap[];
}

const DEFAULT_CFG = {
  repo: "",
  reportsPath: "",
  branch: "",
  token: "",
  stockList: "",
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 仅保留「主研报」并限制在一周（7 天）以内：
 * 1) 过滤掉独立拆出的 market_review_*.md（大盘复盘已经内嵌在当日 report_*.json 里，单列一份会导致同日重复）；
 * 2) 以最新一份报告日期（或当前时间）为基准，只保留 7 天内的批次。
 */
function filterRecentMainReports(all: Report[]): Report[] {
  const mainOnly = all.filter((r) => !/^market_review_/i.test(r.name));
  const pool = mainOnly.length > 0 ? mainOnly : all;
  if (pool.length === 0) return [];

  const parseDay = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return Number.isFinite(t) ? t : 0;
  };

  const anchorMs = Math.max(
    ...pool.map((r) => parseDay(r.date) || r.updatedAt || 0),
    Date.now(),
  );

  const recent = pool.filter((r) => {
    const t = parseDay(r.date) || r.updatedAt;
    if (!t) return true;
    return anchorMs - t <= SEVEN_DAYS_MS;
  });

  return (recent.length > 0 ? recent : pool.slice(0, 7)).slice(0, 7);
}

export default function MarketReportWorkbench({
  active = true,
  selectedSymbol,
}: Props) {
  const { showToast } = useToast();
  const [reports, setReports] = useState<Report[]>([]);
  const [config, setConfig] = useState<Config | null>(null);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [selectedStock, setSelectedStock] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [openConfig, setOpenConfig] = useState(false);
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [tokenStatus, setTokenStatus] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [runProgress, setRunProgress] = useState<RunProgress | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const wasActiveRunRef = useRef(false);

  const load = async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const api = platform.native.stockReportsList;
      if (!api) {
        setError("当前环境不可读取研判报告");
        setLoading(false);
        return;
      }
      const res = await api({ force });
      if (!res.ok && res.error) {
        setError(res.error);
        setReports([]);
        setLoading(false);
        return;
      }
      const mapped: Report[] = filterRecentMainReports(
        (res.reports ?? []).map((r) => ({
          name: r.name,
          path: r.path,
          date: r.date,
          content: r.content,
          updatedAt: r.updatedAt,
          symbols: r.symbols,
          data: (r as unknown as { data?: import("./reportTypes").ReportJson })
            .data,
        })),
      );
      setReports(mapped);
      if (res.config) {
        setConfig(res.config);
        setCfg((p) => ({
          ...p,
          repo: res.config.repo,
          reportsPath: res.config.reportsPath,
          branch: res.config.branch,
        }));
      }
      setSelectedReport((prev) => {
        if (prev) {
          const hit = mapped.find((m) => m.path === prev.path);
          if (hit) return hit;
        }
        return mapped[0] ?? null;
      });
    } catch (e: any) {
      setError(e?.message || "读取失败");
    } finally {
      setLoading(false);
    }
  };

  const loadWatchlist = async () => {
    try {
      const res = await platform.native.stockReportsWatchlist();
      if (res) {
        setWatchlist(res.items ?? []);
        setCfg((p) => ({ ...p, stockList: res.stockList ?? p.stockList }));
      }
    } catch {
      /* ignore */
    }
  };

  const checkToken = async () => {
    try {
      setTokenStatus(
        (await platform.native.stockReportsTokenStatus()) ?? null,
      );
    } catch {
      setTokenStatus(null);
    }
  };

  /* 拉取 GitHub Actions 实时运行进度（含 Job Steps） */
  const pollProgress = useCallback(async () => {
    try {
      const res = await platform.native.stockReportsProgress();
      if (!res) return;
      setRunProgress(res);
      if (res.active) {
        wasActiveRunRef.current = true;
      } else if (wasActiveRunRef.current) {
        wasActiveRunRef.current = false;
        // 刚刚从运行中变为完成：如果是「每日股票分析」跑完，紧接着还会自动起一个「同步分析报告」
        // 这里先拉一次最新报告，如果是同步完成就能立刻展示最新日报
        void load(true);
        if (res.conclusion === "success") {
          showToast(
            `${res.workflowName || "AI 研判"}已完成，正在同步最新报告`,
          );
        } else if (res.conclusion && res.conclusion !== "cancelled") {
          showToast(
            `${res.workflowName || "AI 研判"}结束：${res.conclusion}`,
            "error",
          );
        }
      }
    } catch {
      /* ignore */
    }
  }, [showToast]);

  useEffect(() => {
    if (!active) return;
    if (selectedSymbol) setSelectedStock(selectedSymbol);
    if (loaded) {
      void pollProgress();
      return;
    }
    setLoaded(true);
    void load();
    void loadWatchlist();
    void checkToken();
    void pollProgress();
  }, [active, selectedSymbol, loaded, pollProgress]);

  /* 活动状态下轮询进度：运行中每 4 秒刷一次，空闲时每 25 秒探测一次是否有云端定时任务启动 */
  useEffect(() => {
    if (!active) return;
    const intervalMs = runProgress?.active || running ? 4000 : 25000;
    const timer = window.setInterval(() => {
      void pollProgress();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, runProgress?.active, running, pollProgress]);

  /* 运行中每秒更新计时器，让已用时（01:24）实时跳动 */
  useEffect(() => {
    if (!runProgress?.active) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [runProgress?.active]);

  const runAnalysis = async () => {
    const stocks = watchlist.map((w) => w.code).join(",") || "AAPL";
    setRunning(true);
    try {
      const api = platform.native.stockReportsRun;
      if (!api) {
        showToast("当前环境不可运行研判", "error");
        return;
      }
      const res = await api({ stocks });
      showToast(
        res.ok ? "已触发 AI 研判，正在连接工作流进度…" : res.message || "运行失败",
        res.ok ? undefined : "error",
      );
      if (res.ok) {
        wasActiveRunRef.current = true;
        // 触发后给 GitHub 1.8 秒入队时间再立刻刷进度
        window.setTimeout(() => {
          void pollProgress();
        }, 1800);
      }
    } catch (e: any) {
      showToast(e?.message || "运行失败", "error");
    } finally {
      setRunning(false);
    }
  };

  const saveConfig = async () => {
    try {
      const saveToken = platform.native.stockReportsSaveToken;
      const saveCfg = platform.native.stockReportsSaveConfig;
      if (!saveToken || !saveCfg) {
        showToast("当前环境不可保存配置", "error");
        return;
      }
      if (cfg.token) await saveToken(cfg.token);
      await saveCfg({
        repo: cfg.repo,
        reportsPath: cfg.reportsPath,
        branch: cfg.branch,
      });
      setOpenConfig(false);
      await load(true);
      await checkToken();
      showToast("GitHub Token 与标的池配置已保存");
    } catch (e: any) {
      showToast(e?.message || "保存失败", "error");
    }
  };

  const copyReportContent = () => {
    if (!selectedReport) return;
    const text = selectedReport.content?.trim()
      ? selectedReport.content
      : selectedReport.data
      ? JSON.stringify(selectedReport.data, null, 2)
      : "";
    if (!text) return;
    void navigator.clipboard
      ?.writeText(text)
      .then(() =>
        showToast(
          selectedReport.content?.trim()
            ? "已复制研报 Markdown 到剪贴板"
            : "已复制研报 JSON 到剪贴板",
        ),
      )
      .catch(() => showToast("复制失败", "error"));
  };

  const openGitHub = () => {
    if (!selectedReport || !config) return;
    const url = `https://github.com/${config.repo}/blob/${
      config.branch
    }/${selectedReport.path.split("/").map(encodeURIComponent).join("/")}`;
    void platform.shell.openExternal?.(url);
  };

  return (
    <div className="h-full min-h-0 flex flex-col">
      {/* 单一主工作区白卡：与行情其他 Tab 保持同一外框与留白尺度 */}
      <section className="flex-1 min-h-0 rounded-2xl border border-[var(--cf-line)]/80 bg-white shadow-xs flex flex-col overflow-hidden">
        {/* 顶栏控制条：标题 + 历史批次切换 + 触发/刷新/配置 */}
        <header className="shrink-0 px-4 py-2.5 border-b border-[var(--cf-line)] flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-sm font-semibold text-[var(--cf-ink)] flex items-center gap-1.5 shrink-0">
              <BrainCircuit className="w-4 h-4 text-[var(--cf-ink)]" />
              AI 研判
            </h2>

            {/* 研判日期批次切换器（仅显示近一周内的主报告） */}
            {reports.length > 0 && (
              <div className="flex items-center gap-1 bg-[var(--cf-wash)]/90 p-0.5 rounded-xl text-[11px]">
                <span className="px-2 py-0.5 text-[10px] font-medium text-[var(--cf-faint)] select-none">
                  近 7 天
                </span>
                {reports.map((r) => {
                  const isCurrent = selectedReport?.path === r.path;
                  return (
                    <button
                      key={r.path}
                      type="button"
                      onClick={() => setSelectedReport(r)}
                      className={`px-2.5 py-1 rounded-lg font-mono tabular-nums transition-colors ${
                        isCurrent
                          ? "bg-white text-[var(--cf-ink)] font-semibold shadow-xs"
                          : "text-[var(--cf-muted)] hover:text-[var(--cf-ink)]"
                      }`}
                    >
                      {r.date ? r.date.slice(5) : r.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 右侧工具动作组 */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={runAnalysis}
              disabled={running || runProgress?.active}
              className="h-7 px-2.5 rounded-lg bg-[var(--cf-accent)] hover:bg-[var(--cf-accent)] active:scale-[0.99] text-white text-[11px] font-medium inline-flex items-center gap-1.5 transition disabled:opacity-60"
              title="触发 GitHub Actions 运行今日研判"
            >
              {running || runProgress?.active ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-[var(--cf-ochre)]" />
                  <span>
                    {runProgress?.active
                      ? `研判运行中${
                          runProgress.totalSteps
                            ? ` (${runProgress.completedSteps ?? 0}/${
                                runProgress.totalSteps
                              })`
                            : "…"
                        }`
                      : "正在调度…"}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3 h-3" />
                  <span>触发研判</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                void load(true);
                void pollProgress();
              }}
              disabled={loading}
              className="h-7 px-2.5 rounded-lg border border-[var(--cf-line)] hover:bg-[var(--cf-glass-fill)] inline-flex items-center gap-1 text-[11px] text-[var(--cf-muted)] transition disabled:opacity-50"
              title="同步最新 GitHub 研判报告"
            >
              <RefreshCw
                className={`w-3 h-3 ${loading ? "animate-spin" : ""}`}
              />
              <span>刷新</span>
            </button>

            {selectedReport && (
              <button
                type="button"
                onClick={copyReportContent}
                className="h-7 px-2.5 rounded-lg border border-[var(--cf-line)] hover:bg-[var(--cf-glass-fill)] inline-flex items-center gap-1 text-[11px] text-[var(--cf-muted)] transition"
                title="复制整份报告"
              >
                <Copy className="w-3 h-3 text-[var(--cf-faint)]" />
                <span>复制</span>
              </button>
            )}

            {selectedReport && config && (
              <button
                type="button"
                onClick={openGitHub}
                className="h-7 px-2.5 rounded-lg border border-[var(--cf-line)] hover:bg-[var(--cf-glass-fill)] inline-flex items-center gap-1 text-[11px] text-[var(--cf-muted)] transition"
                title={`打开 ${config.repo}`}
              >
                <span>GitHub</span>
                <ArrowUpRight className="w-3 h-3 text-[var(--cf-faint)]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setOpenConfig(true)}
              className="h-7 w-7 rounded-lg border border-[var(--cf-line)] hover:bg-[var(--cf-glass-fill)] inline-flex items-center justify-center text-[var(--cf-muted)] transition"
              title="配置 GitHub 仓库与 Token"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* ── 实时研判进度条面板（当 GitHub Actions 正在排队或执行时自动展开） ── */}
        {runProgress?.active && (
          <LiveRunProgressBar progress={runProgress} nowMs={nowMs} />
        )}

        {/* 主体内容区 */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {loading && !selectedReport ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-[var(--cf-muted)]">
              <DevToolboxLoader
                size={72}
                title="正在读取研判报告…"
                subtitle="同步 GitHub Actions 归档与标的池中"
              />
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-8 text-xs text-[var(--cf-muted)] leading-5">
              <ShieldAlertIcon />
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void load(true)}
                className="px-3 py-1.5 rounded-lg border border-[var(--cf-line)] hover:bg-[var(--cf-glass-fill)] text-[var(--cf-ink-2)] font-medium"
              >
                重试
              </button>
            </div>
          ) : !selectedReport ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-8 text-xs text-[var(--cf-faint)] leading-5">
              <Sparkles className="w-5 h-5 opacity-60" />
              暂无研判报告，可点击右上角「触发研判」或检查仓库配置
            </div>
          ) : (
            <ReportRenderer
              report={selectedReport.data}
              markdown={selectedReport.content}
              highlightSymbol={selectedStock}
              onSelectSymbol={(sym) => setSelectedStock(sym)}
            />
          )}
        </div>
      </section>

      {/* ========================= 配置 Modal ========================= */}
      {openConfig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--cf-accent)]/35 backdrop-blur-xs"
          onClick={() => setOpenConfig(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-[var(--cf-line)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[var(--cf-line)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[var(--cf-accent)]" />
                <h3 className="text-sm font-semibold text-[var(--cf-ink)]">
                  GitHub Actions 与标的池配置
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpenConfig(false)}
                className="p-1 rounded-lg text-[var(--cf-faint)] hover:text-[var(--cf-ink)] hover:bg-[var(--cf-wash)] transition"
                aria-label="关闭配置窗口"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-medium text-[var(--cf-ink-2)]">
                    仓库 (owner/repo)
                  </label>
                  <a
                    href={`https://github.com/${
                      cfg.repo || "lzyszds/daily_stock_analysis"
                    }`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--cf-faint)] hover:text-[var(--cf-ink)]"
                  >
                    <ExternalLink className="w-3 h-3" />
                    打开仓库
                  </a>
                </div>
                <input
                  value={cfg.repo}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, repo: e.target.value }))
                  }
                  placeholder="owner/daily_stock_analysis"
                  className="w-full h-9 px-3 font-mono text-xs bg-[var(--cf-glass-fill)] rounded-xl border border-[var(--cf-line)] focus:bg-white focus:border-[var(--cf-line-strong)] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[var(--cf-ink-2)] mb-1.5">
                    报告路径
                  </label>
                  <input
                    value={cfg.reportsPath}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, reportsPath: e.target.value }))
                    }
                    placeholder=".dsa"
                    className="w-full h-9 px-3 font-mono text-xs bg-[var(--cf-glass-fill)] rounded-xl border border-[var(--cf-line)] focus:bg-white focus:border-[var(--cf-line-strong)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--cf-ink-2)] mb-1.5">
                    分支
                  </label>
                  <input
                    value={cfg.branch}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, branch: e.target.value }))
                    }
                    placeholder="main"
                    className="w-full h-9 px-3 font-mono text-xs bg-[var(--cf-glass-fill)] rounded-xl border border-[var(--cf-line)] focus:bg-white focus:border-[var(--cf-line-strong)] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[var(--cf-ink-2)] mb-1.5">
                  GitHub Personal Access Token
                </label>
                <input
                  type="password"
                  value={cfg.token}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, token: e.target.value }))
                  }
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="w-full h-9 px-3 font-mono text-xs bg-[var(--cf-glass-fill)] rounded-xl border border-[var(--cf-line)] focus:bg-white focus:border-[var(--cf-line-strong)] focus:outline-none"
                />
                <p className="text-[11px] text-[var(--cf-faint)] mt-1.5 leading-relaxed">
                  用于触发{" "}
                  <span className="font-mono text-[var(--cf-muted)]">
                    {cfg.repo || "daily_stock_analysis"}
                  </span>{" "}
                  仓库中的每日 AI 研判工作流。Token 状态：
                  <span
                    className={`ml-1 font-medium ${
                      tokenStatus ? "text-[var(--cf-jade)]" : "text-[var(--cf-muted)]"
                    }`}
                  >
                    {tokenStatus === null
                      ? "检测中…"
                      : tokenStatus
                      ? "已配置"
                      : "未配置"}
                  </span>
                </p>
              </div>
            </div>
            <div className="px-5 py-3 bg-[var(--cf-glass-fill)]/70 border-t border-[var(--cf-line)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpenConfig(false)}
                className="h-8 px-3.5 rounded-xl border border-[var(--cf-line)] bg-white text-xs font-medium text-[var(--cf-muted)] hover:bg-[var(--cf-glass-fill)] transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={saveConfig}
                className="h-8 px-4 rounded-xl text-xs font-medium bg-[var(--cf-accent)] hover:bg-[var(--cf-accent)] text-white shadow-xs transition"
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatElapsed(startedAt?: string, nowMs = Date.now()): string {
  if (!startedAt) return "";
  const t = Date.parse(startedAt);
  if (!Number.isFinite(t)) return "";
  const sec = Math.max(0, Math.floor((nowMs - t) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function LiveRunProgressBar({
  progress,
  nowMs,
}: {
  progress: RunProgress;
  nowMs: number;
}) {
  const steps = progress.steps ?? [];
  const total = progress.totalSteps || steps.length || 1;
  const completed = progress.completedSteps ?? 0;
  const hasInProgress = steps.some((s) => s.status === "in_progress");
  const pct = Math.min(
    96,
    Math.max(6, Math.round(((completed + (hasInProgress ? 0.45 : 0)) / total) * 100)),
  );
  const elapsed = formatElapsed(progress.startedAt || progress.createdAt, nowMs);

  return (
    <div className="shrink-0 border-b border-[var(--cf-line)] bg-[var(--cf-glass-fill)]/80 px-4 py-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--cf-ochre)] opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--cf-ochre-wash)]0" />
          </span>
          <span className="font-semibold text-[var(--cf-ink)]">
            {progress.workflowName || "每日股票分析"}
          </span>
          <span className="text-[var(--cf-faint)]">·</span>
          <span className="text-[var(--cf-muted)] truncate">
            {progress.currentStepName || "正在调度云端运行环境…"}
          </span>
          {steps.length > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--cf-line)]/70 font-mono tabular-nums text-[10px] text-[var(--cf-muted)]">
              步骤 {completed}/{total}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0 text-[11px]">
          {elapsed && (
            <span className="font-mono tabular-nums text-[var(--cf-muted)]">
              已用时 <strong className="text-[var(--cf-ink)]">{elapsed}</strong>
            </span>
          )}
          <span className="font-mono tabular-nums font-semibold text-[var(--cf-ink-2)]">
            {pct}%
          </span>
          {progress.htmlUrl && (
            <button
              type="button"
              onClick={() =>
                void platform.shell.openExternal?.(progress.htmlUrl!)
              }
              className="inline-flex items-center gap-0.5 text-[var(--cf-muted)] hover:text-[var(--cf-ink)] font-medium"
            >
              <span>实时日志</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* 进度条 */}
      <div className="h-1.5 w-full rounded-full bg-[var(--cf-line)]/80 overflow-hidden">
        <div
          className="h-full rounded-full bg-[var(--cf-accent)] transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* 细粒度阶段胶囊流（Set up -> 检出代码 -> 安装依赖 -> 执行股票分析 -> 上传报告） */}
      {steps.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pt-0.5">
          {steps.map((s) => {
            const done = s.status === "completed" && s.conclusion === "success";
            const failed =
              s.status === "completed" &&
              s.conclusion &&
              s.conclusion !== "success" &&
              s.conclusion !== "skipped";
            const active = s.status === "in_progress";
            return (
              <span
                key={s.number}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] whitespace-nowrap border transition-colors ${
                  active
                    ? "bg-[var(--cf-accent)] text-white border-[var(--cf-accent)] font-medium"
                    : done
                    ? "bg-white text-[var(--cf-muted)] border-[var(--cf-line)]/80"
                    : failed
                    ? "bg-[var(--cf-danger-wash)] text-[var(--cf-danger)] border-rose-200"
                    : "bg-[var(--cf-wash)]/60 text-[var(--cf-faint)] border-transparent"
                }`}
              >
                {active ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--cf-ochre)] shrink-0" />
                ) : done ? (
                  <CheckCircle2 className="w-2.5 h-2.5 text-[var(--cf-jade)] shrink-0" />
                ) : failed ? (
                  <XCircle className="w-2.5 h-2.5 text-[var(--cf-danger)] shrink-0" />
                ) : (
                  <Circle className="w-2.5 h-2.5 text-[var(--cf-faint)] shrink-0" />
                )}
                <span>{s.name}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ShieldAlertIcon() {
  return (
    <svg
      className="w-6 h-6 text-[var(--cf-faint)]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
      />
    </svg>
  );
}
