import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { electronPersistStorage } from "./electronPersistStorage";
import {
  peekLegacyLocalJson,
  peekLegacyLocalString,
  purgeLegacyLocalKeys,
} from "./migrateLocalKey";
import { DEFAULT_ENABLED_APP_TOOLS } from "../utils/aiAppTools/catalog";
import {
  DEFAULT_APP_THEME,
  normalizeAppTheme,
  type AppThemeId,
} from "../utils/appTheme";

const PERSIST_NAME = "ui-prefs-persist-v1";

const LEGACY_KEYS = [
  "devnotes-foldertree-open",
  "devnotes-suite-sub-tool",
  "devnotes-opened-tool-tabs",
  "devnotes-last-tool-id",
  "fehelper-editor-mode",
  "fehelper-editor-view",
  "fehelper-editor-zoom",
  "fehelper-code-theme",
  "fehelper-editor-split",
  "text-translate-primary-lang",
  "fehelper-speech-settings",
  "fehelper-speedtest-history",
  "fehelper-usage-stats",
  "fehelper-theme",
] as const;

export type EditorMode = "rich" | "source" | string;
export type EditorViewMode = string;

type UiPrefsState = {
  folderTreeOpen: boolean;
  suiteSubTool: string;
  /** 共享模块内当前子应用（lan-transfer / deskflow） */
  shareApp: string;
  openedToolTabs: string[];
  lastToolId: string;
  editorMode: string;
  editorView: string;
  editorZoom: number;
  codeBlockTheme: string;
  editorSplit: number;
  primaryLang: string;
  speechSettings: Record<string, unknown>;
  speedtestHistory: unknown[];
  usageStats: Record<string, unknown>;
  /**
   * 工具页双栏比例（左栏占比 0~1），按 SplitPane 的 storageKey 各存一份。
   * 与 editorSplit（编辑器分屏）分开：那是编辑器自己的视图状态，
   * 这里是通用组件记住的布局，两边不该串键
   */
  splitRatios: Record<string, number>;
  /**
   * 外层左侧三级记录列表栏宽度占比（百分比 15~42，默认 23 ≈ 288px）。
   * 供 DashboardLayout 的 ResizablePanelGroup 持久化，并在设置页一键重置。
   */
  workspaceSidebarPct: number;
  /**
   * 智聊「应用工具」勾选清单（工具 name）。
   * 空数组 = 本轮不带任何 tools；默认见 DEFAULT_ENABLED_APP_TOOLS。
   */
  enabledAiAppTools: string[];
  /**
   * 外观主题：glass（毛玻璃默认）/ macaron（马卡龙触感）。
   * 毛玻璃走 src/glass.css 默认值；马卡龙覆盖层在 src/macaron.css 下按
   * html[data-app-theme="macaron"] 严格隔离。
   */
  appTheme: AppThemeId;
  /** 自定义云端头像（WebP Data URL，仅在配置并开启云同步时展示与上传） */
  userAvatar: string;
  _hasHydrated: boolean;
  setHasHydrated: (v: boolean) => void;
  setFolderTreeOpen: (v: boolean) => void;
  setSuiteSubTool: (id: string) => void;
  setShareApp: (id: string) => void;
  setOpenedToolTabs: (tabs: string[]) => void;
  setLastToolId: (id: string) => void;
  setEditorMode: (mode: string) => void;
  setEditorView: (mode: string) => void;
  setEditorZoom: (zoom: number) => void;
  setCodeBlockTheme: (id: string) => void;
  setEditorSplit: (ratio: number) => void;
  setPrimaryLang: (lang: string) => void;
  setSpeechSettings: (settings: Record<string, unknown>) => void;
  setSpeedtestHistory: (history: unknown[]) => void;
  clearSpeedtestHistory: () => void;
  setUsageStats: (stats: Record<string, unknown>) => void;
  setSplitRatio: (key: string, ratio: number) => void;
  setWorkspaceSidebarPct: (pct: number) => void;
  resetSidebarWidth: () => void;
  setEnabledAiAppTools: (names: string[]) => void;
  toggleAiAppTool: (name: string, on?: boolean) => void;
  setAppTheme: (theme: AppThemeId) => void;
  setUserAvatar: (avatar: string) => void;
};

function adoptLegacy(partial: Partial<UiPrefsState>): Partial<UiPrefsState> {
  const next = { ...partial };

  const folder = peekLegacyLocalString("devnotes-foldertree-open");
  if (folder != null) next.folderTreeOpen = folder === "true";

  const suite = peekLegacyLocalString("devnotes-suite-sub-tool");
  if (suite) next.suiteSubTool = suite;

  const tabs = peekLegacyLocalJson<string[]>("devnotes-opened-tool-tabs");
  if (Array.isArray(tabs) && tabs.length) next.openedToolTabs = tabs.slice(0, 6);

  const last = peekLegacyLocalString("devnotes-last-tool-id");
  if (last) next.lastToolId = last;

  const mode = peekLegacyLocalString("fehelper-editor-mode");
  if (mode) next.editorMode = mode;

  const view = peekLegacyLocalString("fehelper-editor-view");
  if (view) next.editorView = view;

  const zoomRaw = peekLegacyLocalString("fehelper-editor-zoom");
  if (zoomRaw != null) {
    const z = Number(zoomRaw);
    if (Number.isFinite(z) && z > 0) next.editorZoom = z;
  }

  const codeTheme = peekLegacyLocalString("fehelper-code-theme");
  if (codeTheme) next.codeBlockTheme = codeTheme;

  const splitRaw = peekLegacyLocalString("fehelper-editor-split");
  if (splitRaw != null) {
    const s = Number(splitRaw);
    // 新约定 0~1；旧 localStorage 写的是 20~80 的百分比整数
    if (Number.isFinite(s) && s > 0 && s < 1) next.editorSplit = s;
    else if (Number.isFinite(s) && s >= 20 && s <= 80) next.editorSplit = s / 100;
  }

  const lang = peekLegacyLocalString("text-translate-primary-lang");
  if (lang) next.primaryLang = lang;

  const speech = peekLegacyLocalJson<Record<string, unknown>>(
    "fehelper-speech-settings",
  );
  if (speech && typeof speech === "object") next.speechSettings = speech;

  const history = peekLegacyLocalJson<unknown[]>("fehelper-speedtest-history");
  if (Array.isArray(history)) next.speedtestHistory = history;

  const usage = peekLegacyLocalJson<Record<string, unknown>>(
    "fehelper-usage-stats",
  );
  if (usage && typeof usage === "object") next.usageStats = usage;

  purgeLegacyLocalKeys([...LEGACY_KEYS]);
  return next;
}

export const useUiPrefsStore = create<UiPrefsState>()(
  persist(
    (set) => ({
      folderTreeOpen: false,
      suiteSubTool: "sys-inspector",
      shareApp: "lan-transfer",
      openedToolTabs: ["json-toolbox"],
      lastToolId: "json-toolbox",
      editorMode: "milkdown",
      editorView: "split",
      editorZoom: 100,
      codeBlockTheme: "one-dark-pro",
      editorSplit: 0.5,
      primaryLang: "zh",
      speechSettings: {},
      speedtestHistory: [],
      usageStats: {},
      splitRatios: {},
      workspaceSidebarPct: 23,
      enabledAiAppTools: [...DEFAULT_ENABLED_APP_TOOLS],
      appTheme: DEFAULT_APP_THEME,
      userAvatar: "",
      _hasHydrated: false,
      setHasHydrated: (v) => set({ _hasHydrated: v }),
      setFolderTreeOpen: (folderTreeOpen) => set({ folderTreeOpen }),
      setSuiteSubTool: (suiteSubTool) => set({ suiteSubTool }),
      setShareApp: (shareApp) => set({ shareApp }),
      setOpenedToolTabs: (openedToolTabs) => set({ openedToolTabs }),
      setLastToolId: (lastToolId) => set({ lastToolId }),
      setEditorMode: (editorMode) => set({ editorMode }),
      setEditorView: (editorView) => set({ editorView }),
      setEditorZoom: (editorZoom) => set({ editorZoom }),
      setCodeBlockTheme: (codeBlockTheme) => set({ codeBlockTheme }),
      setEditorSplit: (editorSplit) => set({ editorSplit }),
      setPrimaryLang: (primaryLang) => set({ primaryLang }),
      setSpeechSettings: (speechSettings) => set({ speechSettings }),
      setSpeedtestHistory: (speedtestHistory) => set({ speedtestHistory }),
      clearSpeedtestHistory: () => set({ speedtestHistory: [] }),
      setUsageStats: (usageStats) => set({ usageStats }),
      // 比例来自 pointerup，不会高频触发，直接整体替换即可
      setSplitRatio: (key, ratio) =>
        set((s) => ({ splitRatios: { ...s.splitRatios, [key]: ratio } })),
      setWorkspaceSidebarPct: (pct) =>
        set({ workspaceSidebarPct: Math.max(15, Math.min(42, pct)) }),
      resetSidebarWidth: () =>
        set({ workspaceSidebarPct: 23, folderTreeOpen: false }),
      setAppTheme: (theme) =>
        set({ appTheme: normalizeAppTheme(theme) }),
      setUserAvatar: (userAvatar) => set({ userAvatar }),
      setEnabledAiAppTools: (enabledAiAppTools) =>
        set({
          enabledAiAppTools: [...new Set(enabledAiAppTools.filter(Boolean))],
        }),
      toggleAiAppTool: (name, on) =>
        set((s) => {
          const has = s.enabledAiAppTools.includes(name);
          const nextOn = on ?? !has;
          if (nextOn && has) return s;
          if (!nextOn && !has) return s;
          return {
            enabledAiAppTools: nextOn
              ? [...s.enabledAiAppTools, name]
              : s.enabledAiAppTools.filter((n) => n !== name),
          };
        }),
    }),
    {
      name: PERSIST_NAME,
      storage: createJSONStorage(() => electronPersistStorage),
      partialize: (s) => ({
        folderTreeOpen: s.folderTreeOpen,
        suiteSubTool: s.suiteSubTool,
        shareApp: s.shareApp,
        openedToolTabs: s.openedToolTabs,
        lastToolId: s.lastToolId,
        editorMode: s.editorMode,
        editorView: s.editorView,
        editorZoom: s.editorZoom,
        codeBlockTheme: s.codeBlockTheme,
        editorSplit: s.editorSplit,
        primaryLang: s.primaryLang,
        speechSettings: s.speechSettings,
        speedtestHistory: s.speedtestHistory,
        usageStats: s.usageStats,
        splitRatios: s.splitRatios,
        workspaceSidebarPct: s.workspaceSidebarPct,
        enabledAiAppTools: s.enabledAiAppTools,
        appTheme: s.appTheme,
        userAvatar: s.userAvatar,
      }),
      merge: (persisted, current) => {
        const raw =
          persisted && typeof persisted === "object"
            ? (persisted as Partial<UiPrefsState>)
            : {};
        const adopted = adoptLegacy(raw);
        // 早期版本可能没有 splitRatios / enabledAiAppTools：显式兜底
        const enabledAiAppTools = Array.isArray(raw.enabledAiAppTools)
          ? raw.enabledAiAppTools.filter(
              (n): n is string => typeof n === "string" && n.length > 0,
            )
          : current.enabledAiAppTools;
        // 存档里没有的新增只读工具（read_config）补进去：它默认开，老存档不该把它挡在外面。
        // 空数组是用户主动「清空」，尊重原样，不补。（每次合并都会跑，取消勾选后重开又会被补回，是有意为之）
        if (enabledAiAppTools.length > 0 && !enabledAiAppTools.includes("read_config")) {
          enabledAiAppTools.push("read_config");
        }
        return {
          ...current,
          ...adopted,
          splitRatios: raw.splitRatios ?? {},
          workspaceSidebarPct:
            typeof raw.workspaceSidebarPct === "number"
              ? Math.max(15, Math.min(42, raw.workspaceSidebarPct))
              : current.workspaceSidebarPct,
          enabledAiAppTools,
          // 旧版本存档没有 appTheme，或存有旧实验值（notion-warm / frosted-macaron），统一归一化
          appTheme:
            raw.appTheme !== undefined
              ? normalizeAppTheme(raw.appTheme)
              : current.appTheme,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (!state) {
          purgeLegacyLocalKeys([...LEGACY_KEYS]);
          return;
        }
        const adopted = adoptLegacy({});
        state.setHasHydrated(true);
        if (adopted.folderTreeOpen != null)
          state.setFolderTreeOpen(Boolean(adopted.folderTreeOpen));
        if (adopted.suiteSubTool) state.setSuiteSubTool(adopted.suiteSubTool);
        if (adopted.openedToolTabs)
          state.setOpenedToolTabs(adopted.openedToolTabs);
        if (adopted.lastToolId) state.setLastToolId(adopted.lastToolId);
        if (adopted.editorMode) state.setEditorMode(adopted.editorMode);
        if (adopted.editorView) state.setEditorView(adopted.editorView);
        if (adopted.editorZoom != null)
          state.setEditorZoom(adopted.editorZoom);
        if (adopted.codeBlockTheme)
          state.setCodeBlockTheme(adopted.codeBlockTheme);
        if (adopted.editorSplit != null)
          state.setEditorSplit(adopted.editorSplit);
        if (adopted.primaryLang) state.setPrimaryLang(adopted.primaryLang);
        if (adopted.speechSettings)
          state.setSpeechSettings(adopted.speechSettings);
        if (adopted.speedtestHistory)
          state.setSpeedtestHistory(adopted.speedtestHistory);
        if (adopted.usageStats) state.setUsageStats(adopted.usageStats);
      },
    },
  ),
);
