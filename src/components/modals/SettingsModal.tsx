/*
 * 全局设置独立页面：实体触感 Bento 控制台（Tactile Bento Deck）。
 *
 * 设计要点：
 * - 单栏居中 12 列非对称 Bento 网格，铺在暖纸微点阵画布（#F4F3EF + 18px 点阵）上；
 * - 顶部无返回按钮，仅保留「弹簧滑动黑色药丸筛选 Dock + 胶囊搜索框」；
 * - 仅承载 devNotes 原有的 8 个真实设置面板，不额外叠加重复概览或无关功能；
 * - 每个 Bento 卡片持有独立的 headerSlotEl，让保存、测试连接、恢复默认等按钮
 *   稳稳落在各自卡片右上角。
 */
import "../settings/settingsBento.css";
import { platform } from "../../platform";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createEagerLazy } from "../../utils/eagerLazy";
import { ChevronRight, Search, X } from "lucide-react";
import { FloatingInput } from "../ui";
import {
  SETTINGS_SECTIONS,
  type NavGroupId,
  type SectionMeta,
  type SettingsSection,
} from "./settingsSections";

/*
 * 各设置面板按需加载。
 *
 * 以前 8 个面板一次性挂载、靠 hidden 切换分类，首次进设置要同步排版五屏多高的
 * 内容（主线程长任务 100ms+，用户体感就是「卡一下」），切分类时还会带着一批
 * 隐藏面板一起重排。现在每个面板是独立的 lazy chunk，第一次展开时才下载并挂载，
 * 之后 React.lazy 会缓存已加载的模块，再切回来不重复拉取。
 */
const GeneralPanel = createEagerLazy(() => import("../settings/GeneralPanel"), "GeneralPanel");
const ShortcutSettingsPanel = createEagerLazy(
  () => import("../settings/ShortcutSettingsPanel"),
  "ShortcutSettingsPanel",
);
const BackupPanel = createEagerLazy(() => import("../settings/BackupPanel"), "BackupPanel");
const TranslateApiPanel = createEagerLazy(() => import("../settings/TranslateApiPanel"), "TranslateApiPanel");
const AiChannelPanel = createEagerLazy(() => import("../settings/AiChannelPanel"), "AiChannelPanel");
const SpeechPanel = createEagerLazy(() => import("../settings/SpeechPanel"), "SpeechPanel");
const PermissionsPanel = createEagerLazy(() => import("../settings/PermissionsPanel"), "PermissionsPanel");
const ResourcesPanel = createEagerLazy(() => import("../settings/ResourcesPanel"), "ResourcesPanel");

const settingsPanelBySection: Partial<Record<SettingsSection, { preload: () => Promise<void>; isLoaded: () => boolean }>> = {
  general: GeneralPanel,
  shortcuts: ShortcutSettingsPanel,
  backup: BackupPanel,
  "translate-api": TranslateApiPanel,
  "ai-channel": AiChannelPanel,
  speech: SpeechPanel,
  permissions: PermissionsPanel,
  resources: ResourcesPanel,
};

/** 供路由预加载中心联动预取默认设置面板，保证打开设置页零空白 */
export function preloadSettingsPanel(section: SettingsSection = "general"): Promise<void> {
  const target = settingsPanelBySection[section] ?? GeneralPanel;
  return target.preload();
}

export function isSettingsPanelLoaded(section: SettingsSection = "general"): boolean {
  const target = settingsPanelBySection[section] ?? GeneralPanel;
  return target.isLoaded();
}

/** 面板懒加载占位：本地 chunk 一般几十毫秒，先留空避免闪一下骨架 */
function PanelSuspense({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="h-24" aria-busy="true" />}>{children}</Suspense>;
}
import {
  SettingGroup,
  SettingPill,
  SettingRow,
  SettingsChromeContext,
} from "../settings/SettingsPrimitives";
import { SETTINGS_SEARCH_INDEX } from "../settings/settingsSearchIndex";
import { useNotes } from "../../context/NotesContext";
import { cn } from "../../lib/utils";
import { getCachedAiChannel } from "../../utils/aiChannel";
import { getCachedTranslateConfig } from "../../utils/translateConfig";
import { isRecordingShortcut } from "../../utils/shortcutSettings";

export type { SettingsSection, SectionMeta, NavGroupId };
export { SETTINGS_SECTIONS };

export interface SettingsModalProps {
  open: boolean;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onClose: () => void;
  onResetSidebarWidth: () => void;
}

type FilterCategory =
  | "all"
  | "general"
  | "shortcuts"
  | "ai-translate"
  | "backup"
  | "system";

/** 设置面板 → 所属筛选分类；外部跳转时直接落到该分类，避免为了一张卡挂出全部面板 */
const SECTION_CATEGORY: Record<SettingsSection, Exclude<FilterCategory, "all">> = {
  general: "general",
  shortcuts: "shortcuts",
  "ai-channel": "ai-translate",
  "translate-api": "ai-translate",
  speech: "ai-translate",
  backup: "backup",
  permissions: "system",
  resources: "system",
};

const FILTER_TABS: Array<{ id: FilterCategory; label: string }> = [
  { id: "all", label: "全部模块" },
  { id: "general", label: "通用与保存" },
  { id: "shortcuts", label: "快捷键" },
  { id: "ai-translate", label: "AI 与翻译" },
  { id: "backup", label: "同步与备份" },
  { id: "system", label: "系统与资源" },
];

/**
 * 完整设置面板的 Bento 卡片外壳：
 * 持有独立的 headerSlotEl，让子面板通过 SettingsHeaderSlot 注入保存/测试/恢复按钮。
 */
function BentoPanelCard({
  open,
  highlightedSettingId,
  title,
  subtitle,
  stamp,
  className,
  anchorRef,
  children,
}: {
  open: boolean;
  highlightedSettingId: string | null;
  title: string;
  subtitle: string;
  stamp: string;
  className?: string;
  anchorRef?: (el: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);

  return (
    <article ref={anchorRef} className={cn("sb-tile scroll-mt-6", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-[200px] flex-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-[14.5px] font-bold tracking-tight text-ink">
              {title}
            </h2>
            <span className="sb-sticker">{stamp}</span>
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-muted">{subtitle}</p>
        </div>
        <div
          ref={setSlotEl}
          className="flex flex-wrap items-center justify-end gap-2 shrink-0"
        />
      </div>

      <SettingsChromeContext.Provider
        value={{
          active: open,
          headerSlotEl: slotEl,
          highlightedSettingId,
        }}
      >
        <div className="[&>.flex-col]:gap-4">{children}</div>
      </SettingsChromeContext.Provider>
    </article>
  );
}

export default function SettingsModal({
  open,
  section,
  onSectionChange,
  onClose,
  onResetSidebarWidth,
}: SettingsModalProps) {
  const { cfConfig } = useNotes();

  const [activeCategory, setActiveCategory] = useState<FilterCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedSettingId, setHighlightedSettingId] = useState<
    string | null
  >(null);
  const [updateBadgeState, setUpdateBadgeState] = useState<
    "latest" | "available" | "downloaded"
  >("latest");
  const [permState, setPermState] = useState<"granted" | "missing" | null>(
    null
  );

  // 顶部弹簧药丸测量
  const dockRef = useRef<HTMLDivElement>(null);
  const tabBtnRefs = useRef<
    Partial<Record<FilterCategory, HTMLButtonElement | null>>
  >({});
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number }>({
    left: 4,
    width: 78,
  });

  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sectionAnchorRefs = useRef<
    Partial<Record<SettingsSection, HTMLElement | null>>
  >({});

  const measureActivePill = useCallback(() => {
    const btn = tabBtnRefs.current[activeCategory];
    if (!btn) return;
    setPillStyle({ left: btn.offsetLeft, width: btn.offsetWidth });
  }, [activeCategory]);

  useLayoutEffect(() => {
    measureActivePill();
  }, [measureActivePill, open]);

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureActivePill());
    ro.observe(dock);
    return () => ro.disconnect();
  }, [measureActivePill]);

  // 打开设置页或外部指定 section 时滚动到对应 Bento 卡
  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setHighlightedSettingId(null);
      return;
    }
    /*
     * 外部指定了具体面板就落在它所属的分类上，而不是回「全部模块」
     * 再把整页（8 张卡）挂出来滚过去 —— 那等于把卡顿又请回来。
     */
    const targetCat = section === "general" ? null : SECTION_CATEGORY[section];
    setActiveCategory(targetCat ?? "all");
    if (!targetCat) {
      scrollerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const timer = window.setTimeout(() => {
      sectionAnchorRefs.current[section]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, section]);

  // 刷新轻量状态指示点
  useEffect(() => {
    if (!open) return;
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

  // `/` 聚焦搜索，`Esc` 清空搜索或关闭设置页
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      if (e.key === "Escape") {
        if (document.querySelector('[role="alertdialog"], [role="dialog"]')) {
          return;
        }
        e.preventDefault();
        if (searchQuery.trim()) {
          setSearchQuery("");
          return;
        }
        onClose();
        return;
      }
      if (e.key !== "/") return;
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
  }, [open, onClose, searchQuery]);

  // 窄屏下切换分类或从顶栏跳转进来时，自动把激活分类滚入视野内
  useEffect(() => {
    if (!open) return;
    const activeBtn = dockRef.current?.querySelector<HTMLElement>(
      `[role="tab"][aria-selected="true"]`
    );
    activeBtn?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [open, activeCategory]);

  // 搜索定位高亮 1.8s 后淡出
  useEffect(() => {
    if (!highlightedSettingId) return;
    const timer = window.setTimeout(() => {
      const target = scrollerRef.current?.querySelector<HTMLElement>(
        `[data-setting-id="${highlightedSettingId}"]`
      );
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 90);
    const clearTimer = window.setTimeout(() => {
      setHighlightedSettingId(null);
    }, 1800);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedSettingId]);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const searchMatches = useMemo(() => {
    if (!trimmedQuery) return [];
    const tokens = trimmedQuery.split(/\s+/).filter(Boolean);
    return SETTINGS_SEARCH_INDEX.filter((entry) => {
      const haystack =
        `${entry.label} ${entry.description} ${entry.keywords} ${entry.sectionLabel}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [trimmedQuery]);

  const scrollToSection = useCallback(
    (target: SettingsSection, settingId?: string) => {
      setSearchQuery("");
      setActiveCategory("all");
      onSectionChange(target);
      if (settingId) {
        setHighlightedSettingId(settingId);
      } else {
        window.setTimeout(() => {
          sectionAnchorRefs.current[target]?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        }, 60);
      }
    },
    [onSectionChange]
  );

  const aiConfigured = Boolean(getCachedAiChannel()?.apiKey?.trim());
  const translateCfg = getCachedTranslateConfig();
  const translateConfigured = Boolean(
    translateCfg?.openai?.apiKey?.trim() ||
      translateCfg?.libretranslate?.baseUrl?.trim()
  );
  const cloudConfigured = Boolean(
    cfConfig?.enabled && cfConfig?.workerUrl?.trim()
  );

  const showCat = (cat: Exclude<FilterCategory, "all">) =>
    activeCategory === "all" || activeCategory === cat;

  const categoryDot = (id: FilterCategory): "green" | "amber" | null => {
    if (id === "general") return updateBadgeState !== "latest" ? "amber" : null;
    if (id === "ai-translate")
      return aiConfigured || translateConfigured ? "green" : null;
    if (id === "backup") return cloudConfigured ? "green" : null;
    if (id === "system") return permState === "missing" ? "amber" : null;
    return null;
  };

  return (
    <section
      aria-label="系统设置"
      className="settings-bento-stage h-full w-full flex flex-col min-h-0 overflow-hidden"
    >
      {/* 顶部悬浮弹簧筛选 Dock + 胶囊搜索（无返回按钮） */}
      <header className="shrink-0 px-5 md:px-7 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div
          ref={dockRef}
          role="tablist"
          aria-label="设置分类筛选"
          className="sb-filter-dock max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div
            aria-hidden
            className="sb-filter-pill"
            style={{
              width: pillStyle.width,
              transform: `translateX(${pillStyle.left}px)`,
            }}
          />
          {FILTER_TABS.map((tab) => {
            const active = !isSearching && activeCategory === tab.id;
            const dot = categoryDot(tab.id);
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabBtnRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSearchQuery("");
                  setActiveCategory(tab.id);
                  scrollerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className={cn("sb-filter-btn", active && "is-on")}
              >
                <span>{tab.label}</span>
                {dot && (
                  <span
                    aria-hidden
                    className={cn(
                      "h-1.5 w-1.5 rounded-full shrink-0",
                      dot === "green" ? "bg-emerald-500" : "bg-amber-400"
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="w-full sm:w-60">
          <FloatingInput
            ref={searchInputRef}
            type="search"
            size="sm"
            label="搜索设置项"
            placeholder="输入关键词，如 主题 / 翻译"
            value={searchQuery}
            onChange={setSearchQuery}
            aria-label="搜索设置项"
            prefix={<Search className="h-3.5 w-3.5" />}
            suffix={
              searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="清空搜索"
                  className="h-5 w-5 rounded-full bg-wash text-ink-muted hover:text-ink grid place-items-center cursor-pointer"
                >
                  <X size={11} />
                </button>
              ) : (
                <span
                  aria-hidden
                  className="pointer-events-none rounded bg-wash px-1.5 py-0.5 font-mono text-[10px] leading-none text-faint"
                >
                  /
                </span>
              )
            }
          />
        </div>
      </header>

      {/* 12 列非对称实体触感 Bento 滚动主画布（仅原有 8 个真实设置面板） */}
      <div
        ref={scrollerRef}
        className="settings-scroller flex-1 min-h-0 overflow-y-auto px-5 md:px-7 pb-12 pt-1"
      >
        <div className="max-w-[1160px] mx-auto grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {isSearching && (
            <article className="sb-tile md:col-span-12">
              {searchMatches.length > 0 ? (
                <SettingGroup
                  title={`匹配结果 (${searchMatches.length})`}
                  meta="点击条目跳转到对应配置卡片"
                >
                  {searchMatches.map((entry) => (
                    <button
                      key={`${entry.section}:${entry.id}`}
                      type="button"
                      onClick={() => scrollToSection(entry.section, entry.id)}
                      className="w-full cursor-pointer text-left transition-colors hover:bg-white"
                    >
                      <SettingRow
                        label={entry.label}
                        badge={
                          <SettingPill
                            tone="neutral"
                            className="h-[19px] text-[11px]"
                          >
                            {entry.sectionLabel}
                          </SettingPill>
                        }
                        description={entry.description}
                      >
                        <span className="inline-flex items-center gap-0.5 text-[12px] text-[#525560]">
                          <span>前往</span>
                          <ChevronRight size={13} />
                        </span>
                      </SettingRow>
                    </button>
                  ))}
                </SettingGroup>
              ) : (
                <div className="py-16 text-center">
                  <div className="text-[14px] font-semibold text-[#141518]">
                    没有找到与「{searchQuery.trim()}」匹配的设置项
                  </div>
                  <p className="mt-1.5 text-[12px] text-[#525560]">
                    试试「主题」「快捷键」「翻译」「Cloudflare」「朗读」等关键词
                  </p>
                </div>
              )}
            </article>
          )}

          {/*
            不在当前分类里的面板整卡不渲染（以前是 8 个全挂载、靠 hidden 藏），
            「全部模块」才会同时挂全部卡片。搜索时由结果列表接管，卡片区整体不挂。
          */}
          {!isSearching && (
            <div className="md:col-span-12 grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              {showCat("general") && (
                <BentoPanelCard
                  open={open}
                  highlightedSettingId={highlightedSettingId}
                  title="通用与保存"
                  subtitle="文档自动保存、编辑器配色、托盘仪表与版本更新"
                  stamp="GENERAL"
                  className="md:col-span-12"
                  anchorRef={(el) => {
                    sectionAnchorRefs.current.general = el;
                  }}
                >
                  <PanelSuspense>
                    <GeneralPanel onResetSidebarWidth={onResetSidebarWidth} />
                  </PanelSuspense>
                </BentoPanelCard>
              )}

              {showCat("shortcuts") && (
                <BentoPanelCard
                  open={open}
                  highlightedSettingId={highlightedSettingId}
                  title="快捷键"
                  subtitle="全局唤醒与应用内快捷键，点击任意键位框即可录制"
                  stamp="SHORTCUTS"
                  className="md:col-span-12"
                  anchorRef={(el) => {
                    sectionAnchorRefs.current.shortcuts = el;
                  }}
                >
                  <PanelSuspense>
                    <ShortcutSettingsPanel />
                  </PanelSuspense>
                </BentoPanelCard>
              )}

              {showCat("ai-translate") && (
                <>
                  <BentoPanelCard
                    open={open}
                    highlightedSettingId={highlightedSettingId}
                    title="AI 渠道"
                    subtitle="为智聊与 AI 助手配置独立服务商、API Key 与可见模型"
                    stamp="AI CHANNEL"
                    className="md:col-span-12"
                    anchorRef={(el) => {
                      sectionAnchorRefs.current["ai-channel"] = el;
                    }}
                  >
                    <PanelSuspense>
                      <AiChannelPanel />
                    </PanelSuspense>
                  </BentoPanelCard>

                  <BentoPanelCard
                    open={open}
                    highlightedSettingId={highlightedSettingId}
                    title="翻译接口"
                    subtitle="配置在线翻译引擎、服务商预设与推理延迟优化"
                    stamp="TRANSLATE"
                    className="md:col-span-12"
                    anchorRef={(el) => {
                      sectionAnchorRefs.current["translate-api"] = el;
                    }}
                  >
                    <PanelSuspense>
                      <TranslateApiPanel />
                    </PanelSuspense>
                  </BentoPanelCard>

                  <BentoPanelCard
                    open={open}
                    highlightedSettingId={highlightedSettingId}
                    title="语音朗读"
                    subtitle="调整译文与笔记朗读的系统音色、语速与音量"
                    stamp="SPEECH"
                    className="md:col-span-12"
                    anchorRef={(el) => {
                      sectionAnchorRefs.current.speech = el;
                    }}
                  >
                    <PanelSuspense>
                      <SpeechPanel />
                    </PanelSuspense>
                  </BentoPanelCard>
                </>
              )}

              {showCat("backup") && (
                <BentoPanelCard
                  open={open}
                  highlightedSettingId={highlightedSettingId}
                  title="备份与恢复"
                  subtitle="基于自有 Cloudflare Worker + KV 的端到端加密云备份"
                  stamp="CLOUD KV"
                  className="md:col-span-12"
                  anchorRef={(el) => {
                    sectionAnchorRefs.current.backup = el;
                  }}
                >
                  <PanelSuspense>
                    <BackupPanel />
                  </PanelSuspense>
                </BentoPanelCard>
              )}

              {showCat("system") && (
                <>
                  <BentoPanelCard
                    open={open}
                    highlightedSettingId={highlightedSettingId}
                    title="系统权限"
                    subtitle="查看桌面端依赖的操作系统权限状态与引导"
                    stamp="PERMISSIONS"
                    className="md:col-span-12"
                    anchorRef={(el) => {
                      sectionAnchorRefs.current.permissions = el;
                    }}
                  >
                    <PanelSuspense>
                      <PermissionsPanel />
                    </PanelSuspense>
                  </BentoPanelCard>

                  <BentoPanelCard
                    open={open}
                    highlightedSettingId={highlightedSettingId}
                    title="资源下载"
                    subtitle="按需下载插件与内核到本机，缺失时在这里手动补齐"
                    stamp="RESOURCES"
                    className="md:col-span-12"
                    anchorRef={(el) => {
                      sectionAnchorRefs.current.resources = el;
                    }}
                  >
                    <PanelSuspense>
                      <ResourcesPanel />
                    </PanelSuspense>
                  </BentoPanelCard>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
