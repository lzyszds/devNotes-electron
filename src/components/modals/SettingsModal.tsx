import { platform } from '../../platform'
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import {
  SETTINGS_SECTIONS,
  type SectionMeta,
  type SettingsSection,
  type NavGroupId,
} from "./settingsSections";
import AppDialog from "../ui/AppDialog";
import GeneralPanel from "../settings/GeneralPanel";
import ShortcutSettingsPanel from "../settings/ShortcutSettingsPanel";
import BackupPanel from "../settings/BackupPanel";
import TranslateApiPanel from "../settings/TranslateApiPanel";
import AiChannelPanel from "../settings/AiChannelPanel";
import SpeechPanel from "../settings/SpeechPanel";
import PermissionsPanel from "../settings/PermissionsPanel";
import {
  SettingGroup,
  SettingPill,
  SettingRow,
  SettingsChromeContext,
} from "../settings/SettingsPrimitives";
import { SETTINGS_SEARCH_INDEX } from "../settings/settingsSearchIndex";
import { useNotes } from "../../context/NotesContext";
import { useUiPrefsStore } from "../../store/uiPrefsStore";
import { cn } from "../../lib/utils";
import { getCachedAiChannel } from "../../utils/aiChannel";
import { getCachedTranslateConfig } from "../../utils/translateConfig";
import { isRecordingShortcut } from "../../utils/shortcutSettings";

/** 马卡龙主题下各分区的粉彩贴纸色板（与主侧栏 5 色贴纸同源） */
const MACARON_SECTION_BG: Record<SettingsSection, string> = {
  general: "var(--mac-butter)",
  shortcuts: "var(--mac-blue)",
  permissions: "var(--mac-mint)",
  "ai-channel": "var(--mac-lavender)",
  "translate-api": "var(--mac-blush)",
  backup: "var(--mac-blue)",
  speech: "var(--mac-butter)",
};

/* 分区类型与元数据已抽到 settingsSections.ts（原因见那里），这里原样转发，旧导入路径不受影响 */
export type { SettingsSection, SectionMeta, NavGroupId };
export { SETTINGS_SECTIONS };

export interface SettingsModalProps {
  open: boolean;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onClose: () => void;
  onResetSidebarWidth: () => void;
}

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
  const isMacaron = useUiPrefsStore((s) => s.appTheme === "macaron");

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
  const skipNextTopResetRef = useRef(false);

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
      skipNextTopResetRef.current = false;
    }
  }, [open, section]);

  // 每次切分区或重新打开时把滚动区拉回顶部（搜索跳转除外，且高亮淡出时不重置）
  useEffect(() => {
    if (!open) return;
    if (skipNextTopResetRef.current) {
      skipNextTopResetRef.current = false;
      return;
    }
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [open, section]);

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
  }, [open]);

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
    skipNextTopResetRef.current = targetSection !== section;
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

  const HeaderIcon = isSearching ? Search : activeMeta.icon;
  const titleIcon = isMacaron ? (
    <span
      aria-hidden
      className="w-[34px] h-[34px] rounded-[10px] border-2 border-white grid place-items-center shrink-0 text-ink shadow-[var(--mac-shadow-sticker)] transition-colors"
      style={{
        background: isSearching
          ? "var(--mac-butter)"
          : MACARON_SECTION_BG[activeMeta.id],
      }}
    >
      <HeaderIcon className="w-4 h-4" />
    </span>
  ) : (
    <span
      aria-hidden
      className="w-[34px] h-[34px] rounded-[11px] border border-cobalt/15 bg-cobalt-wash/85 grid place-items-center shrink-0 text-cobalt shadow-[0_1px_0_rgba(255,255,255,0.85)_inset]"
    >
      <HeaderIcon className="w-4 h-4" />
    </span>
  );

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      dialogName="settings"
      className={
        isMacaron
          ? "rounded-[20px]"
          : "bg-[radial-gradient(560px_260px_at_88%_-8%,rgba(99,132,255,0.14),transparent_65%),radial-gradient(420px_220px_at_6%_106%,rgba(120,224,205,0.10),transparent_68%),rgba(248,250,254,0.95)]"
      }
      headerClassName={
        isMacaron
          ? "bg-[rgba(251,251,248,0.92)] border-line-soft"
          : "bg-[rgba(248,250,254,0.92)] border-line-soft"
      }
      bodyClassName="overflow-hidden"
      footerClassName={
        isMacaron
          ? "bg-[rgba(251,251,248,0.92)] border-line-soft"
          : "bg-[rgba(248,250,254,0.92)] border-line-soft"
      }
      titleIcon={titleIcon}
      title={isSearching ? `搜索 "${searchQuery.trim()}"` : activeMeta.label}
      subtitle={
        isSearching
          ? "跨全部设置分区实时匹配，点击任意结果直达对应项"
          : activeMeta.subtitle
      }
      headerExtra={<div ref={setHeaderSlotEl} className={isSearching ? "hidden" : "flex items-center gap-2"} />}
      footerStatus={showFooter ? <div ref={setFooterStatusEl} className="truncate" /> : undefined}
      footerActions={showFooter ? <div ref={setFooterActionsEl} className="flex items-center gap-2" /> : undefined}
    >
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            {/* 左侧轻分组导航栏：毛玻璃走半透冷白窄轨 + 靛蓝竖标，马卡龙走暖麻纸索引 + 粉彩模切贴纸 */}
            <aside
              aria-label="设置分类"
              className={cn(
                "w-full md:w-[232px] flex-shrink-0 border-b md:border-b-0 md:border-r flex flex-col min-h-0",
                isMacaron
                  ? "bg-[rgba(244,241,234,0.80)] border-line-soft"
                  : "bg-white/45 border-line-soft"
              )}
            >
              {/* 顶部跨分区搜索框 */}
              <div className="px-3 pt-3.5 pb-2.5">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-faint absolute left-2.5 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索设置项…"
                    aria-label="搜索设置项"
                    className={cn(
                      "w-full h-8 pl-[30px] pr-7 border text-[12.5px] text-ink placeholder:text-faint outline-none transition-[background-color,border-color,box-shadow] [&::-webkit-search-cancel-button]:hidden",
                      isMacaron
                        ? "rounded-[10px] border-transparent bg-[rgba(26,25,22,0.045)] focus:bg-white focus:border-line-strong"
                        : "rounded-full border-line bg-white/80 focus:bg-white focus:border-cobalt focus:ring-2 focus:ring-cobalt/15"
                    )}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="清空搜索"
                      className="absolute right-1.5 w-[18px] h-[18px] rounded-full bg-[rgba(17,21,28,0.08)] text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  ) : (
                    <span
                      aria-hidden
                      className="hidden md:inline-block absolute right-2 px-1 font-mono text-[10.5px] leading-4 text-ink-muted bg-wash rounded-[4px] pointer-events-none"
                    >
                      /
                    </span>
                  )}
                </div>
              </div>

              {/* 导航分组列表 */}
              <nav className="flex-1 overflow-x-auto md:overflow-y-auto px-2.5 pt-0.5 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex md:flex-col gap-3.5 min-h-0">
                {NAV_GROUPS.map((grp) => {
                  const items = SETTINGS_SECTIONS.filter(
                    (s) => s.group === grp.id
                  );
                  return (
                    <div
                      key={grp.id}
                      className="flex md:flex-col gap-1 md:gap-0.5 shrink-0"
                    >
                      <div className="hidden md:block px-2.5 pb-1 pt-1 text-[11px] font-semibold text-ink-muted tracking-[0.04em]">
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
                            className={cn(
                              "relative px-2.5 text-[13px] flex items-center whitespace-nowrap text-left transition-[background-color,color,box-shadow] cursor-pointer",
                              isMacaron
                                ? cn(
                                    "h-9 gap-2.5 rounded-[11px]",
                                    active
                                      ? "bg-white text-ink font-semibold shadow-[0_1px_0_#FFFFFF_inset,0_0_0_1px_var(--cf-line-soft),0_3px_8px_-6px_rgba(48,44,36,0.36)]"
                                      : "text-ink-2 font-medium hover:bg-white/65 hover:text-ink"
                                  )
                                : cn(
                                    "h-8 gap-2 rounded-[10px]",
                                    active
                                      ? "bg-white text-ink font-semibold shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.85)]"
                                      : "text-ink-2 font-medium hover:bg-white/60 hover:text-ink"
                                  )
                            )}
                          >
                            {!isMacaron && active && (
                              <span
                                aria-hidden
                                className="hidden md:block absolute left-1 top-2 bottom-2 w-[2.5px] rounded-full bg-cobalt"
                              />
                            )}
                            {isMacaron ? (
                              <span
                                className="w-[22px] h-[22px] rounded-[7px] border-2 border-white grid place-items-center shrink-0 text-ink shadow-[var(--mac-shadow-sticker)] transition-transform"
                                style={{ background: MACARON_SECTION_BG[item.id] }}
                              >
                                <Icon className="w-[11px] h-[11px]" />
                              </span>
                            ) : (
                              <Icon
                                className={cn(
                                  "w-[15px] h-[15px] shrink-0",
                                  active ? "text-cobalt" : "text-ink-muted"
                                )}
                              />
                            )}
                            <span className="flex-1 min-w-0 truncate">
                              {item.label}
                            </span>
                            {dot && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  dot === "green"
                                    ? "bg-jade"
                                    : "bg-ochre"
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
              <div className="hidden md:block p-2.5 border-t border-line-soft">
                <div
                  className={cn(
                    "flex items-center gap-2.5 px-2.5 py-2",
                    isMacaron
                      ? "rounded-xl bg-white/85 border border-white/95 shadow-tile"
                      : "rounded-xl bg-white/55 border border-white/80"
                  )}
                >
                  {isMacaron ? (
                    <div className="w-[26px] h-[26px] rounded-[8px] border-2 border-white bg-[var(--cf-accent)] text-white font-bold text-xs grid place-items-center shrink-0 shadow-[var(--mac-shadow-sticker)]">
                      D
                    </div>
                  ) : (
                    <div className="w-[26px] h-[26px] rounded-[8px] bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_60%,#2F49C4_100%)] text-white font-bold text-xs grid place-items-center shrink-0 shadow-[0_4px_10px_-4px_rgba(59,91,217,.7)]">
                      D
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-ink leading-tight">
                      devNotes
                    </div>
                    <div className="text-[11px] font-mono text-ink-muted truncate">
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
              </div>
            </aside>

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
                          className="w-full text-left hover:bg-wash/70 transition-colors cursor-pointer"
                        >
                          <SettingRow
                            label={entry.label}
                            badge={
                              <span
                                className={cn(
                                  "px-1.5 py-0.5 text-[11px] font-medium",
                                  isMacaron
                                    ? "rounded-md bg-[var(--mac-butter)] text-ink"
                                    : "rounded-full bg-cobalt-wash text-cobalt"
                                )}
                              >
                                {entry.sectionLabel}
                              </span>
                            }
                            description={entry.description}
                          >
                            <span className="text-xs text-ink-muted">
                              前往 →
                            </span>
                          </SettingRow>
                        </button>
                      ))}
                    </SettingGroup>
                  ) : (
                    <div className="py-16 text-center text-[13px] text-ink-muted">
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

          </div>
    </AppDialog>
  );
}
