/*
 * 代理工作台主容器。
 *
 * 不再套 ToolShell 的顶部 40px 标题栏（应用顶栏已经显示「网络代理 / 代理中心」，重复一行既占空间又割裂）：
 * - 第一行：横向视图 Tab + 配置档切换下拉 + 导入按钮；
 * - 第二行：常驻 Master 控制条（电源开关 / 状态徽章 / 当前节点与延迟 / 速率 / 分流模式 / 全部测速）；
 * - 下方：当前子视图（各自管理滚动，左右与 Master 控制条齐平）。
 */
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  ChartColumn,
  Check,
  ChevronDown,
  Download,
  FileText,
  Layers,
  Pencil,
  Radar,
  Server,
  Settings2,
  SlidersHorizontal,
  Waypoints,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils";
import { getProxyWorkbench } from "@/platform/proxyWorkbench";
import {
  activeProfileOf,
  useProxyStore,
} from "./useProxyStore";
import { LiquidTabPill } from "@/components/ui";
import MorphButton, { type MorphState } from "./motion/MorphButton";
import { StatusShimmerPill } from "@/components/ui";
import {
  pushProxyToast,
  useToastBridge,
} from "./motion/toastBridge";
import { RegionBadge, regionFromFlag, stripEmoji } from "./components/TagLabel";
import "./proxy-v2.css";
import OverviewView from "./views/OverviewView";
import PoliciesView from "./views/PoliciesView";
import ActivityView from "./views/ActivityView";
import RulesView from "./views/RulesView";
import MitmView from "./views/MitmView";
import ProfilesView from "./views/ProfilesView";
import SettingsView from "./views/SettingsView";
import TrafficView from "./views/TrafficView";
import ImportDialog from "./components/ImportDialog";
import type { ProxyRouteMode, SubscriptionFormat } from "./proxyTypes";

type ViewId =
  | "overview"
  | "policies"
  | "activity"
  | "rules"
  | "mitm"
  | "profiles"
  | "traffic"
  | "settings";

const NAV: Array<{ id: ViewId; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "概览", icon: BarChart3 },
  { id: "policies", label: "策略组", icon: Waypoints },
  { id: "activity", label: "活动连接", icon: Activity },
  { id: "rules", label: "规则", icon: FileText },
  { id: "mitm", label: "抓包改写", icon: Radar },
  { id: "profiles", label: "订阅配置", icon: Server },
  { id: "traffic", label: "流量统计", icon: ChartColumn },
  { id: "settings", label: "设置日志", icon: Settings2 },
];

const ROUTE_OPTIONS: Array<{ value: ProxyRouteMode; label: string }> = [
  { value: "rule", label: "规则" },
  { value: "global", label: "全局" },
  { value: "direct", label: "直连" },
];

/** 这些视图顶部有搜索框，⌘K 落到这里；其余视图退到「策略组」 */
const SEARCHABLE_VIEWS: ViewId[] = ["policies", "activity", "rules"];

export default function ProxyWorkbench() {
  const startSubscription = useProxyStore((s) => s.startSubscription);
  const runtime = useProxyStore((s) => s.runtime);
  const config = useProxyStore((s) => s.config);
  const latency = useProxyStore((s) => s.latency);
  const testingAll = useProxyStore((s) => s.testingAll);
  const testingScope = useProxyStore((s) => s.testingScope);
  const testingProgress = useProxyStore((s) => s.testingProgress);
  const lastBatchSummary = useProxyStore((s) => s.lastBatchSummary);
  const refresh = useProxyStore((s) => s.refresh);
  const refreshConfig = useProxyStore((s) => s.refreshConfig);
  const testAllLatency = useProxyStore((s) => s.testAllLatency);
  const cancelLatencyTest = useProxyStore((s) => s.cancelLatencyTest);
  const { showToast, showErrorToast } = useToast();

  const [view, setView] = useState<ViewId>("policies");
  const [switching, setSwitching] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // 页面常驻保活（切走只是隐藏），订阅只在挂载时挂一次，卸载时断开
  useEffect(() => startSubscription(), [startSubscription]);

  /*
   * 可见性通知：本页保活在 DOM 里（切走 display:none），同时主窗口也会被收进托盘。
   * 联合 IntersectionObserver 与 document.visibilitychange 向主进程汇报真实可见态，
   * 不可见时主进程会延迟断开 /connections /logs /traffic 实时流，避免后台空转。
   */
  useEffect(() => {
    const el = rootRef.current;
    const bridge = window.electronAPI?.proxySetVisible;
    if (!el || !bridge) return;
    let intersecting = false;
    let lastSent: boolean | null = null;
    const emit = () => {
      const next = intersecting && !document.hidden;
      if (next === lastSent) return;
      lastSent = next;
      void bridge(next);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        intersecting = entries.some((entry) => entry.isIntersecting);
        emit();
      },
      { threshold: 0.2 }
    );
    observer.observe(el);
    document.addEventListener("visibilitychange", emit);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", emit);
      if (lastSent !== false) void bridge(false);
    };
  }, []);

  // ⌘K：聚焦当前视图搜索框；没有就切到策略组再聚焦
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || root.offsetParent === null) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!SEARCHABLE_VIEWS.includes(view)) setView("policies");
        window.setTimeout(() => {
          root
            .querySelector<HTMLInputElement>("[data-proxy-search] input")
            ?.focus();
        }, 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view]);

  // 切 Tab 时把激活项滚进可视区（8 个 Tab 在窄窗口会横向溢出）
  useEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>(
      `[data-vtab="${view}"]`
    );
    el?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [view]);

  const routeMode = runtime.routeMode;
  const proxyOn = runtime.running;
  const profile = activeProfileOf(config);
  const mainGroup = profile?.policyGroups.find(
    (group) => group.id === "grp-main" || group.tag.replace(/^[^\p{L}]+/u, "") === "节点选择"
  );
  const selectedTag = mainGroup?.selected;
  const selectedNode = config.nodes.find(
    (node) => `node-${node.id}` === selectedTag
  );
  const selectedLatency = selectedTag ? latency[selectedTag] : undefined;
  const selectedRegion = selectedNode
    ? selectedNode.regionCode || regionFromFlag(selectedNode.name)
    : "";

  const devDisabled = Boolean(runtime.devDisabled);
  const togglePower = async () => {
    if (devDisabled || switching || runtime.busy) return;
    setSwitching(true);
    try {
      const api = getProxyWorkbench();
      if (proxyOn) {
        await api.stop();
        showToast("代理已停止，系统网络恢复直连");
      } else {
        if (routeMode === "direct") await api.setRouteMode("rule");
        await api.start();
        showToast("代理已启动");
      }
    } catch (error) {
      showErrorToast(error);
    } finally {
      setSwitching(false);
      await refresh().catch(() => undefined);
    }
  };

  const changeMode = async (mode: ProxyRouteMode) => {
    if (mode === routeMode) return;
    try {
      await getProxyWorkbench().setRouteMode(mode);
      await refresh();
    } catch (error) {
      showErrorToast(error);
    }
  };

  const commitProfileRename = async (id: string) => {
    const nextName = renameDraft.trim();
    setRenamingId(null);
    if (!nextName) return;
    const target = config.profiles.find((p) => p.id === id);
    if (!target || target.name === nextName) return;
    try {
      await getProxyWorkbench().updateProfile(id, { name: nextName });
      await refreshConfig();
      showToast(`配置档已重命名为「${nextName}」`);
    } catch (error) {
      showErrorToast(error);
    }
  };

  /* 全部测速按钮的三态：只统计本轮 lastBatchSummary，不混入历史单测记录 */
  const [testState, setTestState] = useState<MorphState>("idle");
  const bestMsRef = useRef<number | null>(null);
  const testResetRef = useRef<number | null>(null);
  const shownBatchSeqRef = useRef(0);
  useEffect(() => {
    if (!lastBatchSummary || lastBatchSummary.seq === shownBatchSeqRef.current) return;
    shownBatchSeqRef.current = lastBatchSummary.seq;
    bestMsRef.current = lastBatchSummary.bestMs ?? null;
    const scopeText = lastBatchSummary.scope === "group" ? "当前分组测速" : "全部测速";
    const kindText = lastBatchSummary.kind === "tcp" ? "（TCP 握手）" : "";
    if (lastBatchSummary.cancelled) {
      pushProxyToast(`${scopeText}已停止（已完成 ${lastBatchSummary.done}/${lastBatchSummary.total}）`, "info");
    } else if (lastBatchSummary.bestTag && lastBatchSummary.bestMs != null) {
      const node = config.nodes.find((n) => `node-${n.id}` === lastBatchSummary.bestTag);
      const label = node ? stripEmoji(node.name) : lastBatchSummary.bestTag;
      pushProxyToast(`${scopeText}完成${kindText}，最快 ${label} ${lastBatchSummary.bestMs} ms`, "success");
    } else {
      pushProxyToast(`${scopeText}完成${kindText}，${lastBatchSummary.fail} 个节点失败`, "error");
    }
    setTestState("done");
    if (testResetRef.current !== null)
      window.clearTimeout(testResetRef.current);
    testResetRef.current = window.setTimeout(() => setTestState("idle"), 2600);
  }, [lastBatchSummary, config.nodes]);
  useEffect(
    () => () => {
      if (testResetRef.current !== null)
        window.clearTimeout(testResetRef.current);
    },
    []
  );

  /* 节点行的复制 / 测速反馈统一交给顶部 Toast（行内气泡会被列表滚动带走） */
  const bridgeToast = useToastBridge((s) => s.last);
  const shownSeqRef = useRef(0);
  useEffect(() => {
    if (!bridgeToast || bridgeToast.seq === shownSeqRef.current) return;
    shownSeqRef.current = bridgeToast.seq;
    if (bridgeToast.kind === "error") showErrorToast(bridgeToast.message);
    else showToast(bridgeToast.message);
  }, [bridgeToast, showToast, showErrorToast]);

  const statusLabel = devDisabled
    ? "开发模式已禁用"
    : runtime.busy
    ? runtime.busyText || "处理中…"
    : switching
    ? "切换中…"
    : proxyOn
    ? "运行中 · " + (ROUTE_OPTIONS.find((route) => route.value === routeMode)?.label ?? "")
    : routeMode === "direct"
    ? "直连模式"
    : "代理已停止";

  const testDoneText =
    bestMsRef.current !== null ? ` ${bestMsRef.current}ms` : "完成";

  return (
    <div ref={rootRef} className="proxy-v2 flex h-full min-h-0 flex-col">
      {/* 视图 Tab 行 + 配置档下拉 + 导入入口：窄屏拆两行避免视图 Tab 被压成一条缝 */}
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-2.5 pb-2 md:flex-row md:items-center md:justify-between md:gap-2.5 md:px-5 md:pt-3">
        <div
          ref={tabsRef}
          className="flex min-w-0 w-full md:flex-1 items-center overflow-x-auto scrollbar-hide"
        >
          <LiquidTabPill
            value={view}
            options={NAV.map((item) => ({ value: item.id, label: item.label, icon: item.icon }))}
            onChange={setView}
            ariaLabel="代理中心视图"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Popover
            open={profileMenuOpen}
            onOpenChange={(open) => {
              setProfileMenuOpen(open);
              if (!open) setRenamingId(null);
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                className="px-card flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 text-[12.5px] font-semibold text-ink transition hover:border-line-strong active:scale-[0.98]"
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    proxyOn ? "bg-jade" : "bg-cobalt"
                  )}
                />
                <span className="max-w-[130px] truncate">
                  {profile?.name ?? "未配置"}
                </span>
                <span className="rounded-md bg-wash px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-ink-muted">
                  {profile
                    ? config.nodes.filter(
                        (n) => n.sourceId === "local" || profile.subscriptionIds.includes(n.sourceId)
                      ).length
                    : config.nodes.length}
                </span>
                <ChevronDown
                  size={13}
                  className={cn(
                    "text-faint transition-transform duration-150",
                    profileMenuOpen && "rotate-180"
                  )}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="w-72 overflow-hidden rounded-2xl border-line bg-sheet/95 p-0 shadow-lg backdrop-blur-md"
            >
              <div className="flex items-center justify-between border-b border-line-soft px-3.5 py-2.5">
                <div className="flex items-center gap-1.5">
                  <Layers size={13} className="text-ink-muted" />
                  <span className="text-[12px] font-semibold text-ink">
                    配置档
                  </span>
                  <span className="font-mono text-[11px] text-faint">
                    ({config.profiles.length})
                  </span>
                </div>
                <span className="font-mono text-[11px] text-faint">
                  共 {config.nodes.length} 节点
                </span>
              </div>

              <div className="max-h-56 overflow-y-auto p-1.5">
                {config.profiles.length === 0 ? (
                  <p className="px-2.5 py-4 text-center text-[12px] text-faint">
                    暂无配置档，请先导入订阅
                  </p>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {config.profiles.map((item) => {
                      const on = item.id === config.activeProfileId;
                      const isRenaming = renamingId === item.id;
                      if (isRenaming) {
                        return (
                          <form
                            key={item.id}
                            onSubmit={(event) => {
                              event.preventDefault();
                              void commitProfileRename(item.id);
                            }}
                            className="flex items-center gap-1 rounded-xl bg-wash/70 px-2 py-1"
                          >
                            <Input
                              autoFocus
                              value={renameDraft}
                              onChange={(event) =>
                                setRenameDraft(event.target.value)
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Escape") setRenamingId(null);
                              }}
                              className="h-7 flex-1 border-line bg-sheet px-2 text-[12.5px]"
                              placeholder="配置档名称"
                            />
                            <button
                              type="submit"
                              aria-label="保存名称"
                              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-jade hover:bg-jade-wash"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              aria-label="取消重命名"
                              onClick={() => setRenamingId(null)}
                              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted hover:bg-wash-strong"
                            >
                              <X size={13} />
                            </button>
                          </form>
                        );
                      }
                      return (
                        <div
                          key={item.id}
                          className={cn(
                            "group flex items-center gap-1.5 rounded-xl px-2.5 py-2 transition-colors",
                            on ? "bg-cobalt-wash/60 text-ink" : "hover:bg-wash"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void (async () => {
                                setProfileMenuOpen(false);
                                if (on) return;
                                try {
                                  // 代理在跑时主进程会顺手热重载内核，失败（配置校验不过等）要让人看见
                                  await getProxyWorkbench().setActiveProfile(
                                    item.id
                                  );
                                  await Promise.all([
                                    refreshConfig(),
                                    refresh(),
                                  ]);
                                  showToast(`已切换配置：${item.name}`);
                                } catch (error) {
                                  showErrorToast(error);
                                }
                              })()
                            }
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                          >
                            <span
                              className={cn(
                                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full",
                                on
                                  ? "bg-cobalt text-white"
                                  : "border border-line-strong/60"
                              )}
                            >
                              {on && <Check size={10} strokeWidth={3} />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] font-medium text-ink">
                                {item.name}
                              </p>
                              <p className="truncate text-[11px] text-faint">
                                {item.policyGroups.length} 策略组 ·{" "}
                                {item.customRules.length} 自定义规则
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`重命名 ${item.name}`}
                            title="重命名"
                            onClick={(event) => {
                              event.stopPropagation();
                              setRenamingId(item.id);
                              setRenameDraft(item.name);
                            }}
                            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint opacity-0 transition hover:bg-wash-strong hover:text-ink group-hover:opacity-100"
                          >
                            <Pencil size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-t border-line-soft bg-wash/40 p-2">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setImportOpen(true);
                  }}
                  className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-line bg-sheet text-[12px] font-medium text-ink transition hover:border-line-strong hover:bg-wash"
                >
                  <Download size={13} />
                  导入订阅
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setView("profiles");
                  }}
                  className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-line bg-sheet text-[12px] font-medium text-ink-muted transition hover:border-line-strong hover:bg-wash hover:text-ink"
                >
                  <SlidersHorizontal size={13} />
                  管理配置
                </button>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-xl px-3 text-[12.5px]"
            onClick={() => setImportOpen(true)}
          >
            <Download size={13} />
            导入
          </Button>
        </div>
      </div>

      {/* Master 控制条：电源 + 状态徽章 + 当前节点 + 速率 + 模式 + 全部测速 */}
      <div className="shrink-0 px-5 pb-3">
        <div className="px-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3.5">
            <StatusShimmerPill
              text={statusLabel}
              color={
                runtime.error && !switching && !runtime.busy
                  ? "var(--cf-danger)"
                  : switching || runtime.busy
                  ? "var(--cf-ochre)"
                  : proxyOn
                  ? "var(--cf-jade)"
                  : "var(--cf-faint)"
              }
              busy={switching || runtime.busy || proxyOn}
              disabled={devDisabled || switching || runtime.busy}
              title={devDisabled ? "开发模式已禁用代理，避免影响生产实例" : proxyOn ? "点击停止代理" : "点击启动代理"}
              onClick={() => void togglePower()}
            />
            <button
              type="button"
              data-no-ripple={view === "policies" ? "" : undefined}
              onClick={() => {
                if (view !== "policies") setView("policies");
              }}
              className={cn(
                "-mx-1.5 min-w-0 rounded-lg px-1.5 py-0.5 text-left transition-colors",
                view !== "policies"
                  ? "cursor-pointer"
                  : "cursor-default"
              )}
              title={view !== "policies" ? "点击前往策略组切换节点" : undefined}
            >
              <div className="flex min-w-0 items-center gap-2">
                {selectedRegion && <RegionBadge code={selectedRegion} />}
                <span className="truncate text-[13.5px] font-bold text-ink">
                  {selectedNode
                    ? stripEmoji(selectedNode.name)
                    : proxyOn
                    ? "未选择节点"
                    : "代理未运行"}
                </span>
                {selectedLatency ? (
                  <span
                    className={cn(
                      "px-lat",
                      (selectedLatency.ms ?? 0) <= 120
                        ? "fast"
                        : (selectedLatency.ms ?? 0) <= 240
                        ? "mid"
                        : "slow"
                    )}
                  >
                    {selectedLatency.ms} ms
                  </span>
                ) : (
                  <span className={cn("px-lat")}>-</span>
                )}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <LiquidTabPill
              value={routeMode}
              options={ROUTE_OPTIONS}
              onChange={(mode) => void changeMode(mode)}
              ariaLabel="分流模式"
              className="shrink-0"
            />
            {testingAll ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void cancelLatencyTest()}
                aria-label="停止测速"
                className="shrink-0 gap-1.5"
              >
                <Zap size={13} className="text-cobalt" />
                <span>
                  {testingProgress
                    ? `停止 ${testingProgress.done}/${testingProgress.total}`
                    : testingScope === "group"
                    ? "停止分组测速"
                    : "停止测速"}
                </span>
              </Button>
            ) : (
              <MorphButton
                state={testState}
                idleWidth={96}
                loadingWidth={44}
                doneWidth={116}
                idle={
                  <>
                    <Zap size={14} />
                    <span>全部测速</span>
                  </>
                }
                done={<span>{testDoneText}</span>}
                onClick={() =>
                  void testAllLatency().catch((error) => showErrorToast(error))
                }
                disabled={config.nodes.length === 0}
                ariaLabel="全部测速"
              />
            )}
          </div>
        </div>
      </div>

      {/* 视图本体：外层不套二次滚动与多余内边距，让每个子视图左右边缘与 MasterBar 严格对齐 */}
      <div className="min-h-0 flex-1 overflow-hidden" data-proxy-search>
        <div className="flex h-full min-h-0 flex-col">
          {view === "overview" && <OverviewView />}
          {view === "policies" && <PoliciesView latency={latency} />}
          {view === "activity" && <ActivityView />}
          {view === "rules" && <RulesView />}
          {view === "mitm" && <MitmView />}
          {view === "profiles" && <ProfilesView />}
          {view === "traffic" && <TrafficView />}
          {view === "settings" && <SettingsView />}
        </div>
      </div>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        busy={importBusy}
        onAddSubscription={async (input: {
          url: string;
          name: string;
          format: SubscriptionFormat;
        }) => {
          setImportBusy(true);
          try {
            await getProxyWorkbench().addSubscription({
              url: input.url,
              name: input.name || undefined,
              format: input.format,
            });
            await refreshConfig();
            showToast("订阅已添加");
            return true;
          } catch (error) {
            showErrorToast(error);
            return false;
          } finally {
            setImportBusy(false);
          }
        }}
        onAddNodes={async (links) => {
          setImportBusy(true);
          try {
            await getProxyWorkbench().addNodes(links);
            await refreshConfig();
            showToast("节点已添加");
            return true;
          } catch (error) {
            showErrorToast(error);
            return false;
          } finally {
            setImportBusy(false);
          }
        }}
      />
    </div>
  );
}
