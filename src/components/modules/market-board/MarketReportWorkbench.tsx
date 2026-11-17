import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Copy,
  ExternalLink,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useToast } from "../../ui/Toast";
import DevToolboxLoader from "../../ui/DevToolboxLoader";
import ReportRenderer from "./ReportRenderer";

type Report = {
  name: string;
  path: string;
  date: string;
  content: string;
  updatedAt: number;
  symbols: string[];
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

const COLOR_SEED = [
  "#F97316", // orange
  "#EF4444", // rose
  "#10B981", // emerald
  "#3B82F6", // blue
  "#6366F1", // indigo
  "#0284C7", // sky
  "#F43F5E", // pink
  "#0D9488", // teal
  "#F59E0B", // amber
  "#84CC16", // lime
];

function hashColor(code: string): string {
  let h = 0;
  for (let i = 0; i < code.length; i++) {
    h = (h * 31 + code.charCodeAt(i)) | 0;
  }
  return COLOR_SEED[Math.abs(h) % COLOR_SEED.length];
}

function normSym(symbol: string): string {
  return symbol.toUpperCase().replace(/USDT$/i, "").replace(/USD$/i, "");
}

export default function MarketReportWorkbench({
  active = true,
  selectedSymbol,
  quotes,
}: Props) {
  const { showToast } = useToast();
  const [reports, setReports] = useState<Report[]>([]);
  const [config, setConfig] = useState<Config | null>(null);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [selectedStock, setSelectedStock] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [leftMode, setLeftMode] = useState<"batches" | "watchlist">("batches");
  const [openConfig, setOpenConfig] = useState(false);
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [tokenStatus, setTokenStatus] = useState<boolean | null>(null);
  const [running, setRunning] = useState(false);
  const loadedRef = useRef(false);

  const load = async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const api = window.electronAPI?.stockReportsList;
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
      setReports(res.reports ?? []);
      if (res.config) {
        setConfig(res.config);
        setCfg((p) => ({
          ...p,
          repo: res.config.repo,
          reportsPath: res.config.reportsPath,
          branch: res.config.branch,
        }));
      }
      if (!selectedReport && res.reports?.[0]) {
        setSelectedReport(res.reports[0]);
      }
    } catch (e: any) {
      setError(e?.message || "读取失败");
    } finally {
      setLoading(false);
    }
  };

  const loadWatchlist = async () => {
    try {
      const res = await window.electronAPI?.stockReportsWatchlist?.();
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
        (await window.electronAPI?.stockReportsTokenStatus?.()) ?? null,
      );
    } catch {
      setTokenStatus(null);
    }
  };

  useEffect(() => {
    if (!active) return;
    if (selectedSymbol && !selectedStock) setSelectedStock(selectedSymbol);
    // 只在首次进入研究 tab 时自动拉取，切回来不重复加载，避免闪烁
    if (loadedRef.current) return;
    loadedRef.current = true;
    load();
    loadWatchlist();
    checkToken();
  }, [active, selectedSymbol]);

  const quoteMap = useMemo(() => {
    const map = new Map<string, QuoteSnap>();
    (quotes ?? []).forEach((q) => {
      map.set(normSym(q.symbol), q);
    });
    return map;
  }, [quotes]);

  const filteredWatchlist = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return watchlist.filter(
      (w) =>
        !q ||
        w.code.toLowerCase().includes(q) ||
        w.label.toLowerCase().includes(q),
    );
  }, [watchlist, filter]);

  const filteredReports = useMemo(() => {
    return reports
      .filter((r) => {
        if (
          selectedStock &&
          !r.symbols.some((s) => normSym(s) === normSym(selectedStock))
        ) {
          return false;
        }
        const q = filter.trim().toLowerCase();
        if (
          q &&
          !r.name.toLowerCase().includes(q) &&
          !r.symbols.some((s) => s.toLowerCase().includes(q))
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [reports, selectedStock, filter]);

  const findReportFor = (code: string) => {
    const key = normSym(code);
    return (
      reports
        .filter((r) => r.symbols.some((s) => normSym(s) === key))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
    );
  };

  const runAnalysis = async () => {
    const stocks =
      (selectedStock ?? watchlist.map((w) => w.code).join(",")) || "AAPL";
    setRunning(true);
    try {
      const api = window.electronAPI?.stockReportsRun;
      if (!api) {
        showToast("当前环境不可运行研判", "error");
        return;
      }
      const res = await api({ stocks });
      showToast(
        res.ok ? "已触发 AI 研判工作流" : res.message || "运行失败",
        res.ok ? undefined : "error",
      );
      if (res.ok) await load(true);
    } catch (e: any) {
      showToast(e?.message || "运行失败", "error");
    } finally {
      setRunning(false);
    }
  };

  const saveConfig = async () => {
    try {
      const saveToken = window.electronAPI?.stockReportsSaveToken;
      const saveCfg = window.electronAPI?.stockReportsSaveConfig;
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

  const copyMarkdown = () => {
    if (!selectedReport) return;
    void navigator.clipboard
      ?.writeText(selectedReport.content)
      .then(() => showToast("已复制研报 Markdown 到剪贴板"))
      .catch(() => showToast("复制失败", "error"));
  };

  const openGitHub = () => {
    if (!selectedReport || !config) return;
    const url = `https://github.com/${config.repo}/blob/${
      config.branch
    }/${encodeURIComponent(selectedReport.path)}`;
    void window.electronAPI?.openExternal?.(url);
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-[#F7F8FA]">
      {/* ========================= 左栏 Master ========================= */}
      <aside className="hidden xl:flex w-[270px] shrink-0 bg-white border-r border-[#E2E8F0]/80 flex-col min-h-0 z-20">
        {/* 分段控制器 */}
        <div className="pr-2 shrink-0">
          <div className="grid grid-cols-2 p-0.5 bg-[#F1F5F9]/95 rounded-lg border border-[#E2E8F0]/60 text-xs font-medium select-none">
            <button
              onClick={() => setLeftMode("batches")}
              className={`py-1.5 px-2 rounded-md transition flex items-center justify-center gap-1 ${
                leftMode === "batches"
                  ? "bg-white text-[#0F172A] shadow-sm font-semibold"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <span>研判批次</span>
              <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                ({reports.length})
              </span>
            </button>

            <button
              onClick={() => setLeftMode("watchlist")}
              className={`py-1.5 px-2 rounded-md transition flex items-center justify-center gap-1 ${
                leftMode === "watchlist"
                  ? "bg-white text-[#0F172A] shadow-sm font-semibold"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <span>按标的自选</span>
              <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                ({watchlist.length})
              </span>
            </button>
          </div>
        </div>

        {/* 模式 B：按标的 */}
        {leftMode === "watchlist" && (
          <div className="flex-1 overflow-y-auto thin-scrollbar pr-2 py-1.5">
            <div className="relative pb-2">
              <Search className="absolute left-4 top-2 w-3.5 h-3.5 text-[#94A3B8]" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="搜代码/名称"
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9]/80 text-[11px] outline-none focus:bg-white focus:border-[#4F46E5]"
              />
            </div>
            <div className="space-y-0.5">
              {filteredWatchlist.length === 0 ? (
                <div className="py-14 px-4 text-center text-xs text-[#94A3B8]">
                  未找到匹配标的
                </div>
              ) : (
                filteredWatchlist.map((item) => {
                  const isSelected = selectedStock === item.code;
                  const quote = quoteMap.get(normSym(item.code));
                  return (
                    <button
                      key={item.code}
                      onClick={() => {
                        setSelectedStock(item.code);
                        setSelectedReport(findReportFor(item.code));
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-xl transition flex items-center justify-between gap-2 ${
                        isSelected
                          ? "bg-[#0F172A] text-white shadow-sm"
                          : "hover:bg-[#F1F5F9]/85"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: hashColor(item.code) }}
                        />
                        <div className="min-w-0">
                          <div
                            className={`text-[12.5px] font-semibold truncate leading-tight ${
                              isSelected ? "text-white" : "text-[#0F172A]"
                            }`}
                          >
                            {item.label || item.code}
                          </div>
                          <div
                            className={`text-[11px] font-mono tracking-tight mt-0.5 truncate ${
                              isSelected ? "text-slate-300" : "text-[#94A3B8]"
                            }`}
                          >
                            {item.code}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {quote ? (
                          <>
                            <div
                              className={`text-[12px] font-mono font-semibold tabular-nums leading-tight ${
                                isSelected ? "text-white" : "text-[#0F172A]"
                              }`}
                            >
                              $
                              {quote.price.toLocaleString("en-US", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </div>
                            <div
                              className={`mt-0.5 inline-block px-1.5 py-0.2 rounded text-[10px] font-mono font-medium tabular-nums ${
                                quote.changePercent > 0
                                  ? "bg-emerald-50 text-emerald-600"
                                  : quote.changePercent < 0
                                  ? "bg-rose-50 text-rose-600"
                                  : "bg-[#F1F5F9] text-[#64748B]"
                              }`}
                            >
                              {quote.changePercent > 0 ? "+" : ""}
                              {quote.changePercent.toFixed(2)}%
                            </div>
                          </>
                        ) : (
                          <div
                            className={`text-[11px] font-mono ${
                              isSelected ? "text-slate-400" : "text-[#CBD5E1]"
                            }`}
                          >
                            —
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* 模式 A：研判批次 */}
        {leftMode === "batches" && (
          <div className="flex-1 overflow-y-auto thin-scrollbar pr-2.5 py-2.5 space-y-2">
            <div className="text-[11px] font-medium text-[#94A3B8] px-1.5 uppercase tracking-wider">
              归档报告
            </div>
            {loading && reports.length === 0 ? (
              <div className="py-10 flex items-center justify-center">
                <DevToolboxLoader size={44} title="" subtitle="" />
              </div>
            ) : filteredReports.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#94A3B8]">
                暂无批次报告
              </div>
            ) : (
              filteredReports.map((r) => (
                <button
                  key={r.path}
                  onClick={() => setSelectedReport(r)}
                  className="w-full text-left p-3 rounded-xl bg-[#F1F5F9]/70 hover:bg-[#F1F5F9] border border-[#E2E8F0]/90 transition"
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                      <span className="w-2 h-2 rounded-full bg-[#4F46E5]" />
                      {r.date || "未知日期"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-indigo-50 text-[#4F46E5] font-medium">
                      {r.symbols.length} 只标的
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-[#64748B] truncate">
                    {r.name}
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {/* 底部固定操作区 */}
        <div className="pr-2.5 shrink-0 space-y-2">
          <button
            onClick={runAnalysis}
            disabled={running}
            className="w-full py-2 px-3 rounded-lg bg-[#0F172A] hover:bg-[#1e293b] active:scale-[0.99] text-white text-xs font-medium shadow-sm transition flex items-center justify-center gap-1.5 disabled:opacity-70"
          >
            {running ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-300" />
                <span>正在调度 AI 研判…</span>
              </>
            ) : (
              <span>立即触发 AI 研判</span>
            )}
          </button>
          <div className="flex items-center justify-between pt-0.5 px-0.5 text-[11px] text-[#64748B]">
            <a
              href="https://github.com/lzyszds/daily_stock_analysis"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#64748B] hover:text-[#0F172A] truncate max-w-[155px] transition"
              title={config?.repo || "打开 GitHub 仓库"}
            >
              <ExternalLink className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {config?.repo || "lzyszds/daily_stock..."}
              </span>
            </a>
            <button
              onClick={() => setOpenConfig(true)}
              className="text-[11px] font-medium text-[#4F46E5] hover:text-[#4338ca] hover:underline shrink-0"
            >
              配置池
            </button>
          </div>
        </div>
      </aside>

      {/* ========================= 中栏 Detail ========================= */}
      <main className="flex flex-col flex-1 min-h-0 min-w-0 bg-[#F7F8FA]">
        <div className="w-full flex-1 min-h-0 flex flex-col overflow-hidden">
          {loading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-2 text-xs text-[#64748B]">
              <DevToolboxLoader size={72} title="正在读取研判报告…" subtitle="同步 GitHub Actions 归档与标的池中" />
            </div>
          ) : error ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-center px-8 text-xs text-[#64748B] leading-5">
              <ShieldAlertIcon />
              {error}
              <button
                onClick={() => load(true)}
                className="text-[#94A3B8] hover:text-[#0F172A] underline"
              >
                重试
              </button>
            </div>
          ) : !selectedReport ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-center px-8 text-xs text-[#64748B] leading-5">
              <Sparkles className="w-6 h-6 text-[#CBD5E1]" />
              左侧选择一份研判报告查看正文
            </div>
          ) : (
            <section className="bg-white flex-1 min-h-0 overflow-scroll">
              <ReportRenderer content={selectedReport.content} />
            </section>
          )}
        </div>
        <div className="shrink-0 bg-white shadow-sm px-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs">
              <Sparkles className="w-3.5 h-3.5 text-[#94A3B8]" />
              研判日期：{selectedReport?.date || "—"}
            </span>
            <div className="flex items-center gap-2 ">
              <button
                onClick={copyMarkdown}
                className="px-2.5 py-1.5 rounded-lg hover:bg-[#E2E8F0] text-[#0F172A] border border-[#E2E8F0]/90 text-xs font-medium transition flex items-center gap-1.5"
              >
                <Copy className="w-3 h-3 text-[#64748B]" />
                <span>复制 Markdown</span>
              </button>
              {config && (
                <button
                  onClick={openGitHub}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0]/90 text-xs font-medium transition flex items-center gap-1"
                >
                  <span>在 GitHub 打开</span>
                  <ArrowUpRight className="w-3 h-3 text-[#94A3B8]" />
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* ========================= 配置 Modal ========================= */}
      {openConfig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-[#E2E8F0] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#F1F5F9] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#4F46E5]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  GitHub Actions 与标的池配置
                </h3>
              </div>
              <button
                onClick={() => setOpenConfig(false)}
                className="p-1 rounded-lg text-[#94A3B8] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-[#334155] mb-1">
                  仓库 (repo)
                </label>
                <input
                  value={cfg.repo}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, repo: e.target.value }))
                  }
                  placeholder="owner/repo"
                  className="w-full px-3 py-2 font-mono text-xs bg-[#F1F5F9] rounded-lg border border-[#E2E8F0] focus:bg-white focus:border-[#4F46E5] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#334155] mb-1">
                    报告路径
                  </label>
                  <input
                    value={cfg.reportsPath}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, reportsPath: e.target.value }))
                    }
                    placeholder="reports/"
                    className="w-full px-3 py-2 font-mono text-xs bg-[#F1F5F9] rounded-lg border border-[#E2E8F0] focus:bg-white focus:border-[#4F46E5] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#334155] mb-1">
                    分支
                  </label>
                  <input
                    value={cfg.branch}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, branch: e.target.value }))
                    }
                    placeholder="main"
                    className="w-full px-3 py-2 font-mono text-xs bg-[#F1F5F9] rounded-lg border border-[#E2E8F0] focus:bg-white focus:border-[#4F46E5] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#334155] mb-1">
                  GitHub Personal Access Token
                </label>
                <input
                  type="password"
                  value={cfg.token}
                  onChange={(e) =>
                    setCfg((p) => ({ ...p, token: e.target.value }))
                  }
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="w-full px-3 py-2 font-mono text-xs bg-[#F1F5F9] rounded-lg border border-[#E2E8F0] focus:bg-white focus:border-[#4F46E5] focus:outline-none"
                />
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  用于触发{" "}
                  <span className="font-mono text-[#64748B]">
                    {cfg.repo || "daily_stock_analysis"}
                  </span>{" "}
                  仓库中的每日 AI 研判工作流。Token 状态：
                  {tokenStatus === null
                    ? "检测中…"
                    : tokenStatus
                    ? "已配置"
                    : "未配置"}
                </p>
              </div>
            </div>
            <div className="px-5 py-3 bg-[#F7F8FA] border-t border-[#F1F5F9] flex items-center justify-end gap-2">
              <button
                onClick={() => setOpenConfig(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[#64748B] hover:bg-[#E2E8F0]/70 transition"
              >
                取消
              </button>
              <button
                onClick={saveConfig}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#0F172A] hover:bg-[#1e293b] text-white shadow-sm transition"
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

function ShieldAlertIcon() {
  return (
    <svg
      className="w-6 h-6 text-[#CBD5E1]"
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
