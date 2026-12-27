import { platform } from '../../platform'
import appLogo from '../../assets/logo.png'
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  History,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import { Button, FilterChips, Select, Switch } from "../ui";
import ChangelogDialog from "../modals/ChangelogDialog";
import {
  CODE_BLOCK_THEMES,
  getCachedCodeBlockTheme,
  getCodeBlockPreset,
  saveCodeBlockTheme,
  subscribeCodeBlockTheme,
  type CodeBlockThemeId,
} from "../../utils/codeBlockTheme";
import { useNotes } from "../../context/NotesContext";
import { useUiPrefsStore } from "../../store/uiPrefsStore";
import type { AppThemeId } from "../../utils/appTheme";
import {
  AUTO_SAVE_DELAY_OPTIONS,
  clampAutoSaveDelay,
} from "../../utils/notesSettings";
import {
  SETTING_SELECT_CLS,
  SettingFeedback,
  SettingPill,
} from "./SettingsPrimitives";

/** 精选主题全量的分组选项：浅色、深色各成一组，组内按显示名排 */
const CODE_THEME_OPTIONS = (["light", "dark"] as const).flatMap((tone) =>
  CODE_BLOCK_THEMES.filter((preset) => preset.tone === tone)
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((preset) => ({
      value: preset.id,
      label: preset.label,
      group: tone === "light" ? "浅色主题" : "深色主题",
    }))
);

/**
 * 配色档位对应的胶囊外观。
 *
 * 不去读 shiki 主题的真实配色：那需要异步加载主题 JSON，而设置面板打开时
 * 代码块可能还没被渲染过。这里按「深色档 → 炭黑底白字、浅色档 → 暖白底细框」
 * 表达深浅属性就够了 —— 用户此刻要判断的是「深还是浅」，不是像素级对比。
 */
function themeChipClass(tone: "dark" | "light"): string {
  return tone === "dark"
    ? "bg-[#161c2c] text-[#f1f5f9] border-line-strong"
    : "bg-sheet text-ink border-line";
}

/*
 * 主题卡片：不放复杂迷你界面缩略图，避免和真实布局脱节；
 * 用主题专属的材质底板 + 色卡示意直接传达两套视觉手感，选中态由整卡描边表达。
 */
const THEME_CARDS: Array<{
  id: AppThemeId;
  name: string;
  desc: string;
  swatches: string[];
  tactility: "glass" | "pocket" | "tiangong-night" | "tiangong-jade";
}> = [
  {
    id: "glass",
    name: "毛玻璃",
    desc: "原版彩色渐变与通透玻璃",
    swatches: ["#F2F4F8", "#DCE8FF", "#D5F5EC", "#3B5BD9"],
    tactility: "glass",
  },
  {
    id: "macaron",
    name: "马卡龙",
    desc: "暖奶油纸面、粉彩贴纸与触感文件袋",
    swatches: ["#F6F4EE", "#F3E5BC", "#D8E5F1", "#F2DCDF", "#1C1C1C"],
    tactility: "pocket",
  },
  {
    id: "tiangong-night",
    name: "九霄玄墨",
    desc: "玄墨星海、翡翠灵光与细金角饰",
    swatches: ["#060913", "#162244", "#38F2B8", "#F3C969"],
    tactility: "tiangong-night",
  },
  {
    id: "tiangong-jade",
    name: "玉宇云白",
    desc: "薄荷玉白、翡翠灵光与暖金点缀",
    swatches: ["#EEFAF5", "#E4ECFB", "#059669", "#C98A1C"],
    tactility: "tiangong-jade",
  },
];

const THEME_LABELS: Record<AppThemeId, string> = {
  glass: "毛玻璃",
  macaron: "马卡龙",
  "tiangong-night": "九霄玄墨",
  "tiangong-jade": "玉宇云白",
};

function ThemeCard({
  card,
  active,
  onSelect,
}: {
  card: (typeof THEME_CARDS)[number];
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      data-theme-card={card.id}
      className={`group flex-1 min-w-[140px] text-left rounded-2xl p-2.5 border-2 transition-all active:scale-[0.98] cursor-pointer ${
        active
          ? "bg-sheet border-cobalt shadow-tile"
          : "bg-wash/80 border-transparent hover:bg-sheet hover:border-line-strong"
      }`}
    >
      {/* 缩略示意：毛玻璃为冷白渐变上的通透玻璃条与色点，马卡龙为奶白台面上的五张斜插色卡 */}
      {/* 容器给 shrink-0：它是 flex 列里的 span，不给的话会被下面的文字行压成一条缝 */}
      <span
        aria-hidden
        className="relative block h-14 shrink-0 rounded-xl overflow-hidden border border-black/[0.04]"
        style={
          card.tactility === "pocket"
            ? {
                background:
                  "radial-gradient(120px 80px at 10% 0%, rgba(243,229,188,.65), transparent 65%), radial-gradient(120px 80px at 95% 10%, rgba(216,229,241,.6), transparent 65%), #E9E5DB",
              }
            : card.tactility === "tiangong-night"
              ? {
                  background:
                    "radial-gradient(120px 80px at 50% 15%, rgba(22,34,68,.95), rgba(6,9,19,1) 75%)",
                }
              : card.tactility === "tiangong-jade"
                ? {
                    background:
                      "radial-gradient(120px 80px at 50% 10%, #ffffff 0%, #eefaf5 55%, #e4ecfb 100%)",
                  }
                : {
                    background:
                      "radial-gradient(110px 80px at 12% 0%, rgba(99,132,255,.32), transparent 68%), radial-gradient(110px 80px at 90% 15%, rgba(120,224,205,.32), transparent 68%), linear-gradient(180deg, #F7F8FC 0%, #EFF2F9 100%)",
                  }
        }
      >
        {card.tactility === "pocket" ? (
          card.swatches.map((color, i) => (
            <span
              key={i}
              className="absolute w-6 h-8 rounded-md border border-white/90 shadow-[0_3px_6px_-4px_rgba(48,44,36,.55)]"
              style={{
                background: color,
                left: `${8 + i * 17}%`,
                top: 14 + (i % 2) * 5,
                transform: `rotate(${-6 + i * 3}deg)`,
              }}
            />
          ))
        ) : card.tactility === "tiangong-night" || card.tactility === "tiangong-jade" ? (
          <span
            className="absolute inset-x-2.5 bottom-2 top-2.5 rounded-lg flex items-center justify-center gap-1.5 px-2"
            style={{
              background:
                card.tactility === "tiangong-night"
                  ? "rgba(13,19,36,0.82)"
                  : "rgba(255,255,255,0.86)",
              border:
                card.tactility === "tiangong-night"
                  ? "1px solid rgba(243,201,105,0.34)"
                  : "1px solid rgba(16,185,129,0.28)",
            }}
          >
            {card.swatches.map((color, i) => (
              <span
                key={i}
                className="w-3.5 h-3.5 rounded-full border border-black/[0.12] shrink-0"
                style={{ background: color }}
              />
            ))}
          </span>
        ) : (
          <span className="absolute inset-x-2.5 bottom-2 top-2.5 rounded-lg bg-[rgba(255,255,255,0.88)] border border-white/90 shadow-[0_6px_14px_-10px_rgba(23,31,53,.28)] flex items-center justify-center gap-1.5 px-2">
            {card.swatches.map((color, i) => (
              <span
                key={i}
                className="w-3.5 h-3.5 rounded-full border border-black/[0.08] shadow-[0_1px_2px_rgba(17,21,28,.08)] shrink-0"
                style={{ background: color }}
              />
            ))}
          </span>
        )}
      </span>
      <span className="mt-2 flex items-center justify-between gap-2 px-0.5">
        <span className="text-[12.5px] font-bold text-ink">{card.name}</span>
        <span
          aria-hidden
          className={`w-2.5 h-2.5 rounded-full border transition-opacity ${
            active ? "opacity-100 border-ink" : "opacity-25 border-line-strong"
          }`}
          style={{
            background:
              card.tactility === "pocket"
                ? "#FDE68A"
                : card.tactility === "tiangong-night"
                  ? "#38F2B8"
                  : card.tactility === "tiangong-jade"
                    ? "#059669"
                    : "#3B6CF5",
          }}
        />
      </span>
      <span className="block px-0.5 pb-0.5 mt-0.5 text-[11px] leading-snug text-ink-muted">
        {card.desc}
      </span>
    </button>
  );
}

export interface GeneralPanelProps {
  onResetSidebarWidth: () => void;
}

/**
 * 全局设置 · 通用与保存。
 *
 * 三块内容按「日常会动 / 桌面端专属 / 关于」分组：保存策略和编辑器配色是
 * 写笔记时随时想改的；托盘仪表只在桌面端才有能力，Web 下整组不渲染；
 * 版本更新放在最后一组，打开面板才会去查。
 */
export default function GeneralPanel({
  onResetSidebarWidth,
}: GeneralPanelProps) {
  const [version, setVersion] = useState("");
  const [changelogOpen, setChangelogOpen] = useState(false);
  /** 从「发现新版本 / 下载完成」点进来时强调对应版本，普通打开为 null */
  const [changelogVersion, setChangelogVersion] = useState<string | null>(null);
  // 在线更新状态
  type UpdateStatusInfo = {
    state:
      | "checking"
      | "available"
      | "not-available"
      | "downloading"
      | "downloaded"
      | "error"
      | "dev-mode";
    version?: string;
    percent?: number;
    bytesPerSecond?: number;
    transferred?: number;
    total?: number;
    message?: string;
    /** 主进程记录的最近一次检查完成时刻，用于判断缓存是否过期 */
    checkedAt?: number;
  };
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusInfo | null>(
    null
  );

  const { notesSave, updateNotesSave } = useNotes();
  const appTheme = useUiPrefsStore((s) => s.appTheme);
  const setAppTheme = useUiPrefsStore((s) => s.setAppTheme);

  // 代码块主题
  const [codeTheme, setCodeTheme] = useState<CodeBlockThemeId>(() =>
    getCachedCodeBlockTheme()
  );

  useEffect(() => subscribeCodeBlockTheme(setCodeTheme), []);
  const activePreset = getCodeBlockPreset(codeTheme);

  /* ---------------- 系统托盘状态条 ---------------- */

  /*
   * 配置本体在主进程（electron-store 的 tray-status 键），改完立即生效。
   * trayStatus 为 null（Web 环境 / 旧版主进程没有这个 IPC）就整个分组
   * 不渲染 —— 设置项放在没能力的环境下只是噪音。
   */
  const [trayStatus, setTrayStatus] = useState<TrayStatusConfig | null>(null);

  /* ---------------- 截图样式 ---------------- */
  const [captureStyle, setCaptureStyle] = useState<{ cornerRadius: number; shadow: boolean } | null>(null);
  useEffect(() => {
    try {
      void platform.native
        .screenshotSettingsGet()
        .then((next) => setCaptureStyle(next))
        .catch(() => setCaptureStyle(null));
    } catch {
      setCaptureStyle(null);
    }
  }, []);
  const updateCaptureStyle = async (patch: { cornerRadius?: number; shadow?: boolean }) => {
    if (!captureStyle) return;
    const optimistic = { ...captureStyle, ...patch };
    setCaptureStyle(optimistic);
    try {
      const next = await platform.native.screenshotSettingsSet(patch);
      if (next) setCaptureStyle(next);
    } catch {
      setCaptureStyle(optimistic);
    }
  };

  /* ---------------- 开机自启（Login Item） ---------------- */
  type AutoLaunchState = {
    supported: boolean;
    openAtLogin: boolean;
    openAsHidden: boolean;
    isPackaged: boolean;
    error?: string;
  };
  const [autoLaunch, setAutoLaunch] = useState<AutoLaunchState | null>(null);
  const [autoLaunchBusy, setAutoLaunchBusy] = useState(false);

  useEffect(() => {
    try {
      void platform.native
        .autoLaunchGet()
        .then(setAutoLaunch)
        .catch(() => setAutoLaunch(null));
    } catch {
      setAutoLaunch(null);
    }
  }, []);

  const updateAutoLaunch = async (partial: {
    openAtLogin?: boolean;
    openAsHidden?: boolean;
  }) => {
    if (!autoLaunch?.supported || autoLaunchBusy) return;
    const nextOpenAtLogin = partial.openAtLogin ?? autoLaunch.openAtLogin;
    const nextOpenAsHidden = partial.openAsHidden ?? autoLaunch.openAsHidden;
    setAutoLaunchBusy(true);
    try {
      const res = await platform.native.autoLaunchSet({
        openAtLogin: nextOpenAtLogin,
        openAsHidden: nextOpenAsHidden,
      });
      setAutoLaunch(res);
    } catch (err) {
      setAutoLaunch((prev) =>
        prev
          ? {
              ...prev,
              error: err instanceof Error ? err.message : String(err),
            }
          : prev
      );
    } finally {
      setAutoLaunchBusy(false);
    }
  };

  useEffect(() => {
    // 调用包 try：Web 目标的 native Proxy 访问即抛，`?.` 兜不住
    try {
      void platform.native
        .trayStatusGet()
        .then(setTrayStatus)
        .catch(() => setTrayStatus(null));
    } catch {
      setTrayStatus(null);
    }
  }, []);

  const updateTrayStatus = async (patch: Partial<TrayStatusConfig>) => {
    // 先乐观更新开关手感，主进程返回归一化的完整配置后再覆盖
    if (!trayStatus) return;
    const optimistic = { ...trayStatus, ...patch };
    setTrayStatus(optimistic);
    try {
      const next = await platform.native.trayStatusSet(optimistic);
      if (next) setTrayStatus(next);
    } catch {
      setTrayStatus(optimistic);
    }
  };

  const handleCodeThemeChange = (next: CodeBlockThemeId) => {
    setCodeTheme(next);
    saveCodeBlockTheme(next);
  };

  useEffect(() => {
    void platform.native
      .getAppVersion()
      .then(setVersion)
      .catch(() => setVersion(""));

    // 先订阅再读取缓存，避免读取期间刚好收到下载完成事件而被旧缓存覆盖。
    let receivedStatus = false;
    const unsub = platform.native.onUpdateStatus((status) => {
      receivedStatus = true;
      setUpdateStatus(status as UpdateStatusInfo);
    });

    // 读取当前已有更新状态缓存
    platform.native.getUpdateStatus().then((status) => {
      if (!status || receivedStatus) return;
      setUpdateStatus(status as UpdateStatusInfo);

      /*
       * 缓存的「已是最新版本」可能是几小时前启动时查的旧结果 —— 新版本
       * 发布晚于那次检查的话，面板会把过期结论当成实时状态展示。
       * 打开面板时发现缓存超过 10 分钟就静默重查一次，保证这里的结论
       * 永远是新鲜的；正在下载/已下载的状态则不去打扰。
       */
      const s = status as UpdateStatusInfo;
      const isStale =
        s.state === "not-available" &&
        Date.now() - (s.checkedAt || 0) > 10 * 60 * 1000;
      if (isStale) {
        platform.native.checkForUpdates().catch(() => undefined);
      }
    });

    return () => unsub?.();
  }, []);

  const handleCheckUpdate = async () => {
    setUpdateStatus({ state: "checking" });
    try {
      if (platform.native.checkForUpdates) {
        const res: any = await platform.native.checkForUpdates();
        if (res && res.state === "dev-mode") {
          setUpdateStatus(res);
        }
      } else {
        setUpdateStatus({
          state: "dev-mode",
          message: "当前处于非 Electron 运行环境，自动更新在客户端打包后生效。",
        });
      }
    } catch (e: any) {
      setUpdateStatus({
        state: "error",
        message: e?.message || "检查更新失败，请检查网络连接",
      });
    }
  };

  const handleInstallNow = () => {
    platform.native.installUpdate();
  };

  return (
    <>
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* ================= 1. 外观主题（独占一整行，4 套主题横向排布） ================= */}
      <div
        data-setting-id="app-theme"
        className="lg:col-span-12 p-4 rounded-2xl sb-well flex flex-col justify-between gap-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
              外观主题
            </div>
            <div className="text-[13px] font-bold text-ink mt-0.5">
              切换后工作台与设置页同步生效
            </div>
          </div>
          <SettingPill tone="neutral">
            {THEME_LABELS[appTheme]}
          </SettingPill>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {THEME_CARDS.map((card) => (
            <ThemeCard
              key={card.id}
              card={card}
              active={appTheme === card.id}
              onSelect={() => setAppTheme(card.id)}
            />
          ))}
        </div>
      </div>

      {/* ================= 2. 笔记保存 & 编辑器与排版（整行双列） ================= */}
      <div className="lg:col-span-12 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div
          data-setting-id="auto-save"
          className="p-4 rounded-2xl sb-well flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-ink">自动保存</span>
              <Switch
                ariaLabel="自动保存"
                checked={notesSave.autoSaveEnabled}
                onChange={(checked) =>
                  void updateNotesSave({ autoSaveEnabled: checked })
                }
              />
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-muted">
              停止编辑后按间隔自动写入本机磁盘；关闭时仅在切换文档、隐藏窗口或 ⌘S 落盘
            </p>
          </div>

          <div
            data-setting-id="auto-save-delay"
            className={`flex items-center justify-between gap-2 pt-2.5 border-t border-line-soft transition-opacity ${
              !notesSave.autoSaveEnabled ? "opacity-45 pointer-events-none" : ""
            }`}
          >
            <span className="text-[11.5px] font-semibold text-ink-2">
              写入延迟
            </span>
            <Select
              value={String(notesSave.autoSaveDelayMs)}
              options={AUTO_SAVE_DELAY_OPTIONS.map((item) => ({
                value: String(item.value),
                label: item.label,
              }))}
              onChange={(value) =>
                void updateNotesSave({
                  autoSaveDelayMs: clampAutoSaveDelay(Number(value)),
                })
              }
              className={`w-[104px] ${SETTING_SELECT_CLS}`}
            />
          </div>
        </div>

        <div
          data-setting-id="code-theme"
          className="p-4 rounded-2xl sb-well flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-ink">
                代码块语法高亮
              </span>
              <span
                aria-hidden
                className={`inline-flex items-center h-5 px-2 rounded-full border text-[10.5px] font-semibold ${themeChipClass(
                  activePreset.tone
                )}`}
              >
                {activePreset.tone === "dark" ? "深色" : "浅色"}
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-muted">
              正文笔记与代码块统一由 Shiki 渲染，深浅主题跟随当前档位
            </p>
          </div>

          <div
            data-setting-id="reset-sidebar"
            className="flex items-center justify-between gap-2 pt-2.5 border-t border-line-soft"
          >
            <Select
              value={codeTheme}
              options={CODE_THEME_OPTIONS}
              onChange={(value) =>
                handleCodeThemeChange(value as CodeBlockThemeId)
              }
              className={`flex-1 min-w-0 ${SETTING_SELECT_CLS}`}
            />
            <Button variant="outline" size="sm" onClick={onResetSidebarWidth}>
              重置栏宽
            </Button>
          </div>
        </div>
      </div>

      {/* ================= 3. 开机自启（5 列） ================= */}
      <div
        data-setting-id="auto-launch"
        className="lg:col-span-5 p-4 rounded-2xl sb-well flex flex-col justify-between gap-3"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                启动行为
              </div>
              <div className="text-[13px] font-bold text-ink mt-0.5">
                开机自动启动
              </div>
            </div>
            {autoLaunch?.supported ? (
              <SettingPill tone={autoLaunch.openAtLogin ? "green" : "neutral"}>
                {autoLaunch.openAtLogin ? "已开启" : "未开启"}
              </SettingPill>
            ) : (
              <SettingPill tone="neutral">仅桌面端</SettingPill>
            )}
          </div>

          <div className="p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-ink">
                登录系统时自动启动
              </div>
              <div className="text-[11px] text-ink-muted mt-0.5">
                {autoLaunch?.supported
                  ? "开机进入桌面后自动拉起 devNotes，无需手动打开"
                  : "仅在 macOS / Windows 桌面客户端支持系统登录项"}
              </div>
            </div>
            <Switch
              ariaLabel="登录系统时自动启动"
              checked={Boolean(autoLaunch?.openAtLogin)}
              disabled={!autoLaunch?.supported || autoLaunchBusy}
              onChange={(checked) =>
                void updateAutoLaunch({ openAtLogin: checked })
              }
            />
          </div>

          <div
            className={`p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-3 transition-opacity ${
              !autoLaunch?.supported || !autoLaunch.openAtLogin
                ? "opacity-45 pointer-events-none"
                : ""
            }`}
          >
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-ink">
                静默启动到后台托盘
              </div>
              <div className="text-[11px] text-ink-muted mt-0.5">
                自启时不弹出主窗口，需要时用快捷键或托盘图标唤起
              </div>
            </div>
            <Switch
              ariaLabel="静默启动到后台托盘"
              checked={Boolean(autoLaunch?.openAsHidden)}
              disabled={
                !autoLaunch?.supported ||
                !autoLaunch.openAtLogin ||
                autoLaunchBusy
              }
              onChange={(checked) =>
                void updateAutoLaunch({ openAsHidden: checked })
              }
            />
          </div>
        </div>

        {autoLaunch?.error ? (
          <SettingFeedback tone="err">{autoLaunch.error}</SettingFeedback>
        ) : autoLaunch?.supported && !autoLaunch.isPackaged ? (
          <div className="text-[11px] text-ink-muted leading-relaxed">
            当前为开发调试模式，开机自启配置将在正式打包安装后对应用生效。
          </div>
        ) : null}
      </div>

      {/* ================= 4. 关于与在线更新（7 列） ================= */}
      <div
        data-setting-id="app-update"
        className="lg:col-span-7 p-4 rounded-2xl sb-well flex flex-col justify-between gap-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <img
                src={appLogo}
                alt="devNotes"
                className="w-6 h-6 rounded-[7px] object-cover shrink-0 shadow-xs"
              />
              <span className="text-[13.5px] font-bold text-ink">
                devNotes 桌面工作台
              </span>
              <span className="font-mono text-[11.5px] text-ink-muted">
                v{version || "2.0.1"}
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-muted">
              极简开发者工作台 · 离线优先，数据全部留在本机。
            </p>
          </div>

          <div className="shrink-0 flex flex-wrap items-center justify-end gap-2">
            {updateStatus?.state === "downloaded" ? (
              <Button variant="default" size="sm" onClick={handleInstallNow}>
                <Sparkles size={13} />
                立即重启并安装 v{updateStatus.version}
              </Button>
            ) : updateStatus?.state === "checking" ? (
              <Button variant="secondary" size="sm" disabled>
                <RefreshCw size={12} className="animate-spin" />
                检查中…
              </Button>
            ) : updateStatus?.state === "downloading" ? (
              <Button variant="secondary" size="sm" disabled>
                <RefreshCw size={12} className="animate-spin" />
                差量下载中 {updateStatus.percent}%
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => void handleCheckUpdate()}>
                <RefreshCw size={12} />
                检查更新
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              data-setting-id="app-update-changelog"
              onClick={() => {
                setChangelogVersion(null);
                setChangelogOpen(true);
              }}
            >
              <History size={12} />
              更新日志
            </Button>
          </div>
        </div>

        {updateStatus && (
          <div>
            {updateStatus.state === "not-available" && (
              <SettingFeedback
                tone="ok"
                right={
                  <span className="text-[11.5px] text-jade/80 tabular-nums">
                    {updateStatus.checkedAt
                      ? new Date(updateStatus.checkedAt).toLocaleTimeString(
                          "zh-CN",
                          { hour12: false }
                        )
                      : "—"}
                  </span>
                }
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={13} />
                  当前已是最新版本
                </span>
              </SettingFeedback>
            )}

            {updateStatus.state === "available" && (
              <SettingFeedback
                tone="warn"
                right={
                  <button
                    type="button"
                    onClick={() => {
                      setChangelogVersion(updateStatus.version ?? null);
                      setChangelogOpen(true);
                    }}
                    className="font-semibold hover:underline cursor-pointer"
                  >
                    查看更新内容
                  </button>
                }
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles size={12} />
                  发现新版本 v{updateStatus.version}，正在准备差量更新…
                </span>
              </SettingFeedback>
            )}

            {updateStatus.state === "downloaded" && (
              <SettingFeedback
                tone="ok"
                right={
                  <button
                    type="button"
                    onClick={() => {
                      setChangelogVersion(updateStatus.version ?? null);
                      setChangelogOpen(true);
                    }}
                    className="font-semibold hover:underline cursor-pointer"
                  >
                    查看更新内容
                  </button>
                }
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles size={13} />
                  新版本 v{updateStatus.version} 已下载完成，重启后生效
                </span>
              </SettingFeedback>
            )}

            {updateStatus.state === "error" && (
              <SettingFeedback
                tone="err"
                right={
                  <button
                    type="button"
                    onClick={() => void handleCheckUpdate()}
                    className="text-danger font-semibold hover:underline cursor-pointer"
                  >
                    重试
                  </button>
                }
              >
                <span className="inline-flex items-center gap-1.5">
                  <AlertCircle size={13} className="shrink-0" />
                  检查失败：{updateStatus.message}
                </span>
              </SettingFeedback>
            )}

            {updateStatus.state === "dev-mode" && (
              <SettingFeedback tone="warn">
                <span className="inline-flex items-center gap-1.5">
                  <AlertCircle size={13} className="shrink-0" />
                  {updateStatus.message}
                </span>
              </SettingFeedback>
            )}
          </div>
        )}

        {(updateStatus?.state === "downloading" ||
          updateStatus?.state === "available") &&
          updateStatus.percent !== undefined && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11.5px] text-ink-muted">
                <span>正在进行 Blockmap 差量更新下载…</span>
                <span className="font-mono">{updateStatus.percent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-sheet overflow-hidden">
                <div
                  className="h-full bg-cobalt transition-all duration-300"
                  style={{ width: `${updateStatus.percent}%` }}
                />
              </div>
              {updateStatus.transferred && updateStatus.total ? (
                <div className="text-[11px] text-ink-muted font-mono text-right">
                  {(updateStatus.transferred / 1024 / 1024).toFixed(1)} MB /{" "}
                  {(updateStatus.total / 1024 / 1024).toFixed(1)} MB
                </div>
              ) : null}
            </div>
          )}

        <div className="p-3 rounded-xl bg-sheet/75 border border-line-soft text-[11px] leading-relaxed text-ink-muted flex items-start gap-2">
          <SettingPill tone="neutral" className="shrink-0 mt-px">
            <Zap size={10} className="text-ochre" />
            差量更新
          </SettingPill>
          <span className="min-w-0">
            客户端用 GitHub Releases 托管的 Blockmap 校验二进制分块，尽可能复用未变化的数据。
          </span>
        </div>
      </div>

      {/* ================= 5. 截图样式（仅桌面端，12 列展开） ================= */}
      {captureStyle && (
        <div className="lg:col-span-12 p-4 rounded-2xl sb-well flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                截图工具
              </div>
              <div className="text-[12.5px] font-bold text-ink mt-0.5">
                原生截图的默认输出样式
              </div>
            </div>
            <span className="text-[11px] font-mono text-ink-muted">macOS / Windows</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-sheet/80 border border-line-soft flex flex-col gap-2">
              <div>
                <div className="text-[12.5px] font-semibold text-ink">圆角</div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  截图输出时可裁剪的圆角半径（0 为直角）
                </div>
              </div>
              <Select
                value={String(captureStyle.cornerRadius)}
                options={[
                  { value: "0", label: "直角" },
                  { value: "4", label: "4 px" },
                  { value: "8", label: "8 px" },
                  { value: "12", label: "12 px" },
                  { value: "16", label: "16 px" },
                  { value: "24", label: "24 px" },
                ]}
                onChange={(value) => void updateCaptureStyle({ cornerRadius: Number(value) })}
                className={`w-full ${SETTING_SELECT_CLS}`}
              />
            </div>
            <div className="p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">输出阴影</div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  在圆角截图外增加轻量投影，方便直接贴到文档
                </div>
              </div>
              <Switch
                ariaLabel="输出阴影"
                checked={captureStyle.shadow}
                onChange={(checked) => void updateCaptureStyle({ shadow: checked })}
              />
            </div>
          </div>
        </div>
      )}

      {/* ================= 6. 系统托盘（仅桌面端，12 列展开） ================= */}
      {trayStatus && (
        <div className="lg:col-span-12 p-4 rounded-2xl sb-well flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                系统托盘与常驻状态
              </div>
              <div className="text-[12.5px] font-bold text-ink mt-0.5">
                菜单栏实时仪表与 Gate.io 行情巡检
              </div>
            </div>
            <span className="text-[11px] font-mono text-ink-muted">
              macOS / Windows
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div
              data-setting-id="tray-status"
              className="p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">
                  启用托盘实时状态
                </div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  实时显示内存占用、持仓盈亏或行情
                </div>
              </div>
              <Switch
                ariaLabel="启用托盘实时状态"
                checked={trayStatus.enabled}
                onChange={(checked) =>
                  void updateTrayStatus({ enabled: checked })
                }
              />
            </div>

            <div
              className={`p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-2 transition-opacity ${
                !trayStatus.enabled ? "opacity-45 pointer-events-none" : ""
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">
                  右键菜单展示持仓与行情
                </div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  直接查看净值、未结盈亏与速览
                </div>
              </div>
              <Switch
                ariaLabel="右键菜单展示持仓与行情"
                checked={trayStatus.showMarketInMenu !== false}
                onChange={(checked) =>
                  void updateTrayStatus({ showMarketInMenu: checked })
                }
              />
            </div>

            <div
              data-setting-id="tray-format"
              className={`p-3 rounded-xl bg-sheet/80 border border-line-soft flex flex-col gap-2.5 transition-opacity ${
                !trayStatus.enabled ? "opacity-45 pointer-events-none" : ""
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">
                  状态栏显示指标（可多选）
                </div>
                <div className="text-[11px] text-ink-muted truncate mt-0.5">
                  可同时显示内存/CPU、实时网速与账户净值，不选则仅显示单色图标
                </div>
              </div>
              <FilterChips
                options={[
                  { value: "mem_cpu", label: "内存 + CPU" },
                  { value: "net", label: "实时网速 (↑/↓)" },
                  { value: "market", label: "账户净值" },
                ]}
                value={trayStatus.metrics ?? ["mem_cpu", "net"]}
                onChange={(next) =>
                  void updateTrayStatus({
                    metrics: next as TrayStatusConfig["metrics"],
                  })
                }
              />
            </div>

            <div
              className={`p-3 rounded-xl bg-sheet/80 border border-line-soft flex items-center justify-between gap-2 transition-opacity ${
                !trayStatus.enabled ? "opacity-45 pointer-events-none" : ""
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">
                  自动刷新频率
                </div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  内存与 Gate.io 轮询间隔
                </div>
              </div>
              <Select
                value={String(trayStatus.intervalSec)}
                options={[
                  { value: "5", label: "每 5 秒" },
                  { value: "10", label: "每 10 秒" },
                  { value: "30", label: "每 30 秒" },
                ]}
                onChange={(value) =>
                  void updateTrayStatus({
                    intervalSec: Number(
                      value
                    ) as TrayStatusConfig["intervalSec"],
                  })
                }
                className={`w-[100px] shrink-0 ${SETTING_SELECT_CLS}`}
              />
            </div>
          </div>
        </div>
      )}
    </div>
    <ChangelogDialog
      open={changelogOpen}
      onClose={() => setChangelogOpen(false)}
      highlightVersion={changelogVersion}
    />
    </>
  );
}
