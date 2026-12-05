import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  Copy,
  Cpu,
  Globe,
  Laptop,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { platform, type ProxyRouteMode } from "../../platform";
import { copyText } from "../../utils/clipboard";
import { cn } from "../../lib/utils";
import { Button, FormDialog, ToolShell } from "../ui";
import { confirmAction } from "../ui/ConfirmDialog";
import Tooltip from "../ui/Tooltip";
import { useToast } from "../ui/Toast";
import { Input } from "../ui/shadcn/input";
import { Textarea } from "../ui/shadcn/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/shadcn/tabs";

type Node = { id: string; name: string; uri: string; type: string };
type State = {
  running: boolean;
  coreReady: boolean;
  activeNodeId?: string;
  localPort: number;
  systemProxy: boolean;
  routeMode?: ProxyRouteMode;
  error?: string;
  log?: string;
  nodes: Node[];
};
type Latency = { state: "idle" | "testing" | "ok" | "fail"; ms?: number };
type ViewMode = "grid" | "list";
type ImportTab = "sub" | "manual";

const EMPTY: State = {
  running: false,
  coreReady: false,
  localPort: 7890,
  systemProxy: false,
  routeMode: "rule",
  nodes: [],
};

/*
 * 订阅地址是「更新订阅」快捷按钮唯一的输入来源，主进程不保存它 ——
 * 这里落在 localStorage，下次打开应用还能一键同步，而不是每次重新粘贴。
 */
const SUB_KEY = "devnotes.proxy.subscription";
const SUB_SYNC_KEY = "devnotes.proxy.subscription.syncedAt";

const LEADING_FLAG_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u;
const SUB_INFO_RE =
  /(剩余流量|可用流量|已用流量|套餐到期|到期时间|距离下次重置|重置剩余|最新官网|官网|发布页|网址|客服|expire|traffic|reset)\s*[:：]/i;

/** 节点名里能认出来的地区；认不出来归到「其他」，不猜 */
const REGION_RULES: Array<{ code: string; label: string; match: RegExp }> = [
  { code: "HK", label: "香港", match: /(香港|港区|hong\s*kong|\bhk\b)/i },
  { code: "TW", label: "台湾", match: /(台湾|台北|新北|桃园|taiwan|\btw\b)/i },
  { code: "JP", label: "日本", match: /(日本|东京|大阪|埼玉|japan|\bjp\b)/i },
  { code: "SG", label: "新加坡", match: /(新加坡|狮城|singapore|\bsg\b)/i },
  { code: "KR", label: "韩国", match: /(韩国|首尔|korea|\bkr\b)/i },
  {
    code: "US",
    label: "美国",
    match:
      /(美国|洛杉矶|硅谷|俄亥俄|俄勒冈|西雅图|united\s*states|\bus\b|\busa\b)/i,
  },
  { code: "UK", label: "英国", match: /(英国|伦敦|united\s*kingdom|\buk\b)/i },
  { code: "DE", label: "德国", match: /(德国|法兰克福|germany|\bde\b)/i },
  { code: "MY", label: "马来", match: /(马来|吉隆坡|malaysia|\bmy\b)/i },
  { code: "CA", label: "加拿大", match: /(加拿大|多伦多|canada|\bca\b)/i },
  {
    code: "AU",
    label: "澳洲",
    match: /(澳大利亚|澳洲|悉尼|墨尔本|australia|\bau\b)/i,
  },
  { code: "FR", label: "法国", match: /(法国|巴黎|france|\bfr\b)/i },
  { code: "NL", label: "荷兰", match: /(荷兰|阿姆斯特丹|netherlands|\bnl\b)/i },
  { code: "IN", label: "印度", match: /(印度|孟买|india|\bin\b)/i },
  { code: "RU", label: "俄国", match: /(俄罗斯|莫斯科|russia|\bru\b)/i },
  { code: "TR", label: "土耳其", match: /(土耳其|伊斯坦布尔|turkey|\btr\b)/i },
];

const ROUTE_MODES: Array<{
  id: ProxyRouteMode;
  title: string;
  description: string;
}> = [
  {
    id: "rule",
    title: "规则",
    description: "国内直连，境外流量走当前节点",
  },
  {
    id: "global",
    title: "全局",
    description: "所有系统流量均通过当前节点转发",
  },
  {
    id: "direct",
    title: "直连",
    description: "暂停代理转发，系统网络恢复直连",
  },
];

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function regionOf(name: string): { code: string; label: string } {
  for (const rule of REGION_RULES) {
    if (rule.match.test(name)) return { code: rule.code, label: rule.label };
  }
  return { code: "GL", label: "其他" };
}

function hasLeadingFlag(name: string): boolean {
  return LEADING_FLAG_RE.test(name);
}

/**
 * 机场订阅常把「剩余流量 / 到期时间 / 官网」塞成伪节点放在列表最前面。
 * 把它们识别出来放到套餐卡片里展示，避免污染节点网格。
 */
function parseSubscriptionInfo(name: string): string | null {
  const clean = name.replace(LEADING_FLAG_RE, "").trim();
  if (!SUB_INFO_RE.test(clean)) return null;
  return clean.replace(/\s*[:：]\s*/g, " ");
}

function nodeAddress(uri: string): string {
  try {
    const url = new URL(uri);
    return `${url.hostname}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return uri.replace(/^[^:]+:\/\//, "").split(/[/?#]/)[0];
  }
}

function protocolLabel(type: string): string {
  const normalized = type.toLowerCase();
  if (normalized === "ss") return "SS";
  if (normalized === "socks" || normalized === "socks5") return "SOCKS5";
  if (normalized === "vless") return "VLESS";
  if (normalized === "trojan") return "TROJAN";
  return normalized.toUpperCase();
}

function latencyMeta(latency?: Latency): {
  text: string;
  textTone: string;
  barTone: string;
  level: 0 | 1 | 2 | 3 | 4;
} | null {
  if (!latency || latency.state === "idle") return null;
  if (latency.state === "testing") {
    return {
      text: "测速中",
      textTone: "text-[var(--cf-muted)]",
      barTone: "bg-[#E4E4E7]",
      level: 0,
    };
  }
  if (latency.state === "fail") {
    return {
      text: "超时",
      textTone: "text-rose-600/80",
      barTone: "bg-[#E4E4E7]",
      level: 0,
    };
  }
  const ms = latency.ms ?? 0;
  if (ms <= 120) {
    return {
      text: `${ms} ms`,
      textTone: "text-[#059669]",
      barTone: "bg-emerald-500",
      level: 4,
    };
  }
  if (ms <= 180) {
    return {
      text: `${ms} ms`,
      textTone: "text-[var(--cf-ochre)]",
      barTone: "bg-amber-500",
      level: 3,
    };
  }
  return {
    text: `${ms} ms`,
    textTone: "text-[#E11D48]",
    barTone: ms <= 240 ? "bg-rose-400" : "bg-rose-500",
    level: ms <= 240 ? 2 : 1,
  };
}

function latencySortRank(latency?: Latency): number {
  if (!latency || latency.state === "idle") return 1_000_000;
  if (latency.state === "testing") return 999_999;
  if (latency.state === "fail") return 2_000_000;
  return latency.ms ?? 999_998;
}

function formatSyncedAt(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(
    date.getHours(),
  ).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 从订阅伪节点里抽出「剩余 1018 GB / 共 1200 GB」这种流量句子，没有就不画环 */
function toGb(value: number, unit: string): number {
  if (unit === "TB") return value * 1024;
  if (unit === "MB") return value / 1024;
  if (unit === "KB") return value / 1024 / 1024;
  return value;
}

/** 流量数字单独抽出来画大字；认不出两个量就不编百分比 */
function trafficFromInfo(lines: string[]): {
  label: string;
  leftGb: number | null;
  percent: number | null;
} | null {
  const line = lines.find((item) => /流量|traffic/i.test(item));
  if (!line) return null;
  const numbers = [...line.matchAll(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/gi)].map(
    (match) => ({
      value: Number(match[1]),
      unit: match[2].toUpperCase(),
    }),
  );
  if (numbers.length >= 2) {
    const left = toGb(numbers[0].value, numbers[0].unit);
    const total = toGb(numbers[1].value, numbers[1].unit);
    if (total > 0) {
      return {
        label: line,
        leftGb: left,
        percent: Math.max(0, Math.min(100, (left / total) * 100)),
      };
    }
  }
  if (numbers.length === 1) {
    return {
      label: line,
      leftGb: toGb(numbers[0].value, numbers[0].unit),
      percent: null,
    };
  }
  return { label: line, leftGb: null, percent: null };
}

/** 「20 天后重置 / 到期 2027-08-15」这类句子从伪节点里捞，捞不到就不显示 */
function metaFromInfo(lines: string[]): { reset?: string; expire?: string } {
  const reset = lines.find((item) => /重置|reset/i.test(item));
  const expire = lines.find((item) => /到期|expire/i.test(item));
  return { reset, expire };
}

export default function ProxyPanel() {
  const { showToast, showErrorToast } = useToast();
  const prefersReducedMotion = useReducedMotion();
  const [state, setState] = useState<State>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [testingAll, setTestingAll] = useState(false);
  const [importing, setImporting] = useState(false);
  const [latency, setLatency] = useState<Record<string, Latency>>({});
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("all");
  const [sortOrder, setSortOrder] = useState<"none" | "asc" | "desc">("none");
  const [view, setView] = useState<ViewMode>("grid");
  const [logOpen, setLogOpen] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [portOpen, setPortOpen] = useState(false);
  const [portDraft, setPortDraft] = useState("");
  const [savingPort, setSavingPort] = useState(false);
  const [importTab, setImportTab] = useState<ImportTab>("sub");
  const [links, setLinks] = useState("");
  const [subscription, setSubscription] = useState(() => readStored(SUB_KEY));
  const [syncedAt, setSyncedAt] = useState<number | undefined>(() => {
    const stored = Number(readStored(SUB_SYNC_KEY));
    return Number.isFinite(stored) && stored > 0 ? stored : undefined;
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const matrixRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const linksInputRef = useRef<HTMLTextAreaElement>(null);
  const portInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const next = await platform.proxyClient.getState();
    setState(next);
  }, []);

  useEffect(() => {
    refresh()
      // 读取失败多半是主进程 stderr 整段日志，交给 showErrorToast：单行摘要 + 详情弹窗
      .catch((error) => showErrorToast(error))
      .finally(() => setLoading(false));
  }, [refresh, showErrorToast]);

  const openImport = useCallback((tab: ImportTab) => {
    setImportTab(tab);
    setImportOpen(true);
  }, []);

  // 页面常驻保活（切走只是 display:none），快捷键必须确认当前可见再响应，
  // 否则在写笔记时按 ⌘K 也会弹出代理导入框。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || root.offsetParent === null) return;
      const target = event.target as HTMLElement | null;
      const typing = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable),
      );
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openImport]);

  const { proxyNodes, subscriptionInfo } = useMemo(() => {
    const real: Node[] = [];
    const info: string[] = [];
    for (const node of state.nodes) {
      const parsed = parseSubscriptionInfo(node.name);
      if (parsed) info.push(parsed);
      else real.push(node);
    }
    // 如果全部都是信息节点，保留原样防止界面空掉
    if (real.length === 0 && state.nodes.length > 0) {
      return { proxyNodes: state.nodes, subscriptionInfo: [] as string[] };
    }
    return { proxyNodes: real, subscriptionInfo: info };
  }, [state.nodes]);

  const run = async (action: () => Promise<State>, success: string) => {
    try {
      const next = await action();
      setState(next);
      showToast(success);
      return true;
    } catch (error) {
      showErrorToast(error);
      await refresh().catch(() => undefined);
      return false;
    }
  };

  const routeMode: ProxyRouteMode = state.routeMode ?? "rule";
  const proxyOn = state.running && routeMode !== "direct";

  const toggle = async () => {
    if (loading || switching) return;
    if (!proxyOn && proxyNodes.length === 0) {
      openImport("sub");
      showToast("请先导入节点", "error");
      return;
    }
    setSwitching(true);
    try {
      if (proxyOn) {
        await run(
          () => platform.proxyClient.stop(),
          "代理已停止，系统网络恢复直连",
        );
      } else if (routeMode === "direct") {
        // 直连时核心本来就是停的；开电源等于切回规则并拉起
        await run(async () => {
          await platform.proxyClient.setRouteMode("rule");
          return platform.proxyClient.start();
        }, "已切回规则模式并启动代理");
      } else {
        await run(
          () => platform.proxyClient.start(),
          "代理已启动，系统流量已接入本地代理",
        );
      }
    } finally {
      setSwitching(false);
    }
  };

  const changeMode = async (mode: ProxyRouteMode) => {
    if (mode === routeMode || switching) return;
    if (mode !== "direct" && proxyNodes.length === 0) {
      openImport("sub");
      showToast("请先导入节点", "error");
      return;
    }
    setSwitching(true);
    try {
      const labels: Record<ProxyRouteMode, string> = {
        rule: "已切换为规则模式",
        global: "已切换为全局模式",
        direct: "已切换为直连，代理核心已停止",
      };
      await run(
        () => platform.proxyClient.setRouteMode(mode),
        proxyOn || mode === "direct"
          ? labels[mode]
          : `${labels[mode]}，下次启动生效`,
      );
    } finally {
      setSwitching(false);
    }
  };

  const selectNode = async (node: Node) => {
    if (node.id === state.activeNodeId || switching) return;
    // 先把选中态画出来：热切换只是一次本机 HTTP，不该等它回来才动界面。
    // 失败再刷回主进程的真实状态，避免界面停在一个没生效的节点上。
    const previousId = state.activeNodeId;
    setState((current) => ({ ...current, activeNodeId: node.id }));
    try {
      const next = await platform.proxyClient.selectNode(node.id);
      setState(next);
    } catch (error) {
      setState((current) => ({ ...current, activeNodeId: previousId }));
      showErrorToast(error);
      await refresh().catch(() => undefined);
    }
  };

  const testOne = async (node: Node) => {
    setLatency((current) => ({ ...current, [node.id]: { state: "testing" } }));
    try {
      const result = await platform.proxyClient.testLatency(node.id);
      setLatency((current) => ({
        ...current,
        [node.id]: result.ok
          ? { state: "ok", ms: result.ms }
          : { state: "fail" },
      }));
    } catch {
      setLatency((current) => ({ ...current, [node.id]: { state: "fail" } }));
    }
  };

  const testAll = async () => {
    if (!proxyNodes.length || testingAll) return;
    setTestingAll(true);
    setLatency((current) => {
      const next = { ...current };
      for (const node of proxyNodes) next[node.id] = { state: "testing" };
      return next;
    });
    await Promise.all(
      proxyNodes.map(async (node) => {
        try {
          const result = await platform.proxyClient.testLatency(node.id);
          setLatency((current) => ({
            ...current,
            [node.id]: result.ok
              ? { state: "ok", ms: result.ms }
              : { state: "fail" },
          }));
        } catch {
          setLatency((current) => ({
            ...current,
            [node.id]: { state: "fail" },
          }));
        }
      }),
    );
    setTestingAll(false);
    showToast("全部节点测速完成");
  };

  const syncSubscription = async (fromDialog = false) => {
    const url = subscription.trim();
    if (!url) {
      openImport("sub");
      showToast("请先填写订阅地址", "error");
      return false;
    }
    setImporting(true);
    const ok = await run(
      () => platform.proxyClient.importSubscription(url),
      "订阅已同步更新",
    );
    setImporting(false);
    if (ok) {
      const now = Date.now();
      setSyncedAt(now);
      try {
        localStorage.setItem(SUB_SYNC_KEY, String(now));
      } catch {
        // 无痕模式等场景写不进去，不影响订阅已经导入
      }
      if (fromDialog) setImportOpen(false);
    }
    return ok;
  };

  const addLinks = async () => {
    if (!links.trim()) return;
    setImporting(true);
    const ok = await run(
      () => platform.proxyClient.addNodes(links),
      "节点已添加",
    );
    setImporting(false);
    if (ok) {
      setLinks("");
      setImportOpen(false);
    }
  };

  const deleteNode = async (node: Node) => {
    const confirmed = await confirmAction({
      title: "删除节点",
      description: `确定删除「${node.name}」吗？如果它正在使用，代理会先停止。`,
      confirmText: "删除",
      danger: true,
    });
    if (!confirmed) return;
    await run(() => platform.proxyClient.removeNode(node.id), "节点已删除");
  };

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    showToast(ok ? `${label}已复制` : "复制失败", ok ? "default" : "error");
  };

  const copyTerminal = async () => {
    const port = state.localPort;
    const text = `export https_proxy=http://127.0.0.1:${port} http_proxy=http://127.0.0.1:${port} all_proxy=socks5://127.0.0.1:${port}`;
    const ok = await copyText(text);
    showToast(
      ok ? `已复制终端代理命令（HTTP / SOCKS5 :${port}）` : "复制失败",
      ok ? "default" : "error",
    );
  };

  const copyEndpoint = async () => {
    const text = `127.0.0.1:${state.localPort}`;
    const ok = await copyText(text);
    showToast(
      ok ? `已复制本地代理端口 ${text}` : "复制失败",
      ok ? "default" : "error",
    );
  };

  /*
   * 追光只写进鼠标正下方那一张卡。
   * 直接改 CSS 变量，不进 React state，划过几十张节点也不会重渲染。
   */
  const handleGridPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(
        ".proxy-node-card",
      );
      if (!card || !gridRef.current?.contains(card)) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--spot-x", `${event.clientX - rect.left}px`);
      card.style.setProperty("--spot-y", `${event.clientY - rect.top}px`);
    },
    [],
  );

  const openPortDialog = () => {
    setPortDraft(String(state.localPort));
    setPortOpen(true);
  };

  const savePort = async () => {
    const next = Number(portDraft.trim());
    if (!Number.isInteger(next) || next < 1024 || next > 65535) {
      showToast("端口需要是 1024~65535 之间的整数", "error");
      return;
    }
    if (next === state.localPort) {
      setPortOpen(false);
      return;
    }
    setSavingPort(true);
    try {
      const result = await platform.proxyClient.setLocalPort(next);
      setState(result);
      setPortOpen(false);
      showToast(
        state.running
          ? `本地端口已改为 ${next}，代理已重启`
          : `本地端口已改为 ${next}，下次启动代理生效`,
      );
    } catch (error) {
      showErrorToast(error);
    } finally {
      setSavingPort(false);
    }
  };

  const activeNode = useMemo(
    () =>
      proxyNodes.find((node) => node.id === state.activeNodeId) ??
      state.nodes.find((node) => node.id === state.activeNodeId) ??
      proxyNodes[0],
    [proxyNodes, state.nodes, state.activeNodeId],
  );

  const regionOptions = useMemo(() => {
    const map = new Map<
      string,
      { code: string; label: string; count: number }
    >();
    for (const node of proxyNodes) {
      const info = regionOf(node.name);
      const entry = map.get(info.code) ?? { ...info, count: 0 };
      entry.count += 1;
      map.set(info.code, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [proxyNodes]);

  useEffect(() => {
    if (
      region !== "all" &&
      !regionOptions.some((item) => item.code === region)
    ) {
      setRegion("all");
    }
  }, [region, regionOptions]);

  const testedSummary = useMemo(() => {
    let ok = 0;
    for (const node of proxyNodes) {
      if (latency[node.id]?.state === "ok") ok += 1;
    }
    return ok;
  }, [proxyNodes, latency]);

  const filteredNodes = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const matched = proxyNodes.filter((node) => {
      const matchRegion =
        region === "all" || regionOf(node.name).code === region;
      if (!matchRegion) return false;
      if (!keyword) return true;
      return (
        node.name.toLowerCase().includes(keyword) ||
        node.type.toLowerCase().includes(keyword) ||
        regionOf(node.name).code.toLowerCase().includes(keyword) ||
        nodeAddress(node.uri).toLowerCase().includes(keyword)
      );
    });
    if (sortOrder === "none") return matched;
    const ranked = [...matched].sort(
      (a, b) => latencySortRank(latency[a.id]) - latencySortRank(latency[b.id]),
    );
    return sortOrder === "asc" ? ranked : ranked.reverse();
  }, [proxyNodes, query, region, sortOrder, latency]);

  const activeLatency = activeNode ? latency[activeNode.id] : undefined;
  const activeLatencyMeta = latencyMeta(activeLatency);
  const beamActive = proxyOn && !prefersReducedMotion;
  const traffic = trafficFromInfo(subscriptionInfo);
  const subMeta = metaFromInfo(subscriptionInfo);
  const modeCopy = ROUTE_MODES.find((item) => item.id === routeMode)!;
  const modeIndex = ROUTE_MODES.findIndex((item) => item.id === routeMode);

  /*
   * 链路条上的出口节点点一下，滚到对应卡片并闪一下蓝圈。
   * 当前筛选把它藏起来时先清掉筛选，等下一帧卡片挂上再滚。
   */
  const scrollToActive = () => {
    if (!activeNode) return;
    const visible = filteredNodes.some((node) => node.id === activeNode.id);
    if (!visible) {
      setRegion("all");
      setQuery("");
    }
    const id = activeNode.id;
    window.setTimeout(() => {
      const card = matrixRef.current?.querySelector<HTMLElement>(
        `[data-node-id="${id}"]`,
      );
      card?.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        block: "center",
      });
      if (!prefersReducedMotion) {
        setFlashId(id);
        window.setTimeout(() => setFlashId(null), 850);
      }
    }, visible ? 0 : 40);
  };

  const statusText = loading
    ? "读取中…"
    : proxyOn
      ? `运行中 · 127.0.0.1:${state.localPort}`
      : routeMode === "direct"
        ? `直连 · :${state.localPort}`
        : `已停止 · :${state.localPort}`;

  return (
    <div ref={rootRef} className="h-full min-h-0">
      <ToolShell
        icon={Globe}
        iconTone={proxyOn ? "brand" : "muted"}
        title="代理控制台"
        badge={
          <button
            type="button"
            onClick={() => void copyTerminal()}
            title="点击复制终端代理命令"
            className={cn(
              "inline-flex h-6 max-w-full shrink cursor-pointer items-center gap-1.5 rounded-full border px-2.5 font-mono text-[11px] tabular-nums transition-colors",
              proxyOn
                ? "border-emerald-500/20 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100/80"
                : "border-black/5 bg-[#F4F4F5] text-[var(--cf-muted)] hover:bg-[#E4E4E7]",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                loading
                  ? "bg-amber-500"
                  : proxyOn
                    ? "animate-pulse bg-emerald-500"
                    : "bg-[#A1A1AA]",
              )}
            />
            <span className="truncate">{statusText}</span>
          </button>
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyTerminal()}
              className="hidden h-7 px-2.5 text-[11.5px] font-medium sm:inline-flex"
            >
              <Terminal size={13} />
              复制终端代理
            </Button>
            <span className="hidden h-7 items-center rounded-lg border border-black/6 bg-[#FAFAFA] px-2 font-mono text-[11px] text-[var(--cf-muted)] md:inline-flex">
              sing-box
            </span>
            <Tooltip content="核心与订阅设置">
              <Button
                variant="outline"
                size="sm"
                aria-label="核心与订阅设置"
                onClick={openPortDialog}
                className="h-7 w-7 px-0"
              >
                <SlidersHorizontal size={13} />
              </Button>
            </Tooltip>
          </>
        }
        scroll={false}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] lg:flex-row">
          {/* ============ 左侧控制柱：电源核心、分流滑块、订阅 ============ */}
          <aside className="flex w-full shrink-0 flex-col justify-between gap-4 overflow-y-auto border-b border-black/6 bg-[#FAFAFA] p-4 lg:w-[296px] lg:border-r lg:border-b-0">
            <div className="flex flex-col gap-4">
              <section
                aria-label="代理开关"
                className="relative flex flex-col items-center overflow-hidden rounded-2xl border border-black/6 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute -top-12 left-1/2 h-32 w-56 -translate-x-1/2 rounded-full blur-2xl transition-all duration-700",
                    proxyOn
                      ? "h-36 w-60 bg-gradient-to-r from-emerald-400/20 via-blue-400/15 to-emerald-300/20"
                      : "bg-[#D4D4D8]/25",
                  )}
                />
                <div className="relative mt-2 mb-1 flex items-center justify-center">
                  <div
                    className={cn(
                      "flex h-[108px] w-[108px] items-center justify-center rounded-full border border-dashed transition-colors duration-500",
                      proxyOn ? "border-emerald-500/30" : "border-[#E4E4E7]",
                    )}
                  >
                    <div
                      className={cn(
                        "relative flex h-[90px] w-[90px] items-center justify-center rounded-full border transition-colors duration-500",
                        proxyOn
                          ? "border-emerald-500/25 bg-emerald-50/40"
                          : "border-[#E4E4E7]/70 bg-[#FAFAFA]/60",
                      )}
                    >
                      {proxyOn && !prefersReducedMotion && (
                        <span
                          aria-hidden
                          className="proxy-core-pulse pointer-events-none absolute inset-0 rounded-full border-2 border-[var(--cf-jade)]/45"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void toggle()}
                        disabled={loading || switching}
                        aria-pressed={proxyOn}
                        aria-label={proxyOn ? "停止系统代理" : "启动系统代理"}
                        className={cn(
                          "relative z-10 flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-full transition-all duration-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60",
                          proxyOn
                            ? "border border-emerald-500/40 bg-gradient-to-b from-[#3F3F46] to-[#111113] text-emerald-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_26px_-4px_rgba(16,185,129,0.35),0_4px_10px_-2px_rgba(24,24,27,0.25)] hover:text-emerald-300"
                            : "border border-black/8 bg-gradient-to-b from-white to-[#F4F4F5] text-[#A1A1AA] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_12px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.05)] hover:text-[#3F3F46]",
                        )}
                      >
                        {switching ? (
                          <Loader2 size={26} className="animate-spin" />
                        ) : (
                          <Power size={26} strokeWidth={1.9} />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="relative z-10 mt-3.5 text-center">
                  <div className="flex items-center justify-center gap-1.5">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full transition-colors",
                        proxyOn
                          ? "animate-pulse bg-emerald-500"
                          : "bg-[#D4D4D8]",
                      )}
                    />
                    <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[#18181B]">
                      {loading
                        ? "正在读取状态"
                        : proxyOn
                          ? "系统代理运行中"
                          : routeMode === "direct"
                            ? "直连模式"
                            : "系统代理已关闭"}
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-[#A1A1AA] tabular-nums">
                    {proxyOn
                      ? `已接管系统流量 · 端口 ${state.localPort}`
                      : proxyNodes.length === 0
                        ? "先导入订阅或节点，再开启代理"
                        : "点击启动内置 sing-box 核心"}
                  </p>
                </div>
              </section>

              <section aria-label="路由分流模式" className="px-0.5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[#3F3F46]">
                    路由分流
                  </span>
                  <span className="rounded bg-[#E4E4E7]/60 px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--cf-muted)]">
                    sing-box
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="分流模式"
                  className="relative grid grid-cols-3 rounded-xl border border-black/4 bg-[#EFEFF1] p-1 text-[12px] font-medium"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-[9px] border border-black/5 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06),0_1px_1px_rgba(0,0,0,0.03)]",
                      !prefersReducedMotion &&
                        "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
                    )}
                    style={{ transform: `translateX(${modeIndex * 100}%)` }}
                  />
                  {ROUTE_MODES.map((mode) => {
                    const selected = routeMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={switching}
                        onClick={() => void changeMode(mode.id)}
                        className={cn(
                          "relative z-10 cursor-pointer py-1.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                          selected
                            ? "font-semibold text-[#18181B]"
                            : "font-medium text-[var(--cf-muted)] hover:text-[#3F3F46]",
                        )}
                      >
                        {mode.title}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 px-1 text-[11.5px] leading-snug text-[var(--cf-muted)]">
                  {modeCopy.description}
                </p>
              </section>
            </div>

            <SubscriptionCard
              info={subscriptionInfo}
              traffic={traffic}
              resetLabel={subMeta.reset}
              expireLabel={subMeta.expire}
              nodeCount={proxyNodes.length}
              tested={testedSummary}
              syncedAt={syncedAt}
              importing={importing}
              onSync={() => void syncSubscription()}
              onImport={() => openImport("manual")}
            />

            {state.error && (
              <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] text-rose-700">
                <div className="flex min-w-0 items-start gap-1.5">
                  <AlertCircle size={13} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-all leading-relaxed">
                    {state.error}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void copy(state.error ?? "", "错误信息")}
                  className="shrink-0 cursor-pointer rounded-md border border-rose-200 bg-white px-1.5 py-0.5 text-[11px] font-medium"
                >
                  复制
                </button>
              </div>
            )}
          </aside>

          {/* ============ 右侧：当前链路 + 节点矩阵 ============ */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
            <div className="shrink-0 border-b border-black/5 px-5 pt-4 pb-3">
              <ActiveTunnel
                running={proxyOn}
                direct={routeMode === "direct"}
                animated={beamActive}
                port={state.localPort}
                node={activeNode}
                latency={activeLatencyMeta}
                coreReady={state.coreReady}
                loading={loading}
                modeLabel={
                  routeMode === "global"
                    ? "全局转发中"
                    : routeMode === "direct"
                      ? "直连旁路"
                      : "规则分流中"
                }
                onCopyPort={() => void copyEndpoint()}
                onLocate={scrollToActive}
              />
              {state.log && (
                <button
                  type="button"
                  onClick={() => setLogOpen(true)}
                  className="mt-2 inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-medium text-[var(--cf-muted)] hover:text-[#18181B]"
                >
                  <Terminal size={12} />
                  内核日志
                </button>
              )}
            </div>

            <div className="flex shrink-0 flex-col gap-2.5 border-b border-black/4 bg-white px-5 py-3">
              <div
                role="toolbar"
                aria-label="节点筛选"
                className="flex flex-wrap items-center gap-2"
              >
                <div className="flex h-8 min-w-[180px] flex-1 items-center gap-2 rounded-lg border border-transparent bg-[#F4F4F5] px-2.5 transition-all focus-within:border-black/12 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#18181B]/10">
                  <Search size={14} className="shrink-0 text-[#A1A1AA]" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索名称、地区或协议..."
                    aria-label="搜索代理节点"
                    className="w-full bg-transparent text-[12.5px] text-[#27272A] placeholder:text-[#A1A1AA] focus:outline-none"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                      aria-label="清空搜索"
                      className="flex h-4.5 w-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#E4E4E7] text-[#52525B] hover:text-[#18181B]"
                    >
                      <X size={10} />
                    </button>
                  ) : (
                    <kbd className="shrink-0 rounded border border-black/6 bg-white px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#A1A1AA]">
                      /
                    </kbd>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void testAll()}
                  disabled={testingAll || proxyNodes.length === 0}
                  className="h-8 shrink-0 px-3 text-[12px] font-medium shadow-[0_1px_1px_rgba(0,0,0,0.02)]"
                >
                  {testingAll ? (
                    <Loader2 size={14} className="animate-spin text-[var(--cf-accent)]" />
                  ) : (
                    <Zap size={14} />
                  )}
                  一键测速
                </Button>
                <button
                  type="button"
                  aria-label="按延迟排序"
                  aria-pressed={sortOrder !== "none"}
                  onClick={() =>
                    setSortOrder((value) =>
                      value === "none" ? "asc" : value === "asc" ? "desc" : "none",
                    )
                  }
                  className={cn(
                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                    sortOrder !== "none"
                      ? "border-[#2563EB]/25 bg-[var(--cf-accent-wash)] text-[#1D4ED8]"
                      : "border-black/9 bg-white text-[#52525B] shadow-[0_1px_1px_rgba(0,0,0,0.02)] hover:bg-[#FAFAFA]",
                  )}
                >
                  <ArrowUpDown size={14} />
                  {sortOrder === "asc"
                    ? "延迟升序"
                    : sortOrder === "desc"
                      ? "延迟降序"
                      : "延迟排序"}
                </button>
                <div
                  className="flex h-8 shrink-0 items-center rounded-lg border border-black/4 bg-[#F4F4F5] p-0.5"
                  role="group"
                  aria-label="切换节点视图"
                >
                  <button
                    type="button"
                    onClick={() => setView("grid")}
                    aria-pressed={view === "grid"}
                    aria-label="双列网格视图"
                    className={cn(
                      "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-all",
                      view === "grid"
                        ? "bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-[#A1A1AA] hover:text-[#3F3F46]",
                    )}
                  >
                    <LayoutGrid size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setView("list")}
                    aria-pressed={view === "list"}
                    aria-label="紧凑列表视图"
                    className={cn(
                      "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-all",
                      view === "list"
                        ? "bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-[#A1A1AA] hover:text-[#3F3F46]",
                    )}
                  >
                    <ListIcon size={14} />
                  </button>
                </div>
              </div>
              <div
                className="scrollbar-hide flex items-center gap-1 overflow-x-auto"
                role="group"
                aria-label="按地区筛选节点"
              >
                {(
                  [
                    { code: "all", label: "全部", count: proxyNodes.length },
                    ...regionOptions,
                  ] as Array<{ code: string; label: string; count: number }>
                ).map((item) => {
                  const selected = region === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => setRegion(item.code)}
                      aria-pressed={selected}
                      className={cn(
                        "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors",
                        selected
                          ? "bg-[#18181B] text-white shadow-sm"
                          : "bg-transparent text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B]",
                      )}
                    >
                      <span>{item.label}</span>
                      <span
                        className={cn(
                          "font-mono text-[10.5px] tabular-nums",
                          selected ? "text-[#A1A1AA]" : "text-[#A1A1AA]",
                        )}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              ref={matrixRef}
              className="min-h-0 flex-1 overflow-y-auto bg-[#FAFAFA]/70 px-5 py-4"
            >
              {filteredNodes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-black/6 bg-[#F4F4F5] text-[#A1A1AA]">
                    {proxyNodes.length === 0 ? (
                      <Globe size={18} />
                    ) : (
                      <Search size={18} />
                    )}
                  </span>
                  <p className="text-[13px] font-medium text-[#52525B]">
                    {proxyNodes.length === 0
                      ? "还没有代理节点"
                      : "未找到匹配的节点"}
                  </p>
                  <p className="mt-1 text-[11.5px] text-[#A1A1AA]">
                    {proxyNodes.length === 0
                      ? "导入订阅链接，或直接粘贴节点分享链接"
                      : "尝试更换关键词或清除地区筛选条件"}
                  </p>
                  {proxyNodes.length === 0 ? (
                    <Button
                      size="sm"
                      className="mt-4"
                      onClick={() => openImport("manual")}
                    >
                      <Plus size={13} />
                      导入节点
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      onClick={() => {
                        setRegion("all");
                        setQuery("");
                      }}
                    >
                      重置筛选
                    </Button>
                  )}
                </div>
              ) : (
                <div
                  ref={gridRef}
                  onPointerMove={handleGridPointerMove}
                  className={cn(
                    view === "grid"
                      ? "grid grid-cols-1 gap-2.5 md:grid-cols-2"
                      : "flex flex-col gap-1.5",
                  )}
                >
                  {filteredNodes.map((node) => (
                    <NodeCard
                      key={node.id}
                      node={node}
                      compact={view === "list"}
                      active={node.id === state.activeNodeId}
                      flashing={flashId === node.id}
                      latency={latency[node.id]}
                      onSelect={() => void selectNode(node)}
                      onTest={() => void testOne(node)}
                      onCopy={() => void copy(node.uri, "节点链接")}
                      onDelete={() => void deleteNode(node)}
                    />
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </ToolShell>

      <FormDialog
        open={logOpen}
        onOpenChange={setLogOpen}
        title="内核日志"
        description="sing-box 最近一次启动或报错时写到的输出，方便排查内核起不来的原因。"
        icon={
          <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--cf-line)] bg-[rgba(255,255,255,0.7)] text-[var(--cf-ink)]">
            <Terminal size={13} />
          </span>
        }
        footer={
          <Button
            size="sm"
            onClick={() => void copy(state.log ?? "", "内核日志")}
            disabled={!state.log}
          >
            <Copy size={13} />
            复制日志
          </Button>
        }
      >
        <pre className="mt-3.5 mb-2 max-h-[min(360px,calc(100vh-16rem))] overflow-y-auto overscroll-contain rounded-lg border border-[var(--cf-line)] bg-[rgba(255,255,255,0.7)] px-3 py-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-[var(--cf-muted)]">
          {state.log || "暂无内核日志"}
        </pre>
      </FormDialog>

      <FormDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        title="导入代理节点"
        description="订阅地址会保存在本机，下次可直接点左侧「更新订阅」。"
        icon={
          <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--cf-line)] bg-[rgba(255,255,255,0.7)] text-[var(--cf-ink)]">
            <Plus size={13} />
          </span>
        }
        initialFocusRef={importTab === "sub" ? subInputRef : linksInputRef}
        footer={
          importTab === "sub" ? (
            <Button
              size="sm"
              onClick={() => void syncSubscription(true)}
              disabled={importing || !subscription.trim()}
            >
              {importing ? (
                <Loader2 className="animate-spin" />
              ) : (
                <RefreshCw size={13} />
              )}
              同步更新
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => void addLinks()}
              disabled={importing || !links.trim()}
            >
              {importing ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Plus size={13} />
              )}
              添加节点
            </Button>
          )
        }
      >
        <div className="mt-3.5 mb-2">
          <Tabs
            value={importTab}
            onValueChange={(value) => setImportTab(value as ImportTab)}
          >
            <TabsList className="mb-3 grid h-8 w-full grid-cols-2 items-stretch rounded-lg border border-[var(--cf-line)] bg-[var(--cf-wash)] p-0.5">
              <TabsTrigger
                value="sub"
                className="rounded-md text-[12px] font-medium text-[var(--cf-muted)] transition data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:text-[var(--cf-ink)] data-[state=active]:shadow-2xs"
              >
                订阅链接
              </TabsTrigger>
              <TabsTrigger
                value="manual"
                className="rounded-md text-[12px] font-medium text-[var(--cf-muted)] transition data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:text-[var(--cf-ink)] data-[state=active]:shadow-2xs"
              >
                手动粘贴
              </TabsTrigger>
            </TabsList>

            <TabsContent value="sub" className="mt-0 space-y-2">
              <label
                htmlFor="proxy-sub-url"
                className="block text-[12px] font-medium text-[var(--cf-ink)]"
              >
                订阅地址
              </label>
              <Input
                id="proxy-sub-url"
                ref={subInputRef}
                value={subscription}
                onChange={(event) => {
                  const value = event.target.value;
                  setSubscription(value);
                  try {
                    localStorage.setItem(SUB_KEY, value);
                  } catch {
                    // 写不进去也不阻断输入，只是下次要重新填
                  }
                }}
                placeholder="https://example.com/subscription"
                aria-describedby="proxy-sub-meta"
                className="font-mono text-[12px]"
              />
              <div
                id="proxy-sub-meta"
                className="flex items-center justify-between font-mono text-[11px] text-[var(--cf-muted)]"
              >
                <span>
                  {syncedAt
                    ? `上次同步 ${formatSyncedAt(syncedAt)}`
                    : "尚未同步过订阅"}
                </span>
                <span>当前 {proxyNodes.length} 个节点</span>
              </div>
            </TabsContent>

            <TabsContent value="manual" className="mt-0 space-y-2">
              <label
                htmlFor="proxy-manual-links"
                className="block text-[12px] font-medium text-[var(--cf-ink)]"
              >
                节点分享链接
              </label>
              <Textarea
                id="proxy-manual-links"
                ref={linksInputRef}
                rows={5}
                value={links}
                onChange={(event) => setLinks(event.target.value)}
                aria-describedby="proxy-manual-hint"
                placeholder={`vless://uuid@us1.example.com:443#美国 俄亥俄 01
trojan://password@hk1.example.com:443#香港 IPLC 01
ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@jp1.example.com:8388#日本 东京 01`}
                className="min-h-28 resize-none font-mono text-[12px] leading-relaxed"
              />
              <p
                id="proxy-manual-hint"
                className="text-[11px] leading-relaxed text-[var(--cf-muted)]"
              >
                每行一个链接，支持
                socks5://、http://、ss://、trojan://、vless://。
              </p>
            </TabsContent>
          </Tabs>
        </div>
      </FormDialog>

      <FormDialog
        open={portOpen}
        onOpenChange={setPortOpen}
        title="本地代理端口"
        description="SOCKS5 和 HTTP 共用这一个端口。修改后如果代理正在运行，会自动重启核心。"
        icon={
          <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--cf-line)] bg-[rgba(255,255,255,0.7)] text-[var(--cf-ink)]">
            <SlidersHorizontal size={13} />
          </span>
        }
        initialFocusRef={portInputRef}
        cancelText="取消"
        footer={
          <Button
            size="sm"
            onClick={() => void savePort()}
            disabled={savingPort}
          >
            {savingPort ? <Loader2 className="animate-spin" /> : null}
            保存
          </Button>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void savePort();
          }}
          className="mt-3.5 mb-2 space-y-2.5"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="proxy-local-port"
              className="block text-[12px] font-medium text-[var(--cf-ink)]"
            >
              端口号
            </label>
            <Input
              id="proxy-local-port"
              ref={portInputRef}
              inputMode="numeric"
              value={portDraft}
              onChange={(event) =>
                setPortDraft(
                  event.target.value.replace(/[^0-9]/g, "").slice(0, 5),
                )
              }
              aria-describedby="proxy-port-hint"
              placeholder="7890"
              className="font-mono text-[12.5px]"
            />
          </div>
          <p
            id="proxy-port-hint"
            className="text-[11px] leading-relaxed text-[var(--cf-muted)]"
          >
            可用范围 1024~65535。默认
            7890；若被其他代理工具占用，可切换为下方常用端口。
          </p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="mr-0.5 text-[11px] text-[var(--cf-muted)]">常用端口</span>
            {[7890, 7891, 1080, 20171].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setPortDraft(String(preset))}
                className={cn(
                  "h-6 cursor-pointer rounded-md border px-2 font-mono text-[11px] transition-colors",
                  portDraft === String(preset)
                    ? "border-[var(--cf-accent)] bg-[var(--cf-accent)] text-white"
                    : "border-[var(--cf-line)] bg-white text-[var(--cf-muted)] hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)]",
                )}
              >
                {preset}
              </button>
            ))}
          </div>
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      </FormDialog>
    </div>
  );
}

function SubscriptionCard({
  info,
  traffic,
  resetLabel,
  expireLabel,
  nodeCount,
  tested,
  syncedAt,
  importing,
  onSync,
  onImport,
}: {
  info: string[];
  traffic: { label: string; leftGb: number | null; percent: number | null } | null;
  resetLabel?: string;
  expireLabel?: string;
  nodeCount: number;
  tested: number;
  syncedAt?: number;
  importing: boolean;
  onSync: () => void;
  onImport: () => void;
}) {
  const percent = traffic?.percent;
  const left =
    traffic?.leftGb != null
      ? traffic.leftGb >= 100
        ? traffic.leftGb.toFixed(2)
        : traffic.leftGb.toFixed(1)
      : null;
  return (
    <section
      aria-label="订阅流量"
      className="rounded-2xl border border-black/6 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
    >
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-[#52525B]">订阅流量</span>
        {resetLabel ? (
          <span className="rounded-full bg-[#F4F4F5] px-2 py-0.5 text-[10.5px] font-medium text-[#52525B] tabular-nums">
            {resetLabel}
          </span>
        ) : (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[10.5px] font-medium",
              nodeCount > 0
                ? "bg-emerald-50 text-emerald-700"
                : "bg-[#F4F4F5] text-[var(--cf-muted)]",
            )}
          >
            {nodeCount > 0 ? "已导入" : "未导入"}
          </span>
        )}
      </div>

      {left ? (
        <div className="mt-2.5 flex items-baseline justify-between">
          <div className="flex items-baseline">
            <span className="font-mono text-[22px] leading-none font-semibold tracking-tight text-[#18181B] tabular-nums">
              {left}
            </span>
            <span className="ml-1 font-mono text-[11.5px] text-[#A1A1AA]">GB</span>
          </div>
          {percent != null && (
            <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
              剩余 {Math.round(percent)}%
            </span>
          )}
        </div>
      ) : info.length > 0 ? (
        <div className="mt-2.5 space-y-1">
          {info.slice(0, 2).map((line) => (
            <p key={line} className="truncate text-[12px] text-[#52525B]">
              {line}
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-2.5 text-[12px] text-[#A1A1AA]">
          {syncedAt
            ? `上次同步 ${formatSyncedAt(syncedAt)}`
            : "导入订阅后，这里显示剩余流量"}
        </p>
      )}

      <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-[#F4F4F5]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[var(--cf-ink-2)] to-[var(--cf-accent)] transition-all duration-500"
          style={{ width: `${percent ?? 0}%` }}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-black/5 pt-3 font-mono text-[11px] text-[var(--cf-muted)] tabular-nums">
        <div className="truncate">
          {expireLabel ?? (syncedAt ? formatSyncedAt(syncedAt) : "尚未同步")}
        </div>
        <div className="flex items-center justify-end gap-1.5">
          <span
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              tested > 0 ? "bg-emerald-500" : "bg-[#D4D4D8]",
            )}
          />
          <span className="font-medium text-[#3F3F46]">
            {tested} / {nodeCount} 可达
          </span>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onSync}
          disabled={importing}
          className="h-8 text-[12px] font-medium shadow-[0_1px_1px_rgba(0,0,0,0.02)]"
        >
          <RefreshCw
            size={14}
            className={importing ? "animate-spin text-[var(--cf-accent)]" : undefined}
          />
          更新订阅
        </Button>
        <Button
          size="sm"
          onClick={onImport}
          className="h-8 bg-[#18181B] text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(0,0,0,0.12)] hover:bg-[#27272A]"
        >
          <Plus size={14} />
          导入节点
        </Button>
      </div>
    </section>
  );
}

function ActiveTunnel({
  running,
  direct,
  animated,
  port,
  node,
  latency,
  coreReady,
  loading,
  modeLabel,
  onCopyPort,
  onLocate,
}: {
  running: boolean;
  direct: boolean;
  animated: boolean;
  port: number;
  node?: Node;
  latency: ReturnType<typeof latencyMeta>;
  coreReady: boolean;
  loading: boolean;
  modeLabel: string;
  onCopyPort: () => void;
  onLocate: () => void;
}) {
  const region = node ? regionOf(node.name) : null;
  const coreLive = running && !direct;
  return (
    <div className="proxy-route-grid flex items-center justify-between gap-3 overflow-x-auto rounded-xl border border-black/6 bg-[#FAFAFA] px-4 py-2.5 scrollbar-hide">
      <span className="shrink-0 text-[11px] font-medium tracking-wide text-[#A1A1AA]">
        当前链路
      </span>
      <div className="flex min-w-110 flex-1 items-center justify-between gap-2">
        <button
          type="button"
          onClick={onCopyPort}
          title="点击复制本地端口"
          className="group flex shrink-0 w-40 cursor-pointer items-center gap-2 rounded-lg border border-black/6 bg-white/90 px-2.5 py-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-all hover:bg-white"
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#F4F4F5] text-[var(--cf-muted)] transition-colors group-hover:text-[#27272A]">
            <Laptop size={14} />
          </span>
          <span className="text-left leading-tight">
            <span className="block text-[11.5px] font-medium text-[#27272A]">本机</span>
            <span className="block font-mono text-[10px] text-[#A1A1AA] tabular-nums">
              :{port}
            </span>
          </span>
        </button>

        <TunnelLine active={animated || (running && direct)} tone="#2563EB" />

        <div className="flex shrink-0 w-40 items-center gap-2 rounded-lg border border-black/6 bg-white/90 px-2.5 py-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#F4F4F5] text-[#52525B]">
            <Cpu size={14} />
          </span>
          <span className="text-left leading-tight">
            <span className="flex items-center gap-1.5">
              <span className="font-mono text-[11.5px] font-medium text-[#27272A]">
                sing-box
              </span>
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full transition-colors",
                  coreLive
                    ? "animate-pulse bg-emerald-500"
                    : running && direct
                      ? "bg-amber-500"
                      : "bg-[#D4D4D8]",
                )}
              />
            </span>
            <span className="block text-[10px] text-[#A1A1AA]">
              {loading
                ? "读取中"
                : !coreReady
                  ? "首次启动下载"
                  : running
                    ? modeLabel
                    : "已就绪"}
            </span>
          </span>
        </div>

        <TunnelLine active={coreLive && animated} tone="#10B981" />

        {node ? (
          <button
            type="button"
            onClick={onLocate}
            title="点击定位到当前选中节点"
            className="flex shrink-0 w-40 cursor-pointer items-center gap-2.5 rounded-lg border border-black/9 bg-white px-2.5 py-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-all hover:bg-[#FAFAFA]"
          >
            {!hasLeadingFlag(node.name) && (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--cf-accent)]/20 bg-[var(--cf-accent-wash)] font-mono text-[10.5px] font-semibold text-[var(--cf-accent)]">
                {region?.code}
              </span>
            )}
            <span className="text-left leading-tight">
              <span className="block max-w-[130px] truncate text-[12px] font-semibold text-[#18181B]">
                {node.name}
              </span>
              <span className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
                <span className="text-[#A1A1AA]">{protocolLabel(node.type)}</span>
                {latency && (
                  <>
                    <span className="text-[#D4D4D8]">·</span>
                    <span className={cn("font-medium", latency.textTone)}>
                      {latency.text}
                    </span>
                  </>
                )}
              </span>
            </span>
          </button>
        ) : (
          <span className="shrink-0 text-[12px] text-[#A1A1AA]">未选择节点</span>
        )}
      </div>
    </div>
  );
}

function TunnelLine({ active, tone }: { active: boolean; tone: string }) {
  return (
    <div className="flex min-w-[36px] flex-1 items-center">
      <svg
        viewBox="0 0 120 12"
        preserveAspectRatio="none"
        aria-hidden
        className="h-3 w-full overflow-visible"
      >
        <line
          x1="0"
          y1="6"
          x2="120"
          y2="6"
          stroke="#E4E4E7"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <line
          x1="0"
          y1="6"
          x2="120"
          y2="6"
          stroke={tone}
          strokeWidth="1.75"
          strokeLinecap="round"
          className={cn(
            "transition-opacity duration-500",
            active ? "proxy-beam-line opacity-100" : "opacity-0",
          )}
        />
      </svg>
    </div>
  );
}

function NodeCard({
  node,
  compact,
  active,
  flashing,
  latency,
  onSelect,
  onTest,
  onCopy,
  onDelete,
}: NodeItemProps) {
  const meta = latencyMeta(latency);
  const info = regionOf(node.name);
  const showCode = !hasLeadingFlag(node.name);
  const testing = latency?.state === "testing";
  return (
    <div
      data-node-id={node.id}
      className={cn(
        "proxy-node-card group relative flex cursor-pointer items-center justify-between gap-3 rounded-xl border transition-all duration-150",
        compact ? "px-3.5 py-2.5" : "px-3.5 py-3",
        flashing && "proxy-node-flash",
        active
          ? "border-[#2563EB]/40 bg-[var(--cf-accent-wash)]/25 shadow-[0_1px_3px_rgba(37,99,235,0.08)]"
          : "border-black/[0.065] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-black/12",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className="proxy-card-link flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
      >
        {showCode && (
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono text-[11px] font-semibold transition-colors",
              active
                ? "border-[#2563EB]/25 bg-[var(--cf-accent)]/10 text-[var(--cf-accent)]"
                : "border-black/4 bg-[#F4F4F5] text-[#52525B]",
            )}
          >
            {info.code}
          </span>
        )}
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "truncate text-[13px] leading-tight",
                active ? "font-medium text-[#09090B]" : "font-medium text-[#18181B]",
              )}
            >
              {node.name}
            </span>
            {active && (
              <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-[var(--cf-accent)] text-white">
                <Check size={10} strokeWidth={2.6} />
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[#A1A1AA]">
            <span className="rounded border border-black/4 bg-[#F4F4F5] px-1.5 py-px font-mono text-[10px] text-[var(--cf-muted)]">
              {protocolLabel(node.type)}
            </span>
            <span className="truncate font-mono text-[10.5px] text-[#A1A1AA]/90">
              {compact ? nodeAddress(node.uri) : info.label}
            </span>
          </span>
        </span>
      </button>

      <div className="relative z-10 flex shrink-0 items-center justify-end">
        <div className="flex items-center gap-2 transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0">
          {testing ? (
            <span className="flex items-center gap-1.5 font-mono text-[11.5px] text-[#A1A1AA] tabular-nums">
              <Loader2 size={12} className="animate-spin text-[var(--cf-accent)]" />
              <span>测速中</span>
            </span>
          ) : meta ? (
            <>
              <SignalBars level={meta.level} tone={meta.barTone} />
              <span
                className={cn(
                  "min-w-[46px] text-right font-mono text-[12px] font-medium tabular-nums",
                  meta.textTone,
                )}
              >
                {meta.text}
              </span>
            </>
          ) : (
            <span className="min-w-[46px] text-right font-mono text-[12px] text-[#D4D4D8]">
              —
            </span>
          )}
        </div>
        <div className="proxy-node-actions pointer-events-none absolute top-1/2 right-0 flex -translate-y-1/2 items-center gap-0.5 rounded-lg border border-black/8 bg-white/95 px-1 py-0.5 opacity-0 shadow-[0_1px_2px_rgba(0,0,0,0.06)] backdrop-blur-md transition-all duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
          <Tooltip content="单节点测速">
            <button
              type="button"
              aria-label={`测试 ${node.name} 的延迟`}
              disabled={testing}
              onClick={(event) => {
                event.stopPropagation();
                onTest();
              }}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-accent-wash)] hover:text-[var(--cf-accent)] disabled:opacity-40"
            >
              <Zap size={14} />
            </button>
          </Tooltip>
          <Tooltip content="复制节点链接">
            <button
              type="button"
              aria-label={`复制 ${node.name} 的节点链接`}
              onClick={(event) => {
                event.stopPropagation();
                onCopy();
              }}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--cf-muted)] transition-colors hover:bg-[#F4F4F5] hover:text-[#18181B]"
            >
              <Copy size={14} />
            </button>
          </Tooltip>
          <Tooltip content="删除节点">
            <button
              type="button"
              aria-label={`删除 ${node.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onDelete();
              }}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[#A1A1AA] transition-colors hover:bg-rose-50 hover:text-rose-600"
            >
              <Trash2 size={14} />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

type NodeItemProps = {
  node: Node;
  compact: boolean;
  active: boolean;
  flashing: boolean;
  latency?: Latency;
  onSelect: () => void;
  onTest: () => void;
  onCopy: () => void;
  onDelete: () => void;
};

function SignalBars({ level, tone }: { level: number; tone: string }) {
  const heights = ["h-1.5", "h-2", "h-2.5", "h-3"];
  return (
    <span className="inline-flex h-3 shrink-0 items-end gap-[2px]" aria-hidden>
      {heights.map((height, index) => (
        <span
          key={height}
          className={cn(
            "w-[2.5px] rounded-[1px]",
            height,
            index < level ? tone : "bg-[#E4E4E7]",
          )}
        />
      ))}
    </span>
  );
}
