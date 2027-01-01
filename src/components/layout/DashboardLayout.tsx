import { platform } from '../../platform'
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, forwardRef, Suspense } from "react";
import type { ComponentType } from "react";
import {
  PanelLeft,
  FolderTree,
  Search,
  Pencil,
  Settings,
  Cloud,
  Boxes,
  Camera,
  ClipboardList,
  RefreshCw,
  ArrowDownToLine,
  FileText,
  FileCode2,
  Folder,
  Trash2,
  Languages,
  Calculator,
  Sparkles,
  Clock,
  Palette,
  Bot,
  X,
} from "lucide-react";
import {
  allModules,
  tools,
  toolCategories,
  jsonToolboxAliases,
  computerSuiteId,
  computerSuiteTools,
  shareSuiteId,
  shareApps,
  type ComputerSuiteToolId,
  type ShareAppId,
} from "../../types";
import NotesSidebar from "../modules/markdown-notes/NotesSidebar";
import SnippetsSidebar from "../modules/snippets/SnippetsSidebar";
import AiChatSidebar from "../modules/ai-chat/AiChatSidebar";
import ToolPage, { prefetchToolChunk } from "../../pages/ToolPage";
import {
  ProxyPanelLazy as ProxyPanel,
  ComputerSuiteLazy as ComputerSuite,
  ShareSuiteLazy as ShareSuite,
  MarketBoardLazy as MarketBoard,
  WorkspaceOverviewLazy as WorkspaceOverview,
  DesignSystemLabLazy as DesignSystemLab,
  SettingsModalLazy as SettingsModal,
  GitWorkbenchLazy as GitWorkbench,
  preloadRoute,
} from "../../utils/routePreload";
import { playRouteReveal } from "../../utils/focusPull";

/** 左栏与快捷入口的统一预取入口（支持 EagerLazy 同步直出） */
function prefetchRouteChunk(id: string): void {
  void preloadRoute(id);
}
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ImperativePanelHandle,
} from "../ui/shadcn/resizable";
import {
  WorkspaceSidebar,
  WorkspaceTreePanel,
  WorkspaceListPanel,
  WorkspaceSearchInput,
} from "./WorkspaceSidebar";
import { useNotes } from "../../context/NotesContext";
/* 分区元数据与类型从轻量文件取，不把整个设置弹窗（连带全部设置面板）拉回首屏 */
import {
  SETTINGS_SECTIONS,
  type SettingsSection,
} from "../modals/settingsSections";
import { useSnippets } from "../modules/snippets/useSnippets";
import { setSelectedSnippetId } from "../modules/snippets/SnippetsSidebar";
import Tooltip from "../ui/Tooltip";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useShortcutSettings } from "../../hooks/useShortcutSettings";
import {
  eventToAccelerator,
  isRecordingShortcut,
  SHORTCUT_BINDINGS,
} from "../../utils/shortcutSettings";
import { subscribeAppSettings } from "../../utils/settingsBus";
import {
  addUsageTime,
  recordDailyUse,
  recordToolAction,
} from "../../utils/usageLog";
import { recordEvent } from "../../utils/usageJournal";

import WindowControls from "./WindowControls";
import UserAvatarControl from "./UserAvatarControl";
import ToolIcon from "../ui/ToolIcon";
import { useContextMenu, type ContextMenuItem } from "../ui/ContextMenu";
import { useToast } from "../ui/Toast";
import { useAppReminderRunner } from "../../hooks/useAppReminderRunner";
import { copyText } from "../../utils/clipboard";
import { matchQuickCalculator } from "../../utils/cmdCalculator";
import { useUiPrefsStore } from "../../store/uiPrefsStore";

/**
 * 大模块 lazy chunk 的加载占位。
 *
 * 与 ToolPage 同思路：本地 chunk 通常几十毫秒就到，立刻放转圈动画只会闪一下。
 * 先什么都不铺（露出画布本身的暖白瓷片，不再压一块纯白），超过 400ms 还没到才显示加载态。
 */
function LazyModuleFallback() {
  const [showLoader, setShowLoader] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShowLoader(true), 400);
    return () => clearTimeout(timer);
  }, []);
  if (!showLoader) {
    return <div className="h-full w-full rounded-[inherit]" />;
  }
  return (
    <div className="h-full w-full flex items-center justify-center">
      <span className="text-xs text-notion-muted">正在加载…</span>
    </div>
  );
}

/** 2字短标签映射 */
function getToolShortLabel(toolId: string): string {
  const map: Record<string, string> = {
    "markdown-notes": "笔记",
    snippets: "代码",
    "text-translate": "翻译",
    "json-toolbox": "JSON",
    base64: "编码",
    url: "链接",
    websocket: "WS",
    "qr-code": "扫码",
    "lan-transfer": "互传",
    deskflow: "键鼠",
    share: "共享",
    "image-convert": "图片",
    "en-decode": "转码",
    timestamp: "时间",
    regexp: "正则",
    password: "密码",
    bitwise: "进制",
    "port-killer": "端口",
    "file-hash": "哈希",
    "data-convert": "互转",
    "net-probe": "网络",
    scratchpad: "草稿",
    signature: "签名",
    "color-palette": "色彩",
    "ip-geo": "IP",
    "ai-chat": "智聊",
    calendar: "日历",
  };
  return map[toolId] || "工具";
}

/*
 * 左侧窄导航与底部工具区的入口表。
 *
 * 原先每条入口都是一整段手写 JSX，七个路由的差异只有 id / 名字 / tooltip / 点击后
 * 是否展开侧栏这几项，改一处样式要同步改七遍，漏改就出现「笔记的选中块比别的浅」。
 * 这里只描述差异，外壳交给 RailButton 统一渲染。
 *
 * - tooltip：悬浮提示；keepSidebar 的页面（笔记 / 代码 / 工具集）再点一次
 *   不做任何事 —— 侧栏开关只归顶栏按钮和 ⌘B，路由点击不背这个职责。
 * - tool-collection 不是普通工具，点击与右键都走 collection 专属逻辑，单独一个 kind。
 */
type RouteMenuId =
  | "overview"
  | "markdown-notes"
  | "calendar"
  | "ai-chat"
  | "market-board"
  | "network-proxy"
  | "text-translate"
  | "snippets"
  | "tool-collection"
  | "sys-suite"
  | "share"
  | "design-system"
  | "git-workbench";

type RailItem =
  | {
    kind: "route";
    /** ToolIcon 的 toolId，也就是路由 id */
    id: RouteMenuId;
    label: string;
    tooltip: string;
    /** 点击后展开外层侧栏（右侧内容需要二级导航的页面） */
    keepSidebar: boolean;
    /** 有子内容可直达的才挂右键菜单 */
    hasRouteMenu?: boolean;
  }
  | {
    kind: "collection";
    label: string;
    tooltip: string;
  };

const RAIL_ITEMS: RailItem[] = [
  {
    kind: "route",
    id: "overview",
    label: "工作概览",
    tooltip: "工作区概览",
    keepSidebar: false,
  },
  {
    kind: "route",
    id: "markdown-notes",
    label: "文档笔记",
    tooltip: "Markdown 笔记",
    keepSidebar: true,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: "ai-chat",
    label: "AI 智聊",
    tooltip: "AI 在线会话",
    keepSidebar: true,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: "network-proxy",
    label: "网络代理",
    tooltip: "网络代理",
    keepSidebar: false,
  },
  {
    kind: "route",
    id: "text-translate",
    label: "文本翻译",
    tooltip: "文本翻译",
    keepSidebar: false,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: "snippets",
    label: "代码片段",
    tooltip: "代码片段库",
    keepSidebar: true,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: computerSuiteId,
    label: "电脑配置",
    tooltip: "电脑配置（右键直达子工具）",
    keepSidebar: false,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: shareSuiteId,
    label: "局域共享",
    tooltip: "局域网互传与键鼠共享（右键直达子应用）",
    keepSidebar: false,
    hasRouteMenu: true,
  },
  {
    kind: "route",
    id: "market-board",
    label: "实时行情",
    tooltip: "合约与现货行情看板",
    keepSidebar: false,
  },
  {
    kind: "route",
    id: "git-workbench",
    label: "Git 工作台",
    tooltip: "Git 工作台",
    keepSidebar: false,
  },
  {
    kind: "collection",
    label: "常用工具",
    tooltip: "常用工具箱（右键切换已开工具）",
  },
  {
    kind: "route",
    id: "calendar",
    label: "日程日历",
    tooltip: "日程提醒、天气",
    keepSidebar: false,
  },
  {
    kind: "route",
    id: "design-system",
    label: "设计系统",
    tooltip: "组件设计系统展示",
    keepSidebar: false,
  },
];

interface DashboardLayoutProps {
  activeTabId: string;
  onOpenTool: (id: string, onCommitted?: () => void) => void;
  /** 只计账不导航（草稿纸开独立小窗这类「用了但不切页」的调用） */
  onTallyTool?: (id: string) => void;
}

/*
 * 内核自己拥有键主权的应用内键。
 *
 * Milkdown 内核（preset-commonmark）天生绑着 Mod-b（加粗）与 Mod-e（行内代码），
 * Cherry 双栏源码模式的 CodeMirror 同款 —— 它们只 preventDefault，不冒泡给谁
 * 罗马字根判断。布局层的监听也在同一个 window 上，焦点在编辑器里时再拦一遍
 * 这两个键就是双发：⌘B 同时「加粗 + 收文档目录」、⌘E 同时「切行内代码 + 弹导出」。
 * 所以这两条在编辑器内让位给内核。⌘S 内核没绑，保存键不受影响：
 * 用户在笔记页编辑途中按 ⌘S，保存照常发生（这正是他该有的预期）。
 */
const EDITOR_OWNED_APP_KEYS = new Set<string>([
  "toggle-sidebar",
  "export-note",
]);

/** 焦点是否落在笔记编辑器（Milkdown / Cherry 任一内核）里 */
function isFocusInsideNotesEditor(): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  return Boolean(
    active.closest?.(".milkdown-notes-editor, .cherry-notes-editor"),
  );
}

/** 移动端精简导航：四项顺序为 代理 / 翻译 / 互传 / 笔记 */
const MOBILE_NAV_ITEMS: Array<{ id: string; label: string }> = [
  { id: "network-proxy", label: "代理" },
  { id: "text-translate", label: "翻译" },
  { id: "lan-transfer", label: "互传" },
  { id: "markdown-notes", label: "笔记" },
];
const MOBILE_ALLOWED_ROUTES = new Set<string>([
  ...MOBILE_NAV_ITEMS.map((item) => item.id),
  "settings",
]);

export default function DashboardLayout({
  activeTabId,
  onOpenTool,
  onTallyTool,
}: DashboardLayoutProps) {
  const isMobile = useIsMobile();
  /** Capacitor 真机打包或 <768px 窄屏均进入移动端精简壳层，不渲染桌面侧栏与其他桌面工具 */
  const isMobileShell = platform.kind === "mobile" || isMobile;
  const [mobileNotesDrawerOpen, setMobileNotesDrawerOpen] = useState(false);

  // 移动端路由兜底：任何不在精简四项 + 设置内的路由一律切回代理，避免停在桌面专属页
  useEffect(() => {
    if (!isMobileShell) return;
    if (!MOBILE_ALLOWED_ROUTES.has(activeTabId)) {
      onOpenTool("network-proxy");
    }
  }, [isMobileShell, activeTabId, onOpenTool]);

  // 切离笔记页时自动收起移动端笔记抽屉
  useEffect(() => {
    if (activeTabId !== "markdown-notes") {
      setMobileNotesDrawerOpen(false);
    }
  }, [activeTabId]);

  // 共享大模块的两个子应用：键盘快捷键 / 旧 id 深链接只认子应用 id，
  // 先把它翻译成 share 模块 + 记住要落到哪个子应用，再交给 onOpenTool 统一导航
  const shareAppRaw = useUiPrefsStore((s) => s.shareApp);
  const setShareAppStore = useUiPrefsStore((s) => s.setShareApp);
  const shareApp: ShareAppId = shareApps.some((app) => app.id === shareAppRaw)
    ? (shareAppRaw as ShareAppId)
    : "lan-transfer";

  const openRoute = useCallback(
    (id: string, onCommitted?: () => void) => {
      const shareSub = shareApps.find((app) => app.id === id);
      if (shareSub) {
        setShareAppStore(shareSub.id);
        onOpenTool(shareSuiteId, onCommitted);
        return;
      }
      onOpenTool(id, onCommitted);
    },
    [onOpenTool, setShareAppStore],
  );
  const { showToast } = useToast();
  const routeCanvasRef = useRef<HTMLDivElement>(null);
  const previousRouteRef = useRef(activeTabId);

  /*
   * 用 useLayoutEffect 在首帧 paint 之前启动极速轻显影（Crisp Micro-Fade）：
   * 路由提交前模块已由 preloadRoute 同步就绪，首帧 DOM 即为完整新页面，
   * 无论是首次打开还是二次切回，均以 130ms opacity(0.35 -> 1) 利落显影。
   */
  useLayoutEffect(() => {
    if (previousRouteRef.current === activeTabId) return;
    previousRouteRef.current = activeTabId;

    playRouteReveal(routeCanvasRef.current);
  }, [activeTabId]);
  /* 定时任务 / 日历到点提醒：挂在壳层，离开日历页也不哑火 */
  useAppReminderRunner(showToast);

  // 侧边栏折叠控制（控制列表栏）
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => !isMobile);
  // 二级目录栏扩展控制（类似 Notion / Obsidian 目录树按需展开，默认收起呈现精炼三栏）
  const isFolderTreeOpen = useUiPrefsStore((s) => s.folderTreeOpen);
  const setFolderTreeOpen = useUiPrefsStore((s) => s.setFolderTreeOpen);
  const workspaceSidebarPct = useUiPrefsStore((s) => s.workspaceSidebarPct);
  const setWorkspaceSidebarPct = useUiPrefsStore(
    (s) => s.setWorkspaceSidebarPct,
  );
  const resetSidebarWidthStore = useUiPrefsStore((s) => s.resetSidebarWidth);
  const sidebarPanelRef = useRef<ImperativePanelHandle>(null);
  const isDraggingSidebarRef = useRef(false);

  const toggleFolderTree = () => {
    setFolderTreeOpen(!isFolderTreeOpen);
  };

  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("general");
  const prevTabBeforeSettingsRef = useRef<string>("overview");
  const prevSidebarBeforeSettingsRef = useRef<boolean>(false);

  const openSettings = (section: SettingsSection = "general") => {
    if (activeTabId !== "settings") {
      prevTabBeforeSettingsRef.current = activeTabId;
      prevSidebarBeforeSettingsRef.current = isSidebarOpen;
    }
    setSettingsSection(section);
    onOpenTool("settings", () => setIsSidebarOpen(false));
  };

  const closeSettings = useCallback(() => {
    const target =
      prevTabBeforeSettingsRef.current && prevTabBeforeSettingsRef.current !== "settings"
        ? prevTabBeforeSettingsRef.current
        : "overview";
    onOpenTool(target, () => {
      if (prevSidebarBeforeSettingsRef.current) {
        setIsSidebarOpen(true);
      }
    });
  }, [onOpenTool]);

  useEffect(() => {
    return subscribeAppSettings((topic) => {
      openSettings(topic);
    });
  }, []);

  // 监听全量/差量在线更新状态
  // 记版本号而不是布尔：横幅的「稍后」只对当前版本生效，更新的版本到来时要重新弹出
  const [updateReadyVersion, setUpdateReadyVersion] = useState<string | null>(
    null,
  );
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<
    string | null
  >(null);
  const [updateState, setUpdateState] = useState<{
    state: "idle" | "checking" | "available" | "downloading" | "downloaded" | "not-available" | "error" | "dev-mode";
    version?: string;
    percent?: number;
    message?: string;
  }>({ state: "idle" });
  const manualUpdateCheckRef = useRef(false);
  const isUpdateReady = Boolean(updateReadyVersion);

  useEffect(() => {
    if (platform.kind !== "electron") return;
    let receivedStatus = false;
    const unsub = platform.native.onUpdateStatus((s) => {
      receivedStatus = true;
      setUpdateState({
        state: s.state,
        version: "version" in s ? s.version : undefined,
        percent: "percent" in s ? s.percent : undefined,
        message: "message" in s ? s.message : undefined,
      });

      if (s.state === "downloaded") {
        manualUpdateCheckRef.current = false;
        setUpdateReadyVersion(s.version);
        showToast(
          `新版本 v${s.version} 差量下载完毕，点击顶栏更新按钮或设置即可立即重启安装`,
          "default",
        );
        return;
      }

      // 仅对用户主动触发的检查弹结果反馈，避免 4 小时一次的后台静默复查打扰
      if (!manualUpdateCheckRef.current) return;
      if (s.state === "not-available") {
        manualUpdateCheckRef.current = false;
        showToast("当前已是最新版本", "default");
      } else if (s.state === "available") {
        manualUpdateCheckRef.current = false;
        showToast(`发现新版本 v${s.version}，正在后台下载`, "default");
      } else if (s.state === "dev-mode") {
        manualUpdateCheckRef.current = false;
        showToast(s.message, "default");
      } else if (s.state === "error") {
        manualUpdateCheckRef.current = false;
        showToast(`检查更新失败：${s.message}`, "error");
      }
    });
    platform.native.getUpdateStatus().then((s) => {
      if (!receivedStatus && s) {
        setUpdateState({
          state: s.state,
          version: "version" in s ? s.version : undefined,
          percent: "percent" in s ? s.percent : undefined,
          message: "message" in s ? s.message : undefined,
        });
        if (s.state === "downloaded" && s.version) {
          setUpdateReadyVersion(s.version);
        }
      }
    });
    return () => unsub?.();
  }, [showToast]);

  // 顶栏按钮与 macOS 顶部菜单栏共用的手动检查更新入口
  const handleManualUpdateCheck = useCallback(() => {
    if (platform.kind !== "electron") return;
    if (isUpdateReady) {
      setDismissedUpdateVersion(null);
      openSettings("general");
      return;
    }
    if (updateState.state === "checking") {
      showToast("正在检查更新，请稍候", "default");
      return;
    }
    if (updateState.state === "downloading" || updateState.state === "available") {
      openSettings("general");
      return;
    }
    manualUpdateCheckRef.current = true;
    setUpdateState({ state: "checking" });
    void platform.native.checkForUpdates().catch(() => {
      manualUpdateCheckRef.current = false;
      setUpdateState({ state: "error", message: "检查更新调用失败" });
      showToast("检查更新失败，请稍后重试", "error");
    });
  }, [isUpdateReady, updateState.state, showToast]);

  const {
    activeNote,
    handleRename: handleRenameNote,
    folders,
    scope,
    notes,
    handleSelect: handleSelectNote,
    setScope,
    // ⌘S / ⌘N / ⌘E 三个应用内动作键在布局层就能闭环：保存走 context 的统一入口，
    // 新建与导出本来就是纯 context 操作，不需要等编辑器自己再接一遍键盘
    saveNow,
    handleCreate: handleCreateNote,
    handleExport,
  } = useNotes();

  // 就地重命名文档标题
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tempTitle, setTempTitle] = useState("");
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [isEditingTitle]);

  const handleTitleCommit = () => {
    setIsEditingTitle(false);
    const trimmed = tempTitle.trim();
    if (activeNote && trimmed && trimmed !== activeNote.title) {
      handleRenameNote(activeNote.id, trimmed);
    }
  };

  const currentTool = useMemo(
    () => allModules.find((item) => item.id === activeTabId),
    [activeTabId],
  );
  const isOverviewActive = activeTabId === "overview";
  const isMarkdownActive = activeTabId === "markdown-notes";
  const isCalendarActive = activeTabId === "calendar";
  const isSnippetsActive = activeTabId === "snippets";
  const isTranslateActive = activeTabId === "text-translate";
  const isProxyActive = activeTabId === "network-proxy";
  const isAiChatActive = activeTabId === "ai-chat";
  // 电脑配置：一级大模块（和笔记/代码并列），主画布渲染 ComputerSuite 而不是 ToolPage
  const isSysSuiteActive = activeTabId === computerSuiteId;
  // 共享：一级大模块，主画布渲染 ShareSuite（顶部胶囊切互传/键鼠）而不是 ToolPage
  const isShareActive = activeTabId === shareSuiteId;
  const isMarketBoardActive = activeTabId === "market-board";
  const isGitWorkbenchActive = activeTabId === "git-workbench";
  const isDesignSystemActive = activeTabId === "design-system";
  const isSettingsActive = activeTabId === "settings";
  // 路由 id → 是否激活。窄导航按 RAIL_ITEMS 循环时靠它取高亮，省掉每个入口一份布尔量
  const activeRouteId = useMemo(() => {
    const flags: Record<string, boolean> = {
      overview: isOverviewActive,
      "markdown-notes": isMarkdownActive,
      calendar: isCalendarActive,
      "ai-chat": isAiChatActive,
      "text-translate": isTranslateActive,
      "network-proxy": isProxyActive,
      snippets: isSnippetsActive,
      [computerSuiteId]: isSysSuiteActive,
      [shareSuiteId]: isShareActive,
      "market-board": isMarketBoardActive,
      "git-workbench": isGitWorkbenchActive,
      "design-system": isDesignSystemActive,
      settings: isSettingsActive,
    };
    // 工具集合：当 activeTabId 不是独立模块时，即属于小工具集合。
    // 写在这里而不是再存一个变量：两者共用一个「当前路由」，不可能出现两处不一致
    const matched = Object.keys(flags).some(
      (id) => id === activeTabId && flags[id],
    );
    return matched ? activeTabId : "tool-collection";
  }, [
    activeTabId,
    isMarkdownActive,
    isCalendarActive,
    isAiChatActive,
    isTranslateActive,
    isProxyActive,
    isSnippetsActive,
    isSysSuiteActive,
    isShareActive,
    isMarketBoardActive,
    isGitWorkbenchActive,
    isDesignSystemActive,
    isSettingsActive,
  ]);

  const isToolCollectionActive = activeRouteId === "tool-collection";

  // 路由点击（不动侧栏）：keepSidebar 的页面再点一次不做任何事，
  // 开关侧栏只走顶栏按钮 / ⌘B，路由点击不背「开关」职责。
  // 侧栏展开/收起放在 onOpenTool 的 onCommitted 回调里，确保与新路由同帧原子提交，无收缩闪烁。
  const handleSelectRoute = useCallback(
    (item: Extract<RailItem, { kind: "route" }>) => {
      if (activeRouteId === item.id && item.keepSidebar) return;
      onOpenTool(item.id, () => setIsSidebarOpen(item.keepSidebar));
    },
    [activeRouteId, onOpenTool],
  );

  /** 左栏入口外壳：图标 + 短标签 + 激活时的左侧竖条，七个路由共用一套样式 */
  const RailButton = forwardRef<
    HTMLButtonElement,
    {
      label: string;
      active: boolean;
      onClick: () => void;
      onContextMenu?: React.MouseEventHandler<HTMLButtonElement>;
      /** 悬停/聚焦/按下时预取目标工具 chunk（按需预取，见 routePreload） */
      onPrefetch?: () => void;
      children: React.ReactNode;
    }
  >(({ label, active, onClick, onContextMenu, onPrefetch, children }, ref) => (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      onMouseEnter={onPrefetch}
      onFocus={onPrefetch}
      onPointerDown={onPrefetch}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`relative w-full h-[34px] px-2 flex items-center gap-2.5 rounded-[10px] border border-transparent text-[12.5px] transition-colors cursor-pointer ${active
        ? "bg-sheet text-ink font-semibold shadow-[0_1px_2px_rgba(17,21,28,0.08)]"
        : "text-ink-muted hover:text-ink hover:bg-sheet/65"
        }`}
    >
      {/* 全站统一 22x22 圆角彩色徽章图标，各主题在对应 CSS 中定制色板 */}
      <span className="icon w-[22px] h-[22px] rounded-[7px] flex-shrink-0 grid place-items-center [&>svg]:w-[12px] [&>svg]:h-[12px] transition-transform duration-150">
        {children}
      </span>
      <span className="name truncate">{label}</span>
    </button>
  ));

  // 概览、电脑配置、翻译、日历与行情看板页面不提供外层二级侧边栏，进入时默认收起外层侧边栏。
  // 概览必须在这里：首屏默认落在概览，isSidebarOpen 的初始值 !isMobile 是 true，
  // 不把它算进来就会一启动就空开 15% 宽的列表栏；
  // 电脑配置的子工具切换已改成画布顶部悬浮胶囊，同样不再需要侧栏
  const hasOuterSidebar =
    !isOverviewActive &&
    !isSysSuiteActive &&
    !isShareActive &&
    !isTranslateActive &&
    !isCalendarActive &&
    !isMarketBoardActive &&
    !isGitWorkbenchActive &&
    !isProxyActive &&
    !isDesignSystemActive &&
    !isSettingsActive;
  const hasFolderTree =
    isMarkdownActive || isSnippetsActive || isToolCollectionActive;

  useLayoutEffect(() => {
    if (!hasOuterSidebar) {
      setIsSidebarOpen(false);
    }
  }, [hasOuterSidebar]);

  /* ---------------- 电脑配置大模块：子工具选择（一级路由内的 tab） ---------------- */

  // 子工具选择提升到 layout：专属侧边栏、右键路由菜单、ComputerSuite 三处共用一份
  const suiteSubToolRaw = useUiPrefsStore((s) => s.suiteSubTool);
  const setSuiteSubToolStore = useUiPrefsStore((s) => s.setSuiteSubTool);
  const suiteSubTool: ComputerSuiteToolId = computerSuiteTools.some(
    (t) => t.id === suiteSubToolRaw,
  )
    ? (suiteSubToolRaw as ComputerSuiteToolId)
    : "sys-inspector";

  // 切子工具也记一笔套件使用：统计口径与「切一次工具开一页」一致
  const handleSelectSuiteTool = useCallback(
    (id: ComputerSuiteToolId) => {
      setSuiteSubToolStore(id);
      onTallyTool?.(computerSuiteId);
    },
    [onTallyTool, setSuiteSubToolStore],
  );

  // 首次进入才挂载 ComputerSuite（子工具按需 lazy），挂载后常驻保活
  const [suiteVisited, setSuiteVisited] = useState(false);
  useEffect(() => {
    if (isSysSuiteActive) setSuiteVisited(true);
  }, [isSysSuiteActive]);

  /* ---------------- 共享大模块：子应用选择（一级路由内的胶囊切换） ---------------- */

  const handleSelectShareApp = useCallback(
    (id: ShareAppId) => {
      setShareAppStore(id);
      onTallyTool?.(shareSuiteId);
    },
    [onTallyTool, setShareAppStore],
  );

  const [shareVisited, setShareVisited] = useState(false);
  useEffect(() => {
    if (isShareActive) setShareVisited(true);
  }, [isShareActive]);

  const [marketBoardVisited, setMarketBoardVisited] = useState(false);
  useEffect(() => {
    if (isMarketBoardActive) setMarketBoardVisited(true);
  }, [isMarketBoardActive]);

  /*
   * 三套二级侧栏（笔记 / 智聊 / 代码）首次激活才挂载，挂载后保活。
   * 原先它们首屏一并静态挂载（display:none 藏着），三套侧栏的组件树、列表与
   * 各自的订阅首屏就全跑一遍；改用 visited 门槛后，没进去过的侧栏零成本。
   */
  const [notesSidebarVisited, setNotesSidebarVisited] = useState(() => isMarkdownActive);
  useEffect(() => {
    if (isMarkdownActive) setNotesSidebarVisited(true);
  }, [isMarkdownActive]);
  const [aiSidebarVisited, setAiSidebarVisited] = useState(() => isAiChatActive);
  useEffect(() => {
    if (isAiChatActive) setAiSidebarVisited(true);
  }, [isAiChatActive]);
  const [snippetsSidebarVisited, setSnippetsSidebarVisited] = useState(() => isSnippetsActive);
  useEffect(() => {
    if (isSnippetsActive) setSnippetsSidebarVisited(true);
  }, [isSnippetsActive]);

  /* 概览从首屏就可能可见（默认路由），初值直接按当前激活算，避免首帧空一拍 */
  const [overviewVisited, setOverviewVisited] = useState(() => isOverviewActive);
  useEffect(() => {
    if (isOverviewActive) setOverviewVisited(true);
  }, [isOverviewActive]);

  const [proxyVisited, setProxyVisited] = useState(false);
  useEffect(() => {
    if (isProxyActive) setProxyVisited(true);
  }, [isProxyActive]);

  const [designSystemVisited, setDesignSystemVisited] = useState(false);
  useEffect(() => {
    if (isDesignSystemActive) setDesignSystemVisited(true);
  }, [isDesignSystemActive]);

  const [settingsVisited, setSettingsVisited] = useState(() => isSettingsActive);
  useEffect(() => {
    if (isSettingsActive) setSettingsVisited(true);
  }, [isSettingsActive]);

  useEffect(() => platform.notes.onKeepAliveReleaseRequest(() => {
    if (!isOverviewActive) setOverviewVisited(false);
    if (!isDesignSystemActive) setDesignSystemVisited(false);
  }), [isOverviewActive, isDesignSystemActive]);

  // 胶囊 Tab 内已打开的工具标签页列表（持久化到 uiPrefsStore）
  const openedToolTabsRaw = useUiPrefsStore((s) => s.openedToolTabs);
  const setOpenedToolTabsStore = useUiPrefsStore((s) => s.setOpenedToolTabs);
  const openedToolTabs = useMemo(() => {
    const valid = openedToolTabsRaw
      .filter((id) => tools.some((t) => t.id === id))
      .slice(0, 6);
    return valid.length > 0 ? valid : ["json-toolbox"];
  }, [openedToolTabsRaw]);

  // 记录上次在工具集里查看的小工具，方便切回时无缝恢复
  const lastActiveToolId =
    useUiPrefsStore((s) => s.lastToolId) || "json-toolbox";
  const setLastToolId = useUiPrefsStore((s) => s.setLastToolId);

  // 当前激活项属于普通工具时，把它顶到已开标签的最前并记住最近访问项。
  // 标签最多 6 个：超出就挤掉最旧的（轮换），列表永远不需要滚动
  useEffect(() => {
    const isOrdinaryTool = tools.some((t) => t.id === activeTabId);
    if (isOrdinaryTool) {
      setLastToolId(activeTabId);
      const next = [
        activeTabId,
        ...openedToolTabs.filter((id) => id !== activeTabId),
      ].slice(0, 6);
      // 顺序未变就别写：否则 store 更新会再触发本 effect，形成循环
      if (
        next.length !== openedToolTabs.length ||
        next.some((id, i) => id !== openedToolTabs[i])
      ) {
        setOpenedToolTabsStore(next);
      }
    }
  }, [activeTabId, openedToolTabs, setLastToolId, setOpenedToolTabsStore]);

  // 关闭胶囊中的某个工具 Tab
  const handleCloseToolTab = (targetToolId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const next = openedToolTabs.filter((id) => id !== targetToolId);
    if (activeTabId === targetToolId) {
      if (next.length > 0) {
        onOpenTool(next[0]);
      } else {
        // 保底保留一个工具
        next.push("json-toolbox");
        onOpenTool("json-toolbox");
      }
    }
    setOpenedToolTabsStore(next);
  };

  // 点击某个子标签（草稿纸在桌面端开独立小窗，不占工作台标签）
  const handleSelectToolTab = useCallback(
    (toolId: string) => {
      if (toolId === "scratchpad" && platform.native.scratchOpen) {
        // 独立小窗绕过了 openTool，不补一笔的话统计页永远看不到草稿纸被用过
        onTallyTool?.("scratchpad");
        void platform.native.scratchOpen();
        return;
      }
      onOpenTool(toolId, () => setIsSidebarOpen(true));
    },
    [onOpenTool, onTallyTool],
  );

  // 长按「工具」：清空其余全部子标签，但当前正开着的这页不关（类似浏览器「关闭其他标签页」）；
  // 当前停在模块页（笔记/翻译/代码）时没有开着的工具页，清到保底单标签即可
  const handleClearToolTabs = useCallback(() => {
    const keepCurrent = tools.some((t) => t.id === activeTabId);
    const next = keepCurrent ? [activeTabId] : ["json-toolbox"];
    setOpenedToolTabsStore(next);
  }, [activeTabId, setOpenedToolTabsStore]);

  // 右键路由 → 该路由的子内容菜单：左侧不再常驻子集，切换收进菜单里。
  // 工具 = 已开标签 + 清空；笔记 = 文件夹 / 回收站切视图；代码、翻译 = 打开入口
  const { openContextMenu } = useContextMenu();
  const openRouteMenu = (route: RouteMenuId, e: React.MouseEvent) => {
    e.preventDefault();
    const goto = (id: string) => {
      openRoute(id, () => {
        setIsSidebarOpen(
          id !== "overview" &&
            id !== "sys-suite" &&
            id !== "share" &&
            id !== "text-translate" &&
            id !== "calendar" &&
            id !== "market-board" &&
            id !== "network-proxy" &&
            // 与 RAIL_ITEMS 的 keepSidebar: false 保持一致：无外层侧栏的独立页点进去时收起侧栏
            id !== "design-system",
        );
      });
    };
    const items: ContextMenuItem[] = [];

    if (route === "tool-collection") {
      items.push({
        id: "open-collection",
        label: "打开工具箱",
        icon: <Boxes size={14} />,
        onSelect: handleOpenToolCollection,
      });
      items.push({ id: "sep-open", separator: true });
      openedToolTabs.forEach((id) => {
        const meta = tools.find((t) => t.id === id);
        items.push({
          id: `tab-${id}`,
          label: meta?.name || getToolShortLabel(id),
          icon: <ToolIcon toolId={id} className="w-3.5 h-3.5" />,
          onSelect: () => handleSelectToolTab(id),
        });
      });
      if (openedToolTabs.length > 1) {
        const currentMeta = tools.find((t) => t.id === activeTabId);
        items.push({ id: "sep-close", separator: true });
        if (currentMeta) {
          items.push({
            id: "close-current",
            label: `关闭「${currentMeta.name}」`,
            danger: true,
            onSelect: () => handleCloseToolTab(activeTabId),
          });
        }
        items.push({
          id: "clear-tabs",
          label: "清空其他标签",
          danger: true,
          onSelect: handleClearToolTabs,
        });
      }
    } else if (route === "sys-suite") {
      // 电脑配置右键 = 直接定位到某个子工具，不开模块页中转
      computerSuiteTools.forEach((t) => {
        items.push({
          id: `sys-${t.id}`,
          label: t.name,
          icon: <ToolIcon toolId={t.id} className="w-3.5 h-3.5" />,
          onSelect: () => {
            goto(computerSuiteId);
            handleSelectSuiteTool(t.id as ComputerSuiteToolId);
          },
        });
      });
    } else if (route === "share") {
      // 共享右键 = 直接定位到某个子应用，不开模块页中转
      shareApps.forEach((app) => {
        items.push({
          id: `share-${app.id}`,
          label: app.name,
          icon: <ToolIcon toolId={app.id} className="w-3.5 h-3.5" />,
          onSelect: () => {
            goto(shareSuiteId);
            handleSelectShareApp(app.id as ShareAppId);
          },
        });
      });
    } else if (route === "markdown-notes") {
      items.push({
        id: "scope-all",
        label: "全部文档",
        icon: <FileText size={14} />,
        onSelect: () => {
          setScope({ type: "all" });
          goto("markdown-notes");
        },
      });
      folders.forEach((f) => {
        items.push({
          id: `folder-${f.id}`,
          label: f.name,
          icon: <Folder size={14} />,
          onSelect: () => {
            setScope({ type: "folder", folderId: f.id });
            goto("markdown-notes");
          },
        });
      });
      items.push({ id: "sep-trash", separator: true });
      items.push({
        id: "scope-trash",
        label: "回收站",
        icon: <Trash2 size={14} />,
        onSelect: () => {
          setScope({ type: "trash" });
          goto("markdown-notes");
        },
      });
    } else if (route === "snippets") {
      items.push({
        id: "open-snippets",
        label: "打开片段库",
        icon: <FileCode2 size={14} />,
        onSelect: () => goto("snippets"),
      });
    } else if (route === "ai-chat") {
      items.push({
        id: "open-ai-chat",
        label: "打开智聊",
        icon: <Bot size={14} />,
        onSelect: () => goto("ai-chat"),
      });
    } else {
      items.push({
        id: "open-translate",
        label: "打开文本翻译",
        icon: <Languages size={14} />,
        onSelect: () => goto("text-translate"),
      });
    }

    openContextMenu(e, items);
  };

  // 点击工具集合主项
  const handleOpenToolCollection = () => {
    if (isToolCollectionActive) {
      // 同笔记/代码：再次点击已激活路由，侧栏保持原样（不展开也不收起）
      return;
    }
    // 从其他独立模块切入工具集合，优先恢复最近活跃的工具；
    // 旧 json 三件套的 id 也认 —— onOpenTool 会把它解析成工具箱的对应子模式
    const legacy = jsonToolboxAliases[lastActiveToolId];
    const target =
      legacy ||
        (lastActiveToolId && tools.some((t) => t.id === lastActiveToolId))
        ? lastActiveToolId
        : openedToolTabs[0] || "json-toolbox";
    onOpenTool(target, () => setIsSidebarOpen(true));
  };

  // 普通小工具分类筛选与搜索
  const [toolCategory, setToolCategory] = useState<string>("all");
  const [toolSearch, setToolSearch] = useState<string>("");

  const filteredToolList = useMemo(() => {
    // 搜索顺带匹配分类名：敲「编码」就能带出编码类的全部工具
    const catNameById = new Map(toolCategories.map((c) => [c.id, c.name]));
    return tools.filter((t) => {
      const matchCat = toolCategory === "all" || t.category === toolCategory;
      if (!matchCat) return false;
      const q = toolSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (catNameById.get(t.category) ?? "").toLowerCase().includes(q)
      );
    });
  }, [toolCategory, toolSearch]);

  // 一个列表里按分类分组 —— 所有工具集中在一处可扫读，
  // 替代「靠分类筛选一层层翻」的找法；搜索/筛选没命中的组整组隐藏
  const groupedToolList = useMemo(() => {
    return toolCategories
      .filter((c) => c.id !== "all")
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: filteredToolList.filter((t) => t.category === c.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [filteredToolList]);

  // 快捷键映射
  const shortcutMap = useShortcutSettings();

  // 使用时长心跳：窗口在前台时每 10s 给当前模块记 10 秒，
  // 失焦/最小化/切到统计页一律不计 —— 统计页的「使用时长」来自这里
  const activeToolRef = useRef(activeTabId);
  activeToolRef.current = activeTabId;
  useEffect(() => {
    const HEARTBEAT_SECONDS = 10;
    const timer = window.setInterval(() => {
      if (document.hidden || !document.hasFocus()) return;
      addUsageTime(activeToolRef.current, HEARTBEAT_SECONDS);
    }, HEARTBEAT_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 主画布里的每次点击 = 一次真实的使用动作（点「美化」「生成」这类功能按钮立刻 +1）。
  // 只认 <main data-tool-canvas>：侧栏、路由、⌘K 的点击是导航，不算用工具
  useEffect(() => {
    const onCanvasPress = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.("main[data-tool-canvas]")) return;
      recordToolAction(activeToolRef.current);
      recordDailyUse();
      /*
       * 详细流水：把这次点击也写进 usageJournal。label 取按钮可读文本（aria-label 优先），
       * 用于事后回溯「在某个工具里点了哪些按钮」，比单纯 +1 计数有用得多。
       */
      const clickable = target.closest<HTMLElement>("button, [role='button'], a");
      const label =
        clickable?.getAttribute("aria-label") ||
        clickable?.getAttribute("title") ||
        clickable?.textContent?.trim().slice(0, 40) ||
        undefined;
      recordEvent(activeToolRef.current, "action", label);
    };
    document.addEventListener("pointerdown", onCanvasPress, true);
    return () =>
      document.removeEventListener("pointerdown", onCanvasPress, true);
  }, []);

  // 全局命令面板 (⌘K)
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [cmdSearch, setCmdSearch] = useState("");
  const cmdInputRef = useRef<HTMLInputElement>(null);
  /** ⌘K 打开前的焦点元素。剪贴板这类「填回输入框」的入口靠它还原落点 ——
      不然面板自己的搜索框占住焦点，选中一条就不知道该贴给谁了 */
  const cmdOpenedFromRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isCmdOpen) {
      cmdOpenedFromRef.current = document.activeElement as HTMLElement | null;
      setTimeout(() => cmdInputRef.current?.focus(), 50);
    }
  }, [isCmdOpen]);

  // ⌘K 搜索要直达片段子内容，这里订阅与片段库同一份模块级数据层
  const { snippets } = useSnippets();

  /** ⌘K 结果条目：大路由与子内容（笔记 / 片段 / 设置分区 / 即时计算）统一成一种可执行项 */
  interface CmdItem {
    key: string;
    /** 展示图标对应的模块 id；设置项没有模块图标，走 icon 组件 */
    toolId?: string;
    icon?: ComponentType<{ className?: string }>;
    name: string;
    description: string;
    kind: "模块" | "笔记" | "片段" | "设置" | "即时计算" | "即时换算" | "小窗";
    run: () => void;
    isQuickAction?: boolean;
    badge?: string;
  }

  const [activeCmdIndex, setActiveCmdIndex] = useState(0);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  // 搜索词变化后高亮回到第一条，防止停留在已不存在的行上
  useEffect(() => {
    setActiveCmdIndex(0);
  }, [cmdSearch]);

  // 高亮行移动时滚进可视区，长列表键盘导航不丢焦点
  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeCmdIndex, isCmdOpen]);

  // 面板打开期间接管键盘：Esc 关闭 / ↑↓ 换高亮 / 回车执行（此前只能点鼠标，Esc 是失效的）
  useEffect(() => {
    if (!isCmdOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsCmdOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveCmdIndex((i) =>
          cmdItems.length ? (i + 1) % cmdItems.length : 0,
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveCmdIndex((i) =>
          cmdItems.length ? (i - 1 + cmdItems.length) % cmdItems.length : 0,
        );
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = cmdItems[activeCmdIndex] ?? cmdItems[0];
        target?.run();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /*
   * 搜索源：大路由（模块/工具）+ 细分子内容。
   * 子内容才是高频入口——搜「docker」要直达那条片段，而不是先开片段库再搜一遍；
   * 搜笔记标题（或正文）直达那篇笔记；搜「云同步」直达设置的对应分区。
   */
  const cmdItems = useMemo<CmdItem[]>(() => {
    const q = cmdSearch.trim().toLowerCase();
    const openTool = (id: string) => {
      setIsCmdOpen(false);
      openRoute(id, () => {
        setIsSidebarOpen(
          id !== "overview" &&
            id !== "sys-suite" &&
            id !== "share" &&
            id !== "text-translate" &&
            id !== "calendar" &&
            id !== "market-board" &&
            id !== "network-proxy" &&
            // 与 RAIL_ITEMS 的 keepSidebar: false 保持一致：无外层侧栏的独立页点进去时收起侧栏
            id !== "design-system",
        );
      });
    };

    const moduleItems: CmdItem[] = allModules
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          m.description.toLowerCase().includes(q),
      )
      .slice(0, 6)
      .map((m) => ({
        key: `m-${m.id}`,
        toolId: m.id,
        name: m.name,
        description: m.description,
        kind: "模块",
        run: () => openTool(m.id),
      }));

    /*
     * 剪贴板面板不是 allModules 成员（独立小窗），这里补一条直达入口 ——
     * 否则应用内只能靠 Alt+Shift+V 这颗全局键呼它，用户在设置页里想贴条
     * 剪贴板内容时根本不知道从哪把面板拿出来。
     */
    const clipboardItem: CmdItem = {
      key: "open-clipboard-panel",
      icon: ClipboardList,
      name: "剪贴板历史",
      description: "呼出剪贴板面板，选中一条直接填回焦点所在的输入框",
      kind: "小窗",
      run: () => {
        setIsCmdOpen(false);
        // 先把焦点还给 ⌘K 打开前的那个输入框，再唤面板 —— 面板是 non-activating
        // 的不会抢焦点，但 ⌘K 自己的搜索框占过焦点，不还原的话「填回输入框」
        // 就没有落点了
        cmdOpenedFromRef.current?.focus?.();
        platform.native.clipboardOpen();
      },
    };

    const captureItem: CmdItem = {
      key: "start-screenshot",
      icon: Camera,
      name: "截图到剪贴板",
      description: "框选屏幕任意区域，截图后直接写入剪贴板",
      kind: "小窗",
      run: () => {
        setIsCmdOpen(false);
        void platform.native.startScreenshot?.();
      },
    };

    // 空搜索铺大路由 + 截图/剪贴板入口；笔记/片段全量铺开反而是噪音
    if (!q) return [captureItem, clipboardItem, ...moduleItems];

    const noteItems: CmdItem[] = notes
      .filter((n) => !n.deletedAt)
      .filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q),
      )
      .slice(0, 5)
      .map((n) => {
        // 命中正文时截一段命中上下文当描述，让「搜到了内容」看得见
        const idx = n.content.toLowerCase().indexOf(q);
        const excerpt =
          idx >= 0
            ? n.content
              .slice(Math.max(0, idx - 10), idx + 50)
              .replace(/\s+/g, " ")
              .trim()
            : "";
        return {
          key: `n-${n.id}`,
          toolId: "markdown-notes",
          name: n.title || "未命名笔记",
          description: excerpt || "打开这篇笔记",
          kind: "笔记",
          run: () => {
            openTool("markdown-notes");
            handleSelectNote(n.id);
          },
        };
      });

    const snippetItems: CmdItem[] = snippets
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          s.tags.some((tag) => tag.toLowerCase().includes(q)),
      )
      .slice(0, 5)
      .map((s) => ({
        key: `s-${s.id}`,
        toolId: "snippets",
        name: s.title || "未命名片段",
        description: s.tags.length ? s.tags.join(" / ") : s.language,
        kind: "片段",
        run: () => {
          // 先写共享选中态再开页面：片段页若还没挂载，挂载时会从共享态取初值，
          // 已挂载则靠事件当场切过去（setSelectedSnippetId 两头都覆盖）
          setSelectedSnippetId(s.id);
          openTool("snippets");
        },
      }));

    const settingItems: CmdItem[] = SETTINGS_SECTIONS.filter(
      (s) =>
        s.label.toLowerCase().includes(q) || s.hint.toLowerCase().includes(q),
    )
      .slice(0, 4)
      .map((s) => ({
        key: `set-${s.id}`,
        icon: s.icon,
        name: `设置 · ${s.label}`,
        description: s.hint,
        kind: "设置",
        run: () => {
          setIsCmdOpen(false);
          openSettings(s.id);
        },
      }));

    // 优先检测即时计算与极速换算（算式、时间戳、UUID、颜色代码）
    const calcResult = q ? matchQuickCalculator(cmdSearch) : null;
    let quickItem: CmdItem | null = null;
    if (calcResult) {
      let icon = Calculator;
      if (calcResult.category === "timestamp") icon = Clock;
      else if (calcResult.category === "color") icon = Palette;
      else if (calcResult.category === "uuid") icon = Sparkles;

      quickItem = {
        key: calcResult.id,
        icon,
        name: calcResult.title,
        description: calcResult.subtitle,
        kind: calcResult.category === "calc" ? "即时计算" : "即时换算",
        badge: calcResult.badge,
        isQuickAction: true,
        run: async () => {
          await copyText(calcResult.copyValue);
          showToast(`已复制结果：${calcResult.copyValue}`, "default");
          setIsCmdOpen(false);
        },
      };
    }

    return [
      ...(quickItem ? [quickItem] : []),
      ...moduleItems,
      // 剪贴板面板走关键字匹配（搜「剪贴板」或「clipboard」能直达）
      ...("剪贴板历史".toLowerCase().includes(q) || "clipboard".includes(q)
        ? [clipboardItem]
        : []),
      ...(q && "截图 screenshot capture".toLowerCase().includes(q)
        ? [captureItem]
        : []),
      ...noteItems,
      ...snippetItems,
      ...settingItems,
    ].slice(0, 16);
    // openSettings 内部只依赖稳定的 setState，刻意不列进依赖
  }, [cmdSearch, notes, snippets, openRoute, handleSelectNote, showToast]);

  // 键盘快捷键监听
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      // 按住不放的自动重复不响应：⌘N 连起的会是一串新笔记，其余动作重复执行也无意义
      if (e.repeat) return;

      // ⌥⌘D 展开/收起二级目录（不占 SHORTCUT_BINDINGS，没有设置入口，单独判）
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (!hasFolderTree) return;
        toggleFolderTree();
        return;
      }

      const keyCombo = eventToAccelerator(e);
      if (!keyCombo) return;

      /*
       * 命中哪条绑定就执行哪条**动作**，而不是把 id 当工具去开。
       *
       * 旧实现把整张 shortcutMap 轮询后直接 onOpenTool(id)——那是「工具快捷键」
       * 时代的写法，但绑定表里大部分是动作型 id（save-note / new-note / export-note…），
       * 它们在模块表里查无此项，openTool 会落到工具箱默认页：表现就是笔记页
       * 按 ⌘S 想保存，人被踹到工具页面，保存也从来没发生。
       *
       * 只认应用内键：全局键归主进程；顺带把「跨 scope 录成同一个键」时
       * 全局条目（排在表序前面）把同串应用内键整条吞掉的问题也排掉了 ——
       * 设置界面的冲突检测按 scope 分组（findConflicts），不会警告这种情况。
       *
       * openSettings / showToast 内部只依赖稳定的 setState（同 ⌘K 那个 useMemo 的
       * 注释），刻意不列进依赖。
       */
      const hit = Object.entries(shortcutMap).find(
        ([id, accelerator]) =>
          accelerator &&
          keyCombo === accelerator &&
          SHORTCUT_BINDINGS.find((b) => b.id === id)?.scope === "app",
      );
      if (!hit) return;
      const [bindingId] = hit;
      const binding = SHORTCUT_BINDINGS.find((b) => b.id === bindingId);
      if (!binding) return;

      // 编辑器键表里自有键主的两条：焦点在编辑器内时让位给内核，防止双发
      if (EDITOR_OWNED_APP_KEYS.has(bindingId) && isFocusInsideNotesEditor())
        return;

      e.preventDefault();
      switch (bindingId) {
        // ⌘K 全局搜索
        case "command-palette":
          setIsCmdOpen((prev) => !prev);
          return;

        // ⌘B 折叠侧栏
        case "toggle-sidebar":
          if (!hasOuterSidebar) return;
          setIsSidebarOpen((prev) => !prev);
          return;

        case "open-settings":
          openSettings("general");
          return;

        case "cloud-sync-settings":
          openSettings("backup");
          return;

        // ⌘S 保存当前笔记：走 context 的统一入口，状态栏会给出已存/失败反馈。
        // 没有未保存改动时 saveNow 自己返回 clean，不打扰状态栏
        case "save-note":
          void saveNow();
          return;

        // ⌘N 新建笔记：别的模块下先切回笔记页再创建（与快捷键说明「其他模块下会先切过去」一致）
        case "new-note": {
          if (!isMarkdownActive) {
            onOpenTool("markdown-notes", () => setIsSidebarOpen(true));
          }
          handleCreateNote();
          return;
        }

        // ⌘E 导出当前笔记为 .md
        case "export-note":
          if (activeNote) void handleExport(activeNote);
          else showToast("当前没有可导出的笔记", "default");
          return;

        default:
          // 兜底：存储里可能残留已下线绑定的键值（如旧版 toggle-theme），
          // 但它们已不在 SHORTCUT_BINDINGS 里，上面按表过滤后到这里只会是
          // 上面 case 没覆盖的未接线动作 —— 保持不响应，绝不模拟「打开同名工具」切页
          return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    shortcutMap,
    onOpenTool,
    isMarkdownActive,
    hasOuterSidebar,
    hasFolderTree,
    activeNote,
    saveNow,
    handleCreateNote,
    handleExport,
    showToast,
  ]);

  // 订阅 macOS 系统顶部菜单栏派发的应用内动作
  useEffect(() => {
    if (platform.kind !== "electron" || !platform.native.onMenuAction) return;
    return platform.native.onMenuAction((action) => {
      switch (action) {
        case "command-palette":
          setIsCmdOpen(true);
          return;
        case "open-settings":
          openSettings("general");
          return;
        case "open-cloud-sync":
          openSettings("backup");
          return;
        case "check-updates":
          handleManualUpdateCheck();
          return;
        case "toggle-sidebar":
          if (hasOuterSidebar) setIsSidebarOpen((prev) => !prev);
          return;
        case "toggle-folder-tree":
          if (hasFolderTree) toggleFolderTree();
          return;
        case "save-note":
          void saveNow();
          return;
        case "new-note":
          if (!isMarkdownActive) {
            onOpenTool("markdown-notes", () => setIsSidebarOpen(true));
          }
          handleCreateNote();
          return;
        case "export-note":
          if (activeNote) void handleExport(activeNote);
          else showToast("当前没有可导出的笔记", "default");
          return;
      }
    });
  }, [
    handleManualUpdateCheck,
    hasOuterSidebar,
    hasFolderTree,
    toggleFolderTree,
    saveNow,
    isMarkdownActive,
    onOpenTool,
    handleCreateNote,
    activeNote,
    handleExport,
    showToast,
  ]);

  // 面包屑当前分类名称
  const currentCategoryName = useMemo(() => {
    if (isOverviewActive) return "概览";
    if (isMarkdownActive) {
      if (scope.type === "trash") return "回收站";
      if (scope.type === "bookmarks") return "收藏标星";
      if (scope.type === "folder" && scope.folderId) {
        const found = folders.find((f) => f.id === scope.folderId);
        return found ? found.name : "文件夹";
      }
      return "全部文档";
    }
    if (isSnippetsActive) return "代码片段";
    if (isCalendarActive) return "日历";
    if (isTranslateActive) return "文本翻译";
    if (isProxyActive) return "代理中心";
    if (isAiChatActive) return "AI 在线会话";
    // 电脑配置大模块：二级名跟随子工具，让人知道此刻看着哪张页面
    if (isSysSuiteActive) {
      return (
        computerSuiteTools.find((t) => t.id === suiteSubTool)?.name ??
        "电脑配置"
      );
    }
    if (isShareActive) {
      return shareApps.find((app) => app.id === shareApp)?.name ?? "共享";
    }
    if (isMarketBoardActive) return "行情看板";
    if (isDesignSystemActive) return "设计系统";
    if (isSettingsActive) {
      return (
        SETTINGS_SECTIONS.find((s) => s.id === settingsSection)?.label ??
        "通用与保存"
      );
    }
    return currentTool?.name || "工具箱";
  }, [
    isOverviewActive,
    isMarkdownActive,
    isCalendarActive,
    isSnippetsActive,
    isTranslateActive,
    isProxyActive,
    isAiChatActive,
    isSysSuiteActive,
    isShareActive,
    isMarketBoardActive,
    isDesignSystemActive,
    isSettingsActive,
    settingsSection,
    suiteSubTool,
    shareApp,
    scope,
    folders,
    currentTool,
  ]);

  // 外层二级侧栏是否实际可见
  const sidebarVisible = hasOuterSidebar && isSidebarOpen;
  const folderTreeOffsetPct = hasFolderTree && isFolderTreeOpen ? 15 : 0;
  const targetSidebarPct = useMemo(
    () => Math.min(55, Math.max(15, workspaceSidebarPct + folderTreeOffsetPct)),
    [workspaceSidebarPct, folderTreeOffsetPct],
  );

  /*
   * 当折叠开关、路由或目录树展开状态变化时，在浏览器 paint 之前同步驱动 ResizablePanel：
   * 若放在 useEffect 里，切路由首帧会先按旧宽度绘制（左边留空或右侧被挤窄），
   * 下一帧 collapse/expand/resize 生效时再猛地收缩/弹开，肉眼会看到明显的收缩闪烁。
   */
  useLayoutEffect(() => {
    const panel = sidebarPanelRef.current;
    if (!panel) return;
    if (!sidebarVisible) {
      if (!panel.isCollapsed()) panel.collapse();
    } else {
      if (panel.isCollapsed()) panel.expand();
      if (
        !isDraggingSidebarRef.current &&
        Math.abs(panel.getSize() - targetSidebarPct) > 0.1
      ) {
        panel.resize(targetSidebarPct);
      }
    }
  }, [sidebarVisible, targetSidebarPct]);

  const handleResetSidebarWidth = useCallback(() => {
    resetSidebarWidthStore();
    setIsSidebarOpen(true);
    sidebarPanelRef.current?.expand();
    sidebarPanelRef.current?.resize(23);
  }, [resetSidebarWidthStore]);

  /* ================= 移动端专属精简外壳（仅保留：笔记 / 翻译 / 剪贴板 / 互传 / 代理 + 设置） ================= */
  if (isMobileShell) {
    const mobileTitle =
      activeTabId === "markdown-notes"
        ? activeNote?.title || "笔记"
        : activeTabId === "text-translate"
          ? "翻译"
          : activeTabId === "lan-transfer"
            ? "局域网互传"
            : activeTabId === shareSuiteId
              ? "共享"
              : activeTabId === "network-proxy"
              ? "代理"
              : activeTabId === "settings"
                ? "设置"
                : "devNotes";

    return (
      <div className="route-view-enter relative h-[100dvh] w-screen overflow-hidden bg-desk text-ink font-sans flex flex-col antialiased select-none">
        {/* 顶部紧凑栏（预留刘海安全区） */}
        <header className="relative z-30 flex-shrink-0 flex items-center justify-between gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 bg-glass-strong border-b border-line-soft backdrop-blur-[18px]">
          <div className="flex items-center gap-2 min-w-0">
            {isMarkdownActive && (
              <button
                type="button"
                onClick={() => setMobileNotesDrawerOpen((v) => !v)}
                className="w-8 h-8 rounded-[9px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-wash transition-colors"
                aria-label="打开笔记目录"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}
            <span className="text-sm font-semibold text-ink truncate">
              {mobileTitle}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => openSettings("backup")}
              className="w-8 h-8 rounded-[9px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-wash transition-colors"
              aria-label="云端同步"
            >
              <Cloud className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                isSettingsActive ? closeSettings() : openSettings("general")
              }
              className={`w-8 h-8 rounded-[9px] flex items-center justify-center transition-colors ${
                isSettingsActive
                  ? "bg-cobalt-wash text-cobalt"
                  : "text-ink-muted hover:text-ink hover:bg-wash"
              }`}
              aria-label="系统设置"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* 中间全宽内容画布：仅挂载移动端允许的五项与设置 */}
        <main className="relative flex-1 min-h-0 overflow-hidden bg-sheet">
          <div ref={routeCanvasRef} className="absolute inset-0">
            <div
              className="h-full w-full"
              style={{
                display: isProxyActive || isSettingsActive || isShareActive ? "none" : "block",
              }}
            >
              <ToolPage
                toolId={
                  MOBILE_ALLOWED_ROUTES.has(activeTabId) &&
                  activeTabId !== "network-proxy" &&
                  activeTabId !== "settings"
                    ? activeTabId
                    : "markdown-notes"
                }
              />
            </div>

            {(shareVisited || isShareActive) && (
              <div
                className="absolute inset-0"
                style={{ display: isShareActive ? "block" : "none" }}
              >
                <Suspense fallback={<LazyModuleFallback />}>
                  <ShareSuite
                    subApp={shareApp}
                    onSelect={handleSelectShareApp}
                    isActive={isShareActive}
                  />
                </Suspense>
              </div>
            )}

            {(proxyVisited || isProxyActive) && (
              <div
                className="absolute inset-0 flex flex-col"
                style={{ display: isProxyActive ? "flex" : "none" }}
              >
                <div className="min-h-0 flex-1">
                  <Suspense fallback={<LazyModuleFallback />}>
                    <ProxyPanel />
                  </Suspense>
                </div>
              </div>
            )}

            {(settingsVisited || isSettingsActive) && (
              <div
                className="absolute inset-0"
                style={{ display: isSettingsActive ? "block" : "none" }}
              >
                <Suspense fallback={<LazyModuleFallback />}>
                  <SettingsModal
                    open={isSettingsActive}
                    section={settingsSection}
                    onSectionChange={setSettingsSection}
                    onClose={closeSettings}
                    onResetSidebarWidth={handleResetSidebarWidth}
                  />
                </Suspense>
              </div>
            )}
          </div>

          {/* 笔记侧栏抽屉：只在笔记页点左上角时滑出，选完笔记后可关闭 */}
          {isMarkdownActive && mobileNotesDrawerOpen && (
            <div
              className="fixed inset-0 z-40 flex bg-ink/25 backdrop-blur-[2px]"
              onClick={() => setMobileNotesDrawerOpen(false)}
            >
              <div
                className="h-full w-[82vw] max-w-[320px] bg-sheet border-r border-line shadow-float overflow-hidden flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                <NotesSidebar
                  onCollapse={() => setMobileNotesDrawerOpen(false)}
                  isFolderTreeOpen={false}
                  onToggleFolderTree={() => {}}
                />
              </div>
            </div>
          )}
        </main>

        {/* 底部 4-Tab 固定导航栏（预留底部手势条安全区） */}
        <nav
          aria-label="移动端主导航"
          className="relative z-30 flex-shrink-0 grid grid-cols-4 border-t border-line-soft bg-glass-strong backdrop-blur-[18px] px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
        >
          {MOBILE_NAV_ITEMS.map((item) => {
            const active = activeTabId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenTool(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-[9px] transition-colors ${
                  active ? "text-cobalt font-semibold" : "text-ink-muted"
                }`}
              >
                <ToolIcon toolId={item.id} className="w-[18px] h-[18px]" />
                <span className="text-[11px] leading-tight">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    );
  }

  return (
    // 内联 100dvh/100vw 而不是 h-screen/w-screen：移动端 WebView 里 100vh 不扣状态栏与地址栏
    <div className="route-view-enter relative h-[100dvh] w-screen overflow-hidden bg-desk text-ink font-sans flex flex-col antialiased select-none">
      {/* 台面光斑：玻璃顶栏和主画布背后得有颜色才“透”得出来 */}
      <div className="cf-backdrop" aria-hidden="true">
        <span className="cf-orb" />
      </div>

      {/* 顶栏：悬浮玻璃胶囊，整条可拖窗口 */}
      <div className="relative z-30 flex-shrink-0 flex items-center gap-3 px-4 pt-3 pb-3 drag-region select-none">
        {/* 悬浮玻璃胶囊：固定 1px 透明边框占位，确保四套主题切换时顶栏与内容区零像素抖动 */}
        <header className="rounded-full bg-glass border border-transparent shadow-float backdrop-blur-[22px] backdrop-saturate-[1.6] h-11 px-2 flex items-center justify-between flex-1 min-w-0">
          {/* 左侧：macOS 红绿灯 + 侧栏折叠 + 面包屑 */}
          <div className="no-drag flex items-center gap-2 min-w-0">
            <div className="flex items-center pl-1 pr-1">
              <WindowControls />
            </div>

            {/* 侧边栏折叠按钮 (⌘B) */}
            <button
              type="button"
              disabled={!hasOuterSidebar}
              onClick={() => {
                if (!hasOuterSidebar) return;
                setIsSidebarOpen((prev) => !prev);
              }}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${!hasOuterSidebar
                ? "text-faint/60 cursor-not-allowed"
                : isSidebarOpen
                  ? "bg-cobalt-wash text-cobalt cursor-pointer"
                  : "text-ink-muted hover:text-ink hover:bg-[rgba(17,21,28,0.05)] cursor-pointer"
                }`}
              title={
                !hasOuterSidebar
                  ? "当前页面无需外层侧边栏"
                  : isSidebarOpen
                    ? "收起侧边栏 (⌘B)"
                    : "展开侧边栏 (⌘B)"
              }
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>

            {/* 二级目录扩展按钮 (⌥⌘D) */}
            <button
              type="button"
              disabled={!hasFolderTree}
              onClick={() => {
                if (!hasFolderTree) return;
                toggleFolderTree();
              }}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${!hasFolderTree
                ? "text-faint/60 cursor-not-allowed"
                : isFolderTreeOpen
                  ? "bg-cobalt-wash text-cobalt cursor-pointer"
                  : "text-ink-muted hover:text-ink hover:bg-[rgba(17,21,28,0.05)] cursor-pointer"
                }`}
              title={
                !hasFolderTree
                  ? "当前页面无二级分类目录树"
                  : isFolderTreeOpen
                    ? "收起二级目录 (⌥⌘D)"
                    : "展开二级目录 (⌥⌘D)"
              }
            >
              <FolderTree className="w-3.5 h-3.5" />
            </button>

            {/* 面包屑导航与就地重命名 */}
            <div className="ml-2 min-w-0 flex items-center gap-1.5 text-xs text-ink-muted whitespace-nowrap overflow-hidden">
              <span>
                {isOverviewActive
                  ? "工作区"
                  : isMarkdownActive
                    ? "知识库"
                    : isCalendarActive
                      ? "日历"
                      : isSnippetsActive
                        ? "片段库"
                        : isTranslateActive
                          ? "翻译中心"
                          : isProxyActive
                            ? "网络代理"
                            : isAiChatActive
                              ? "智聊"
                              : isSysSuiteActive
                                ? "电脑配置"
                                : isShareActive
                                  ? "共享"
                                  : isMarketBoardActive
                                  ? "行情"
                                  : isDesignSystemActive
                                    ? "设计系统"
                                    : isSettingsActive
                                      ? "系统设置"
                                      : "工具箱"}
              </span>
              <span>/</span>
              <span className="text-notion-ink font-medium">
                {currentCategoryName}
              </span>
              {isMarkdownActive && activeNote && (
                <>
                  <span>/</span>
                  {isEditingTitle ? (
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={tempTitle}
                      onChange={(e) => setTempTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleTitleCommit();
                        if (e.key === "Escape") setIsEditingTitle(false);
                      }}
                      onBlur={handleTitleCommit}
                      className="h-6 px-1.5 text-xs font-semibold rounded bg-white border border-notion-char outline-none text-notion-ink min-w-[120px]"
                      autoFocus
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setTempTitle(activeNote.title || "");
                        setIsEditingTitle(true);
                      }}
                      className="text-notion-ink font-bold truncate max-w-[200px] hover:underline flex items-center gap-1 cursor-pointer"
                      title="双击或点击重命名"
                    >
                      <span className="truncate">
                        {activeNote.title || "未命名笔记"}
                      </span>
                      <Pencil className="w-2.5 h-2.5 text-notion-muted" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 右侧：全局搜索框 (⌘K) + 快捷工具图标组 | 系统区 */}
          <div className="no-drag flex items-center gap-1.5 flex-shrink-0">
            {/* 全局命令搜索（⌘K） */}
            <button
              type="button"
              onClick={() => setIsCmdOpen(true)}
              className="h-7 pl-2.5 pr-1.5 flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/70 border border-line text-ink-muted hover:text-ink transition-colors cursor-pointer"
              title="全局命令搜索 (⌘K)"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="text-xs whitespace-nowrap">搜索工具、命令…</span>
              <kbd className="inline-flex shrink-0 items-center justify-center h-[18px] min-w-[18px] px-[5px] rounded-[5px] font-mono text-[10.5px] leading-none text-ink-muted bg-wash border border-[rgba(17,21,28,0.06)] whitespace-nowrap">⌘K</kbd>
            </button>

            {/* 桌面端常驻快捷工具（纯图标幽灵圆按钮，与右侧系统区保持统一视觉语言） */}
            {platform.kind === "electron" && (
              <>
                <Tooltip placement="bottom" content="截图到剪贴板">
                  <button
                    type="button"
                    onClick={() => void platform.native.startScreenshot?.()}
                    className="w-7 h-7 grid place-items-center rounded-full text-ink-muted hover:text-ink hover:bg-white/70 transition-colors cursor-pointer"
                    aria-label="截图到剪贴板"
                  >
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                </Tooltip>
                <Tooltip placement="bottom" content="剪贴板历史">
                  <button
                    type="button"
                    onClick={() => void platform.native.clipboardOpen?.()}
                    className="w-7 h-7 grid place-items-center rounded-full text-ink-muted hover:text-ink hover:bg-white/70 transition-colors cursor-pointer"
                    aria-label="剪贴板历史"
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                  </button>
                </Tooltip>
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-3.5 w-px bg-line flex-shrink-0"
                />
              </>
            )}

            {/* 检查更新 / 云同步 / 设置 / 头像 */}
            {platform.kind === "electron" && (
              <Tooltip
                placement="bottom"
                content={
                  isUpdateReady
                    ? `新版本 v${updateReadyVersion} 已就绪，点击查看并安装`
                    : updateState.state === "checking"
                      ? "正在检查更新…"
                      : updateState.state === "downloading"
                        ? `正在下载新版本${updateState.percent != null ? ` (${updateState.percent}%)` : "…"}`
                        : updateState.state === "available"
                          ? `发现新版本 v${updateState.version ?? ""}，准备下载…`
                          : "检查更新"
                }
              >
                <button
                  type="button"
                  onClick={handleManualUpdateCheck}
                  className={`relative w-7 h-7 grid place-items-center rounded-full transition-colors cursor-pointer ${
                    isUpdateReady
                      ? "bg-cobalt-wash text-cobalt hover:bg-cobalt-wash/80"
                      : updateState.state === "checking" ||
                          updateState.state === "downloading" ||
                          updateState.state === "available"
                        ? "text-cobalt hover:bg-white/70"
                        : "text-ink-muted hover:text-ink hover:bg-white/70"
                  }`}
                  aria-label="检查更新"
                >
                  {isUpdateReady ? (
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                  ) : (
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        updateState.state === "checking" ? "animate-spin" : ""
                      }`}
                    />
                  )}
                  {isUpdateReady && (
                    <span className="absolute right-0.5 top-0.5 w-1.5 h-1.5 rounded-full bg-jade ring-2 ring-white animate-pulse" />
                  )}
                  {(updateState.state === "downloading" ||
                    updateState.state === "available") &&
                    !isUpdateReady && (
                      <span className="absolute right-1 top-1 w-1.5 h-1.5 rounded-full bg-cobalt" />
                    )}
                </button>
              </Tooltip>
            )}
            <Tooltip placement="bottom" content="云端同步设置">
              <button
                type="button"
                onClick={() => openSettings("backup")}
                onMouseEnter={() => prefetchRouteChunk("settings")}
                onPointerDown={() => prefetchRouteChunk("settings")}
                className="relative w-7 h-7 grid place-items-center rounded-full text-ink-muted hover:text-ink hover:bg-white/70 transition-colors cursor-pointer"
                aria-label="云端同步设置"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span className="absolute right-1 top-1 w-1.5 h-1.5 rounded-full bg-jade" />
              </button>
            </Tooltip>
            <Tooltip
              placement="bottom"
              content={
                isUpdateReady
                  ? "新版本已就绪，点击打开设置安装"
                  : "系统设置 (⌘,)"
              }
            >
              <button
                type="button"
                onClick={() => openSettings("general")}
                onMouseEnter={() => prefetchRouteChunk("settings")}
                onPointerDown={() => prefetchRouteChunk("settings")}
                className="relative w-7 h-7 grid place-items-center rounded-full text-ink-muted hover:text-ink hover:bg-white/70 transition-colors cursor-pointer"
                aria-label="设置"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <UserAvatarControl
              onOpenCloudSettings={() => openSettings("backup")}
            />
          </div>
        </header>
      </div>

      {/* ================= 下方主体：左侧窄导航 + 侧边栏 + 主画布 ================= */}
      <div className="flex-1 flex flex-row overflow-hidden min-h-0">
        {/*
         * 窄导航：固定 152px 的一列名字（图标 + 文字同行、右对齐），不做折叠动画。
         * 更窄的图标栏在窄窗口里认不出「代理 / 翻译 / 代码」，名字铺开更直接；
         * 侧边栏宽度本来就按百分比折算，这一列不吃画布宽度。
         */}
        <aside className="w-[168px] flex flex-col py-2 px-2.5 justify-between gap-3 flex-shrink-0 z-30 select-none">
          <nav className="flex-1 min-h-0 w-full flex flex-col gap-0.5 overflow-y-auto no-scrollbar">
            {RAIL_ITEMS.map((item) => {
              const isActive =
                (item.kind === "collection" ? "tool-collection" : item.id) ===
                activeRouteId;

              // 工具集合不是普通路由：点击恢复最近工具、右键列已开标签
              if (item.kind === "collection") {
                return (
                  <Tooltip
                    key="tool-collection"
                    placement="right"
                    content={item.tooltip}
                  >
                    <RailButton
                      label={item.label}
                      active={isActive}
                      onClick={handleOpenToolCollection}
                      onPrefetch={() =>
                        prefetchRouteChunk(
                          lastActiveToolId || openedToolTabs[0] || "json-toolbox",
                        )
                      }
                      onContextMenu={(e) => openRouteMenu("tool-collection", e)}
                    >
                      <Boxes className="w-5 h-5" />
                    </RailButton>
                  </Tooltip>
                );
              }

              return (
                <Tooltip key={item.id} placement="right" content={item.tooltip}>
                  <RailButton
                    label={item.label}
                    active={isActive}
                    onClick={() => handleSelectRoute(item)}
                    onPrefetch={() => prefetchRouteChunk(item.id)}
                    onContextMenu={
                      item.hasRouteMenu
                        ? (e) => openRouteMenu(item.id as RouteMenuId, e)
                        : undefined
                    }
                  >
                    <ToolIcon toolId={item.id} className="w-5 h-5" />
                  </RailButton>
                </Tooltip>
              );
            })}
          </nav>

          {/* 底部固定入口已移除（云同步 / 设置）：设置走顶栏与 ⌘,，同步入口在设置弹窗里 */}
        </aside>

        {/* 画布是一张浮起的大玻璃瓷片：固定 1px 透明边框占位，确保四套主题切换时画布零像素位移 */}
        <main className="rounded-[22px] mr-4 mb-4 border border-transparent bg-[radial-gradient(720px_260px_at_100%_-8%,rgba(99,132,255,0.12),rgba(99,132,255,0)_68%),radial-gradient(520px_220px_at_0%_0%,rgba(120,224,205,0.08),rgba(120,224,205,0)_70%),var(--cf-glass-strong)] shadow-float flex-1 flex flex-row overflow-hidden min-w-0 relative">
          <ResizablePanelGroup
            direction="horizontal"
            className="h-full w-full overflow-hidden rounded-[inherit]"
          >
            {/* ================= 2. 侧边栏 ResizablePanel（统一接管笔记/智聊/代码/电脑配置/工具箱） ================= */}
            <ResizablePanel
              ref={sidebarPanelRef}
              defaultSize={sidebarVisible ? targetSidebarPct : 0}
              minSize={hasFolderTree && isFolderTreeOpen ? 26 : 15}
              maxSize={hasFolderTree && isFolderTreeOpen ? 55 : 42}
              collapsible
              collapsedSize={0}
              onCollapse={() => {
                if (hasOuterSidebar) setIsSidebarOpen(false);
              }}
              onExpand={() => {
                if (hasOuterSidebar) setIsSidebarOpen(true);
              }}
              onResize={(size) => {
                if (!sidebarVisible || !isDraggingSidebarRef.current) return;
                if (size > 8) {
                  setWorkspaceSidebarPct(
                    Math.round((size - folderTreeOffsetPct) * 10) / 10,
                  );
                }
              }}
              className={`h-full overflow-hidden z-20 ${sidebarVisible ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
            >
              {/* 笔记侧栏保活：切走工具时不卸载组件，切回笔记即刻呈现 */}
              <div
                className="h-full w-full flex flex-row overflow-hidden"
                style={{
                  display: isMarkdownActive ? "flex" : "none",
                }}
              >
                {(notesSidebarVisited || isMarkdownActive) && (
                  <NotesSidebar
                    onCollapse={() => setIsSidebarOpen(false)}
                    isFolderTreeOpen={isFolderTreeOpen}
                    onToggleFolderTree={toggleFolderTree}
                  />
                )}
              </div>

              {/* 智聊会话侧栏保活：接入全局 Resizable 与 ⌘B 折叠 */}
              <div
                className="h-full w-full flex flex-row overflow-hidden"
                style={{
                  display: isAiChatActive ? "flex" : "none",
                }}
              >
                {(aiSidebarVisited || isAiChatActive) && <AiChatSidebar />}
              </div>

              {/* 代码片段侧栏保活 */}
              <div
                className="h-full w-full flex flex-row overflow-hidden"
                style={{
                  display: isSnippetsActive ? "flex" : "none",
                }}
              >
                {(snippetsSidebarVisited || isSnippetsActive) && (
                  <SnippetsSidebar
                    onCollapse={() => setIsSidebarOpen(false)}
                    isFolderTreeOpen={isFolderTreeOpen}
                    onToggleFolderTree={toggleFolderTree}
                  />
                )}
              </div>

              {/* 常规工具箱视图：只在工具集合激活时渲染与展示 */}
              <div
                className="h-full w-full flex flex-row overflow-hidden"
                style={{
                  display: isToolCollectionActive ? "flex" : "none",
                }}
              >
                <WorkspaceSidebar>
                  <WorkspaceTreePanel
                    open={isFolderTreeOpen}
                    title="工具分类"
                  >
                    {toolCategories.map((cat) => {
                      const isSelected = toolCategory === cat.id;
                      const initialBadge = cat.name.slice(0, 1) || "全";
                      const count =
                        cat.id === "all"
                          ? tools.length
                          : tools.filter((t) => t.category === cat.id).length;

                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setToolCategory(cat.id)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer rounded-lg ${isSelected
                            ? "bg-notion-200 text-notion-ink font-bold shadow-2xs"
                            : "text-notion-muted hover:text-notion-ink hover:bg-[#EAEAE7]/60"
                            }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected
                                ? "bg-notion-char text-white"
                                : "bg-notion-200 text-notion-ink"
                                }`}
                            >
                              {initialBadge}
                            </span>
                            <span className="truncate">{cat.name}</span>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-notion-muted">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </WorkspaceTreePanel>

                  <WorkspaceListPanel
                    header={
                      <WorkspaceSearchInput
                        value={toolSearch}
                        onChange={setToolSearch}
                        placeholder="搜索工具..."
                      />
                    }
                  >
                    {groupedToolList.map((group) => (
                      <div key={group.id} className="mb-1.5">
                        {/* 粘性分组头：滚动时钉在列表顶部，扫到哪组一目了然 */}
                        <div className="z-10 px-2.5 py-1 flex items-center justify-between rounded-md mb-1.5">
                          <span className="text-[11px] font-extrabold text-notion-ink tracking-wider">
                            {group.name}
                          </span>
                          <span className="text-[10px] font-mono text-notion-faint">
                            {group.items.length}
                          </span>
                        </div>
                        {group.items.map((tool) => {
                          const isSelected = activeTabId === tool.id;
                          return (
                            <div
                              key={tool.id}
                              onClick={() => onOpenTool(tool.id)}
                              onMouseEnter={() => prefetchToolChunk(tool.id)}
                              onFocus={() => prefetchToolChunk(tool.id)}
                              onPointerDown={() => prefetchToolChunk(tool.id)}
                              className={`group relative px-2.5 py-2 rounded-lg transition-all cursor-pointer flex items-center gap-2.5 ${isSelected
                                ? "bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_1px_rgba(0,0,0,0.02)] ring-1 ring-black/[0.08]"
                                : "bg-transparent hover:bg-black/[0.035] text-notion-ink"
                                }`}
                            >
                              <div
                                className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${isSelected
                                  ? "bg-notion-char text-white"
                                  : "bg-black/[0.04] text-notion-muted group-hover:text-notion-ink"
                                  }`}
                              >
                                <ToolIcon
                                  toolId={tool.id}
                                  className="w-3.5 h-3.5"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <h4
                                  className={`text-xs truncate ${isSelected
                                    ? "font-semibold text-notion-ink"
                                    : "font-normal text-notion-ink"
                                    }`}
                                >
                                  {tool.name}
                                </h4>
                                <p className="text-[11px] line-clamp-1 mt-0.5 text-notion-muted">
                                  {tool.description}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                    {filteredToolList.length === 0 && (
                      <p className="py-10 text-center text-xs text-notion-faint">
                        没有匹配的工具 —— 换个关键词试试
                      </p>
                    )}
                  </WorkspaceListPanel>
                </WorkspaceSidebar>
              </div>
            </ResizablePanel>

            <ResizableHandle
              variant="line"
              withHandle
              disabled={!sidebarVisible}
              onDragging={(dragging) => {
                isDraggingSidebarRef.current = dragging;
              }}
              onDoubleClick={handleResetSidebarWidth}
              title="拖动调整侧栏宽度 · 双击恢复默认"
              className={!sidebarVisible ? "hidden" : ""}
            />

            {/* ================= 3. 右侧主画布 ResizablePanel ================= */}
            <ResizablePanel
              defaultSize={sidebarVisible ? 100 - targetSidebarPct : 100}
              minSize={40}
              className="h-full min-w-0 overflow-hidden"
            >
              <div
                data-tool-canvas
                className="flex-1 flex flex-col bg-transparent overflow-hidden min-w-0 relative h-full select-text"
              >
                {/* 中间内容画布：挂载工具主页面（标题栏已并入各工具 ToolShell 自己的底部状态栏） */}
                <div
                  ref={routeCanvasRef}
                  className="flex-1 overflow-hidden relative"
                >
                  <div className="absolute inset-0">
                    {/* 工具集合的 Keep-Alive 宿主：电脑配置大模块激活时整体藏起来，
                    内部所有已开工具的状态不丢 */}
                    <div
                      className="h-full w-full"
                      style={{
                        display:
                          isSysSuiteActive || isShareActive || isMarketBoardActive || isGitWorkbenchActive || isProxyActive || isDesignSystemActive || isSettingsActive
                            ? "none"
                            : "block",
                      }}
                    >
                      <ToolPage toolId={activeTabId} />
                    </div>

                    {/* 网络代理独立页面：首次激活同帧即挂载，挂载后常驻保活 */}
                    {(proxyVisited || isProxyActive) && (
                      <div
                        className="absolute inset-0 flex flex-col bg-white/45 "
                        style={{ display: isProxyActive ? "flex" : "none" }}
                      >
                        <div className="min-h-0 flex-1">
                          <Suspense fallback={<LazyModuleFallback />}>
                            <ProxyPanel />
                          </Suspense>
                        </div>
                      </div>
                    )}

                    {/* 工作区概览：首屏。挂载后常驻保活，切回笔记再回来时滚动位置还在 */}
                    {(overviewVisited || isOverviewActive) && (
                      <div
                        className="absolute inset-0 overflow-hidden bg-white/0"
                        style={{ display: isOverviewActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <WorkspaceOverview onOpenTool={onOpenTool} isActive={isOverviewActive} />
                        </Suspense>
                      </div>
                    )}

                    {/* 电脑配置大模块：首次激活同帧即挂载，挂载后常驻保活 */}
                    {(suiteVisited || isSysSuiteActive) && (
                      <div
                        className="absolute inset-0"
                        style={{ display: isSysSuiteActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <ComputerSuite
                            subTool={suiteSubTool}
                            onSelect={handleSelectSuiteTool}
                            isActive={isSysSuiteActive}
                          />
                        </Suspense>
                      </div>
                    )}
                    {/* 共享大模块：顶部胶囊切换局域网互传 / 键鼠共享，首次激活即挂载，常驻保活 */}
                    {(shareVisited || isShareActive) && (
                      <div
                        className="absolute inset-0"
                        style={{ display: isShareActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <ShareSuite
                            subApp={shareApp}
                            onSelect={handleSelectShareApp}
                            isActive={isShareActive}
                          />
                        </Suspense>
                      </div>
                    )}
                    {(marketBoardVisited || isMarketBoardActive) && (
                      <div
                        className="absolute inset-0"
                        style={{ display: isMarketBoardActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <MarketBoard isActive={isMarketBoardActive} />
                        </Suspense>
                      </div>
                    )}

                    {(isGitWorkbenchActive) && (
                      <div className="absolute inset-0" style={{ display: isGitWorkbenchActive ? "block" : "none" }}>
                        <Suspense fallback={<LazyModuleFallback />}>
                          <GitWorkbench isActive={isGitWorkbenchActive} />
                        </Suspense>
                      </div>
                    )}

                    {/* 设计系统展示页：首次激活同帧即挂载，挂载后常驻保活 */}
                    {(designSystemVisited || isDesignSystemActive) && (
                      <div
                        className="absolute inset-0"
                        style={{ display: isDesignSystemActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <DesignSystemLab />
                        </Suspense>
                      </div>
                    )}

                    {/* 系统设置独立路由页：首次激活同帧即挂载，挂载后常驻保活 */}
                    {(settingsVisited || isSettingsActive) && (
                      <div
                        className="absolute inset-0"
                        style={{ display: isSettingsActive ? "block" : "none" }}
                      >
                        <Suspense fallback={<LazyModuleFallback />}>
                          <SettingsModal
                            open={isSettingsActive}
                            section={settingsSection}
                            onSectionChange={setSettingsSection}
                            onClose={closeSettings}
                            onResetSidebarWidth={handleResetSidebarWidth}
                          />
                        </Suspense>
                      </div>
                    )}
                  </div>
                </div>

                {/*
             * 更新就绪横幅：悬浮在内容区顶部中央，不挤占布局。
             * 左下角 toast 几秒就消失、齿轮上的小绿点太隐蔽，用户反馈根本注意不到 ——
             * 换成常驻深色横幅 + 一键安装按钮，「稍后」只对当前版本生效，
             * 下一个版本到来时重新弹出。
             */}
                {isUpdateReady && dismissedUpdateVersion !== updateReadyVersion && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 animate-in fade-in slide-in-from-top-2 duration-200 max-w-[90%]">
                    <div className="flex items-center gap-3 pl-3.5 pr-1.5 py-1.5 rounded-2xl bg-notion-char text-white shadow-lg shadow-black/20">
                      <Sparkles size={14} className="text-amber-300 shrink-0" />
                      <div className="text-xs whitespace-nowrap">
                        <span className="font-semibold">
                          新版本 v{updateReadyVersion} 已就绪
                        </span>
                        <span className="text-white/55 ml-1.5 hidden sm:inline">
                          下载完成，重启即装
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => platform.native.installUpdate()}
                        className="h-7 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white text-xs font-semibold transition-all cursor-pointer shrink-0"
                      >
                        立即重启安装
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedUpdateVersion(updateReadyVersion)
                        }
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-white/45 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                        title="稍后提醒"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </main>
      </div>

      {/* ================= ⌘K 全局指令搜索弹窗 ================= */}
      {isCmdOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-xs z-50 flex items-start justify-center pt-24"
          onClick={() => setIsCmdOpen(false)}
        >
          <div
            className="w-[520px] max-w-[90vw] bg-white border border-notion-300 rounded-2xl shadow-xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-12 px-4 border-b border-notion-300 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-notion-muted" />
              <input
                ref={cmdInputRef}
                type="text"
                value={cmdSearch}
                onChange={(e) => setCmdSearch(e.target.value)}
                placeholder="搜索工具、模块或功能..."
                className="flex-1 text-sm bg-transparent outline-none text-notion-ink placeholder-notion-muted"
              />
              <span className="text-[10px] bg-notion-150 border border-notion-300 rounded px-1.5 py-0.5 text-notion-muted font-mono">
                ↑↓ 选择
              </span>
              <span className="text-[10px] bg-notion-150 border border-notion-300 rounded px-1.5 py-0.5 text-notion-muted font-mono">
                ⏎ 打开
              </span>
              <span className="text-[10px] bg-notion-150 border border-notion-300 rounded px-1.5 py-0.5 text-notion-muted font-mono">
                ESC 关闭
              </span>
            </div>

            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {cmdItems.map((item, i) => {
                const isActive = i === activeCmdIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    ref={isActive ? activeRowRef : undefined}
                    onMouseEnter={() => setActiveCmdIndex(i)}
                    onClick={item.run}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left transition-colors cursor-pointer group ${isActive ? "bg-notion-150" : ""
                      }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {item.isQuickAction ? (
                        <div className="w-6 h-6 rounded-lg bg-notion-char text-white flex items-center justify-center shrink-0 shadow-2xs">
                          {item.icon && <item.icon className="w-3.5 h-3.5" />}
                        </div>
                      ) : item.toolId ? (
                        <ToolIcon
                          toolId={item.toolId}
                          className="w-5 h-5 text-notion-ink shrink-0"
                        />
                      ) : (
                        item.icon && (
                          <item.icon className="w-5 h-5 text-notion-ink shrink-0" />
                        )
                      )}
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-semibold text-notion-ink truncate ${item.isQuickAction
                            ? "font-mono text-[13px] text-brand-600"
                            : ""
                            }`}
                        >
                          {item.name}
                        </div>
                        <div className="text-[11px] text-notion-muted truncate">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0 ml-2">
                      {item.badge && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-notion-char text-white font-mono">
                          {item.badge}
                        </span>
                      )}
                      <span
                        className={`text-[10px] text-notion-muted transition-opacity ${isActive
                          ? "opacity-100"
                          : "opacity-60 group-hover:opacity-100"
                          }`}
                      >
                        {item.kind}
                      </span>
                    </div>
                  </button>
                );
              })}
              {cmdItems.length === 0 && (
                <div className="py-8 text-center text-xs text-notion-muted">
                  没有匹配的结果
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
