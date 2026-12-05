import { platform } from '../../platform'
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Cloud,
  Keyboard,
  Languages,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
  X,

} from "lucide-react";
import type { ComponentType } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogClose, DialogTitle } from "../ui/shadcn/dialog";
import GeneralPanel from "../settings/GeneralPanel";
import ShortcutSettingsPanel from "../settings/ShortcutSettingsPanel";
import BackupPanel from "../settings/BackupPanel";
import TranslateApiPanel from "../settings/TranslateApiPanel";
import AiChannelPanel from "../settings/AiChannelPanel";
import SpeechPanel from "../settings/SpeechPanel";
import PermissionsPanel from "../settings/PermissionsPanel";
import Tooltip from "../ui/Tooltip";
import {
  SettingGroup,
  SettingPill,
  SettingRow,
  SettingsChromeContext,
} from "../settings/SettingsPrimitives";
import { SETTINGS_SEARCH_INDEX } from "../settings/settingsSearchIndex";
import { useNotes } from "../../context/NotesContext";
import { getCachedAiChannel } from "../../utils/aiChannel";
import { getCachedTranslateConfig } from "../../utils/translateConfig";
import { isRecordingShortcut } from "../../utils/shortcutSettings";

export type SettingsSection =
  | "general"
  | "shortcuts"
  | "backup"
  | "ai-channel"
  | "translate-api"
  | "speech"
  | "permissions";

export interface SettingsModalProps {
  open: boolean;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onClose: () => void;
  onResetSidebarWidth: () => void;
}

type NavGroupId = "workspace" | "cloud" | "assist";

interface SectionMeta {
  id: SettingsSection;
  label: string;
  subtitle: string;
  hint: string;
  group: NavGroupId;
  icon: ComponentType<{ className?: string }>;
}

/** 设置分区元数据：⌘K 搜索也要按分区直达，导出共用 */
export const SETTINGS_SECTIONS: SectionMeta[] = [
  {
    id: "general",
    label: "通用与保存",
    subtitle: "文档自动保存、编辑器配色、托盘仪表与版本更新",
    hint: "笔记保存与关于信息",
    group: "workspace",
    icon: SlidersHorizontal,
  },
  {
    id: "shortcuts",
    label: "快捷键",
    subtitle: "全局唤醒与应用内快捷键，点击任意键位框即可录制",
    hint: "全局与应用内键位自定义",
    group: "workspace",
    icon: Keyboard,
  },
  {
    id: "permissions",
    label: "系统权限",
    subtitle: "查看桌面端依赖的操作系统权限状态与引导",
    hint: "系统权限状态与授权引导",
    group: "workspace",
    icon: ShieldCheck,
  },
  {
    id: "ai-channel",
    label: "AI 渠道",
    subtitle: "为智聊与 AI 助手配置独立服务商、API Key 与可见模型",
    hint: "项目 AI 的服务商、Key 与模型",
    group: "cloud",
    icon: Bot,
  },
  {
    id: "translate-api",
    label: "翻译接口",
    subtitle: "配置在线翻译引擎、服务商预设与推理延迟优化",
    hint: "在线翻译接口与模型配置",
    group: "cloud",
    icon: Languages,
  },
  {
    id: "backup",
    label: "备份与恢复",
    subtitle: "基于自有 Cloudflare Worker + KV 的端到端加密云备份",
    hint: "Cloudflare 加密备份与还原",
    group: "cloud",
    icon: Cloud,
  },
  {
    id: "speech",
    label: "语音朗读",
    subtitle: "调整译文与笔记朗读的系统音色、语速与音量",
    hint: "朗读音色、语速与音量",
    group: "assist",
    icon: Volume2,
  },
];

const NAV_GROUPS: { id: NavGroupId; title: string }[] = [
  { id: "workspace", title: "工作区" },
  { id: "cloud", title: "云端与模型" },
  { id: "assist", title: "辅助能力" },
];

const FOOTER_SECTIONS = new Set<SettingsSection>([
  "ai-channel",
  "translate-api",
  "backup",
]);

export default function SettingsModal({
  open,
  section,
  onSectionChange,
  onClose,
  onResetSidebarWidth,
}: SettingsModalProps) {
  const { cfConfig } = useNotes();

  // 记录已经访问过的 section 集合，保留切走前的草稿态
  const [visitedSections, setVisitedSections] = useState<Set<SettingsSection>>(
    () => new Set<SettingsSection>([section])
  );

  // 跨分区检索
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedSettingId, setHighlightedSettingId] = useState<
    string | null
  >(null);

  // 左侧底栏版本号与更新徽章
  const [appVersion, setAppVersion] = useState("");
  const [updateBadgeState, setUpdateBadgeState] = useState<
    "latest" | "available" | "downloaded"
  >("latest");
  // 权限小圆点（仅桌面端支持辅助功能检查时展示）
  const [permState, setPermState] = useState<"granted" | "missing" | null>(
    null
  );

  // 传给子面板传送门用的 DOM 节点（callback ref 确保首次挂载立即可用）
  const [headerSlotEl, setHeaderSlotEl] = useState<HTMLDivElement | null>(null);
  const [footerStatusEl, setFooterStatusEl] = useState<HTMLDivElement | null>(
    null
  );
  const [footerActionsEl, setFooterActionsEl] = useState<HTMLDivElement | null>(
    null
  );

  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setVisitedSections((prev) => {
        if (prev.has(section)) return prev;
        const next = new Set(prev);
        next.add(section);
        return next;
      });
    } else {
      setSearchQuery("");
      setHighlightedSettingId(null);
    }
  }, [open, section]);

  // 每次切分区把滚动区拉回顶部
  useEffect(() => {
    if (!open || searchQuery.trim()) return;
    if (scrollerRef.current && !highlightedSettingId) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [open, section, searchQuery, highlightedSettingId]);

  // 打开弹窗时刷新一次轻量元信息（版本号、更新态、辅助功能状态）
  useEffect(() => {
    if (!open) return;
    platform.native
      ?.getAppVersion?.()
      .then((v) => setAppVersion(v || ""))
      .catch(() => undefined);

    platform.native
      ?.getUpdateStatus?.()
      .then((status: any) => {
        if (!status) return;
        if (status.state === "downloaded") setUpdateBadgeState("downloaded");
        else if (status.state === "available" || status.state === "downloading")
          setUpdateBadgeState("available");
        else setUpdateBadgeState("latest");
      })
      .catch(() => undefined);

    /*
     * 调用本身要包 try：Web / 移动端取到的是无值 Proxy，访问 permissionsGet 不返回
     * undefined 而是直接抛错，`?.` 与 `.catch()` 都兜不住，会在 effect 里抛穿整棵树。
     */
    try {
      void platform.native
        .permissionsGet()
        .then((res) => {
          if (res?.accessibilitySupported) {
            setPermState(res.accessibility ? "granted" : "missing");
          } else {
            setPermState(null);
          }
        })
        .catch(() => setPermState(null));
    } catch {
      setPermState(null);
    }
  }, [open, section]);

  // 弹窗内按 `/` 快速聚焦搜索框（正在输入或录制快捷键时不抢键）
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || isRecordingShortcut()) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        activeEl?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // 高亮条目自动滚入视野并在 1.8s 后淡出
  useEffect(() => {
    if (!highlightedSettingId) return;
    const timer = window.setTimeout(() => {
      const target = scrollerRef.current?.querySelector<HTMLElement>(
        `[data-setting-id="${highlightedSettingId}"]`
      );
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    const clearTimer = window.setTimeout(() => {
      setHighlightedSettingId(null);
    }, 1800);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedSettingId, section]);

  const activeMeta =
    SETTINGS_SECTIONS.find((s) => s.id === section) ?? SETTINGS_SECTIONS[0];

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const searchMatches = useMemo(() => {
    if (!trimmedQuery) return [];
    return SETTINGS_SEARCH_INDEX.filter((item) =>
      `${item.sectionLabel} ${item.label} ${item.description} ${item.keywords}`
        .toLowerCase()
        .includes(trimmedQuery)
    );
  }, [trimmedQuery]);

  // 各导航项右侧状态小圆点
  const navStatusDot = (id: SettingsSection): "green" | "amber" | null => {
    if (id === "backup") {
      return cfConfig.enabled && cfConfig.workerUrl && cfConfig.workerToken
        ? "green"
        : null;
    }
    if (id === "ai-channel") {
      const ai = getCachedAiChannel();
      const configured = Boolean(
        ai.apiKey?.trim() ||
          Object.values(ai.channels || {}).some((c) => c?.apiKey?.trim())
      );
      return configured ? "green" : null;
    }
    if (id === "translate-api") {
      const tr = getCachedTranslateConfig();
      const configured = Boolean(
        tr.openai.apiKey?.trim() ||
          (tr.provider === "libretranslate" &&
            tr.libretranslate.baseUrl?.trim())
      );
      return configured ? "green" : null;
    }
    if (id === "permissions") {
      if (permState === "missing") return "amber";
      if (permState === "granted") return "green";
      return null;
    }

    return null;
  };

  const showFooter = !isSearching && FOOTER_SECTIONS.has(section);

  const handleSelectNav = (next: SettingsSection) => {
    if (searchQuery) setSearchQuery("");
    setHighlightedSettingId(null);
    onSectionChange(next);
  };

  const handleJumpSearchResult = (
    targetSection: SettingsSection,
    settingId: string
  ) => {
    setSearchQuery("");
    setVisitedSections((prev) => {
      if (prev.has(targetSection)) return prev;
      const next = new Set(prev);
      next.add(targetSection);
      return next;
    });
    onSectionChange(targetSection);
    setHighlightedSettingId(settingId);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        {/* 遮罩：墨色半透明 + 轻模糊，和 ⌘K 面板同一档 */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#11151C]/20 data-[state=open]:animate-overlay-show data-[state=closed]:animate-overlay-hide" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            // 正在录制快捷键时 Esc 用于取消录制，不关闭外层弹窗
            if (isRecordingShortcut()) e.preventDefault();
          }}
          /*
           * 不用 backdrop-blur：920×648 的面板底下是全屏内容，模糊要每帧重新采样一整屏
           * （高 DPI 下接近 2880×1800），打开动画期间尤其卡。改成接近实色的白玻璃面 +
           * 更实的投影，视觉上仍是「浮起的瓷片」，但只画一次，不跟滚动/动画重算。
           */
          className="fixed left-[50%] top-[50%] z-50 translate-x-[-50%] translate-y-[-50%] w-[min(920px,calc(100vw-2rem))] h-[min(648px,calc(100vh-2.5rem))] p-0 gap-0 border border-[var(--cf-glass-line)] bg-[rgba(252,252,251,0.97)] rounded-[22px] overflow-hidden flex flex-col settings-dialog-enter"
          style={{
            boxShadow:
              "0 1px 0 rgba(255, 255, 255, 0.9) inset, 0 2px 6px rgba(17, 21, 28, 0.06), 0 26px 60px -22px rgba(23, 31, 53, 0.34)",
          }}
        >
          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            {/* 左侧轻分组导航栏 */}
            <aside
              aria-label="设置分类"
              className="w-full md:w-[224px] flex-shrink-0 bg-[rgba(17,21,28,0.025)] border-b md:border-b-0 md:border-r border-[var(--cf-line)] flex flex-col min-h-0"
            >
              {/* 顶部跨分区搜索框 */}
              <div className="px-3 pt-3.5 pb-2.5">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-[var(--cf-faint)] absolute left-2.5 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索设置项…"
                    aria-label="搜索设置项"
                    className="w-full h-8 pl-[30px] pr-7 rounded-full border border-[var(--cf-line)] bg-white/80 text-[12.5px] text-[var(--cf-ink)] placeholder:text-[var(--cf-faint)] outline-none transition-all focus:bg-white focus:border-[var(--cf-accent)] focus:ring-2 focus:ring-[var(--cf-accent)]/15"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="清空搜索"
                      className="absolute right-1.5 w-[18px] h-[18px] rounded-full bg-[rgba(17,21,28,0.08)] text-[var(--cf-muted)] hover:text-[var(--cf-ink)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  ) : (
                    <span
                      aria-hidden
                      className="hidden md:inline-block absolute right-2 px-1 font-mono text-[10.5px] leading-4 text-[var(--cf-muted)] bg-[var(--cf-wash)] rounded-[4px] pointer-events-none"
                    >
                      /
                    </span>
                  )}
                </div>
              </div>

              {/* 导航分组列表 */}
              <nav className="flex-1 overflow-x-auto md:overflow-y-auto px-2.5 pb-3 flex md:flex-col gap-3.5 min-h-0">
                {NAV_GROUPS.map((grp) => {
                  const items = SETTINGS_SECTIONS.filter(
                    (s) => s.group === grp.id
                  );
                  return (
                    <div
                      key={grp.id}
                      className="flex md:flex-col gap-1 md:gap-0.5 shrink-0"
                    >
                      <div className="hidden md:block px-2.5 pb-1 pt-1 text-[11px] font-semibold text-[var(--cf-muted)] tracking-[0.04em]">
                        {grp.title}
                      </div>
                      {items.map((item) => {
                        const active = !isSearching && section === item.id;
                        const Icon = item.icon;
                        const dot = navStatusDot(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectNav(item.id)}
                            className={`h-8 px-2.5 rounded-full text-[13px] flex items-center gap-2 whitespace-nowrap text-left transition-all cursor-pointer ${
                              active
                                ? "bg-white text-[var(--cf-ink)] font-semibold shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]"
                                : "text-[var(--cf-ink-2)] font-medium hover:bg-white/55 hover:text-[var(--cf-ink)]"
                            }`}
                          >
                            <Icon
                              className={`w-[15px] h-[15px] shrink-0 ${
                                active ? "text-[var(--cf-accent)]" : "text-[var(--cf-muted)]"
                              }`}
                            />
                            <span className="flex-1 min-w-0 truncate">
                              {item.label}
                            </span>
                            {dot && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  dot === "green"
                                    ? "bg-[var(--cf-jade)]"
                                    : "bg-[var(--cf-ochre)]"
                                }`}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </nav>

              {/* 左侧底部版本名片 */}
              <div className="hidden md:flex items-center gap-2.5 px-3 py-2.5 border-t border-[var(--cf-line-soft)]">
                <div className="w-[26px] h-[26px] rounded-[8px] bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_60%,#2F49C4_100%)] text-white font-bold text-xs grid place-items-center shrink-0 shadow-[0_4px_10px_-4px_rgba(59,91,217,.7)]">
                  D
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-[var(--cf-ink)] leading-tight">
                    devNotes
                  </div>
                  <div className="text-[11px] font-mono text-[var(--cf-muted)] truncate">
                    v{appVersion || "2.0.1"} · 离线优先
                  </div>
                </div>
                <SettingPill
                  tone={updateBadgeState === "latest" ? "green" : "amber"}
                  className="h-5 px-[7px] text-[10.5px]"
                >
                  {updateBadgeState === "downloaded"
                    ? "待安装"
                    : updateBadgeState === "available"
                    ? "有新版"
                    : "最新"}
                </SettingPill>
              </div>
            </aside>

            {/* 右侧主内容区 */}
            <main className="flex-1 min-w-0 min-h-0 flex flex-col">
              {/* 固定顶栏 */}
              <header className="h-[60px] flex-shrink-0 px-5 md:px-7 border-b border-[var(--cf-line-soft)] bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <DialogTitle asChild>
                    <h1 className="text-[16.5px] font-bold tracking-[-0.015em] text-[var(--cf-ink)] truncate">
                      {isSearching
                        ? `搜索 "${searchQuery.trim()}"`
                        : activeMeta.label}
                    </h1>
                  </DialogTitle>
                  <p className="text-xs text-[var(--cf-muted)] truncate mt-0.5">
                    {isSearching
                      ? "跨全部设置分区实时匹配，点击任意结果直达对应项"
                      : activeMeta.subtitle}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div
                    ref={setHeaderSlotEl}
                    className={
                      isSearching ? "hidden" : "flex items-center gap-2"
                    }
                  />
                  <Tooltip content="关闭设置（Esc）">
                    <DialogClose
                      type="button"
                      aria-label="关闭设置"
                      className="w-[30px] h-[30px] rounded-full bg-transparent hover:bg-[rgba(17,21,28,0.05)] flex items-center justify-center text-[var(--cf-muted)] hover:text-[var(--cf-ink)] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </DialogClose>
                  </Tooltip>
                </div>
              </header>

              {/* 滚动区：搜索视图与各分区面板 */}
              <div
                ref={scrollerRef}
                className="settings-scroller flex-1 min-h-0 px-5 md:px-7 py-[22px]"
              >
                {isSearching ? (
                  searchMatches.length > 0 ? (
                    <SettingGroup
                      title={`匹配结果 (${searchMatches.length})`}
                      meta="点击条目跳转"
                    >
                      {searchMatches.map((entry) => (
                        <button
                          key={`${entry.section}:${entry.id}`}
                          type="button"
                          onClick={() =>
                            handleJumpSearchResult(entry.section, entry.id)
                          }
                          className="w-full text-left hover:bg-[var(--cf-wash)]/70 transition-colors cursor-pointer"
                        >
                          <SettingRow
                            label={entry.label}
                            badge={
                              <span className="px-1.5 py-0.5 rounded-full bg-[var(--cf-accent-wash)] text-[11px] font-medium text-[var(--cf-accent)]">
                                {entry.sectionLabel}
                              </span>
                            }
                            description={entry.description}
                          >
                            <span className="text-xs text-[var(--cf-muted)]">
                              前往 →
                            </span>
                          </SettingRow>
                        </button>
                      ))}
                    </SettingGroup>
                  ) : (
                    <div className="py-16 text-center text-[13px] text-[var(--cf-muted)]">
                      未找到与「{searchQuery.trim()}」匹配的设置项
                    </div>
                  )
                ) : (
                  <>
                    {visitedSections.has("general") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "general",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={section === "general" ? "block" : "hidden"}
                        >
                          <GeneralPanel
                            onResetSidebarWidth={onResetSidebarWidth}
                          />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("shortcuts") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "shortcuts",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={
                            section === "shortcuts" ? "block" : "hidden"
                          }
                        >
                          <ShortcutSettingsPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("permissions") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "permissions",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={
                            section === "permissions" ? "block" : "hidden"
                          }
                        >
                          <PermissionsPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("ai-channel") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "ai-channel",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={
                            section === "ai-channel" ? "block" : "hidden"
                          }
                        >
                          <AiChannelPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("translate-api") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "translate-api",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={
                            section === "translate-api" ? "block" : "hidden"
                          }
                        >
                          <TranslateApiPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("backup") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "backup",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={section === "backup" ? "block" : "hidden"}
                        >
                          <BackupPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}

                    {visitedSections.has("speech") && (
                      <SettingsChromeContext.Provider
                        value={{
                          active: section === "speech",
                          headerSlotEl,
                          footerStatusEl,
                          footerActionsEl,
                          highlightedSettingId,
                        }}
                      >
                        <div
                          className={section === "speech" ? "block" : "hidden"}
                        >
                          <SpeechPanel />
                        </div>
                      </SettingsChromeContext.Provider>
                    )}
                  </>
                )}
              </div>

              {/* 统一底部操作栏（仅需测试/保存的面板显示） */}
              <footer
                className={
                  showFooter
                    ? "flex-shrink-0 px-5 md:px-7 py-3 border-t border-[var(--cf-line-soft)] bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-3"
                    : "hidden"
                }
              >
                <div
                  ref={setFooterStatusEl}
                  className="text-xs text-[var(--cf-muted)] truncate min-w-0"
                />
                <div
                  ref={setFooterActionsEl}
                  className="flex items-center gap-2 shrink-0"
                />
              </footer>
            </main>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}
