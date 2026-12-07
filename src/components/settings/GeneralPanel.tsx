import { platform } from '../../platform'
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import Select from "../ui/Select";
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
  SettingButton,
  SettingFeedback,
  SettingGroup,
  SettingPill,
  SettingRow,
  SettingSwitch,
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
    ? "bg-cobalt text-white border-cobalt"
    : "bg-white text-ink border-line";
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
  tactility: "glass" | "pocket";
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
];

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
      className={`group flex-1 basis-[220px] min-w-[160px] text-left rounded-2xl p-2 transition-[background-color,box-shadow] cursor-pointer ${active
        ? "bg-white ring-1 ring-cobalt shadow-tile"
        : "bg-wash/70 ring-1 ring-transparent hover:bg-white/80"
        }`}
    >
      {/* 缩略示意：毛玻璃为冷白渐变上的通透玻璃条与色点，马卡龙为奶白台面上的五张斜插色卡 */}
      {/* 容器给 shrink-0：它是 flex 列里的 span，不给的话会被下面的文字行压成一条缝 */}
      <span
        aria-hidden
        className="relative block h-16 shrink-0 rounded-xl overflow-hidden border border-black/[0.04]"
        style={
          card.tactility === "pocket"
            ? {
                background:
                  "radial-gradient(120px 80px at 10% 0%, rgba(243,229,188,.65), transparent 65%), radial-gradient(120px 80px at 95% 10%, rgba(216,229,241,.6), transparent 65%), #E9E5DB",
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
              className="absolute w-7 h-9 rounded-md border border-white/90 shadow-[0_3px_6px_-4px_rgba(48,44,36,.55)]"
              style={{
                background: color,
                left: `${8 + i * 17}%`,
                top: 17 + (i % 2) * 5,
                transform: `rotate(${-6 + i * 3}deg)`,
              }}
            />
          ))
        ) : (
          <span className="absolute inset-x-2.5 bottom-2.5 top-3 rounded-lg bg-white/75 backdrop-blur-md border border-white/90 shadow-[0_6px_14px_-10px_rgba(23,31,53,.28)] flex items-center justify-center gap-2 px-2">
            {card.swatches.map((color, i) => (
              <span
                key={i}
                className="w-4 h-4 rounded-full border border-black/[0.08] shadow-[0_1px_2px_rgba(17,21,28,.08)] shrink-0"
                style={{ background: color }}
              />
            ))}
          </span>
        )}
      </span>
      <span className="mt-2 flex items-center justify-between gap-2 px-0.5">
        <span className="text-xs font-semibold text-ink">{card.name}</span>
        <span
          aria-hidden
          className={`w-3.5 h-3.5 rounded-full grid place-items-center text-[9px] text-white transition-opacity ${active ? "bg-cobalt opacity-100" : "opacity-0"
            }`}
        >
          ✓
        </span>
      </span>
      <span className="block px-0.5 pb-0.5 text-[11px] leading-snug text-ink-muted">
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
    <div className="flex flex-col gap-4">
      {/* ================= 外观 ================= */}
      {/* 放最前面：换肤是全界面的即时变化，用户打开设置多半就是想先看这个 */}
      <SettingGroup title="外观">
        <SettingRow
          settingId="app-theme"
          label="主题"
          description="切换后工作台与设置页同步生效：毛玻璃呈现冷白磨砂与靛蓝光晕，马卡龙呈献暖奶油纸面、粉彩贴纸与炭黑触感"
          stack
        >
          <div className="flex flex-wrap gap-2">
            {THEME_CARDS.map((card) => (
              <ThemeCard
                key={card.id}
                card={card}
                active={appTheme === card.id}
                onSelect={() => setAppTheme(card.id)}
              />
            ))}
          </div>
        </SettingRow>
      </SettingGroup>

      {/* ================= 笔记保存 ================= */}
      <SettingGroup title="笔记保存">
        <SettingRow
          settingId="auto-save"
          label="自动保存"
          description="停止编辑后按设定的间隔自动写入本机磁盘；关闭时只在切换文档、隐藏窗口或 ⌘S 时落盘"
        >
          <SettingSwitch
            ariaLabel="自动保存"
            checked={notesSave.autoSaveEnabled}
            onChange={(checked) =>
              void updateNotesSave({ autoSaveEnabled: checked })
            }
          />
        </SettingRow>

        {/* 写入延迟是自动保存的从属参数：关掉自动保存后改它没有任何可见效果 */}
        <SettingRow
          sub
          settingId="auto-save-delay"
          label="写入延迟"
          description="停止编辑这么久才真正写一次，期间继续打字则顺延"
          disabled={!notesSave.autoSaveEnabled}
        >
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
        </SettingRow>
      </SettingGroup>

      {/* ================= 编辑器与排版 ================= */}
      <SettingGroup title="编辑器与排版">
        <SettingRow
          settingId="code-theme"
          label="代码块语法高亮"
          description="正文笔记与代码块统一由 Shiki 渲染，深浅主题跟随你选的这一档"
        >
          <div className="flex items-center gap-2.5">
            {/* 深浅属性一眼可见：深色档用炭黑胶囊，浅色档用暖白胶囊 */}
            <span
              aria-hidden
              className={`hidden sm:inline-flex items-center h-8 px-2.5 rounded-[7px] border text-[11.5px] font-medium ${themeChipClass(
                activePreset.tone
              )}`}
            >
              {activePreset.tone === "dark" ? "深色" : "浅色"}
            </span>
            <Select
              value={codeTheme}
              options={CODE_THEME_OPTIONS}
              onChange={(value) =>
                handleCodeThemeChange(value as CodeBlockThemeId)
              }
              className={`w-[168px] ${SETTING_SELECT_CLS}`}
            />
          </div>
        </SettingRow>

        <SettingRow
          settingId="reset-sidebar"
          label="重置目录与列表宽度"
          description="把二级分类与列表栏拉回出厂默认比例，拖歪了随时可以复原"
        >
          <SettingButton onClick={onResetSidebarWidth}>重置宽度</SettingButton>
        </SettingRow>
      </SettingGroup>

      {/* ================= 系统托盘（仅桌面端） ================= */}
      {/* 分组整体条件渲染：Web / 旧主进程没有托盘 IPC，留着空分组头只是占位噪音 */}
      {trayStatus && (
        <SettingGroup
          title="系统托盘与常驻状态"
          meta="仅在 macOS / Windows 桌面端可用"
        >
          {trayStatus && (
            <>
              <SettingRow
                settingId="tray-status"
                label="启用托盘实时状态"
                description="在菜单栏托盘旁实时显示内存占用、持仓盈亏或行情"
              >
                <SettingSwitch
                  ariaLabel="启用托盘实时状态"
                  checked={trayStatus.enabled}
                  onChange={(checked) =>
                    void updateTrayStatus({ enabled: checked })
                  }
                />
              </SettingRow>

              <SettingRow
                sub
                settingId="tray-format"
                label="状态栏文字内容"
                description="「两行仪表」把图标与读数画成一张菜单栏位图；其它模式挂在图标右侧"
                disabled={!trayStatus.enabled}
              >
                <Select
                  value={trayStatus.titleMode ?? "dual"}
                  options={[
                    { value: "dual", label: "两行仪表 (净值·浮盈 / RAM·CPU)" },
                    { value: "mem_cpu", label: "内存 + CPU (上下两行: RAM 在上、CPU 在下)" },
                    { value: "equity", label: "仅账户净值 (如 $674)" },
                    { value: "pnl", label: "仅持仓浮盈 (如 -$106)" },
                    { value: "none", label: "仅图标 (不挂文字)" },
                  ]}
                  onChange={(value) =>
                    void updateTrayStatus({
                      titleMode: value as TrayStatusConfig["titleMode"],
                    })
                  }
                  className={`w-[240px] ${SETTING_SELECT_CLS}`}
                />
              </SettingRow>

              <SettingRow
                sub
                label="右键菜单展示持仓与行情"
                description="在托盘右键菜单里直接看到账户总净值、各持仓未结盈亏与行情速览"
                disabled={!trayStatus.enabled}
              >
                <SettingSwitch
                  ariaLabel="右键菜单展示持仓与行情"
                  checked={trayStatus.showMarketInMenu !== false}
                  onChange={(checked) =>
                    void updateTrayStatus({ showMarketInMenu: checked })
                  }
                />
              </SettingRow>

              <SettingRow
                sub
                label="自动刷新频率"
                description="内存与 Gate.io 收益、行情的后台轮询间隔"
                disabled={!trayStatus.enabled}
              >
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
                  className={`w-[112px] ${SETTING_SELECT_CLS}`}
                />
              </SettingRow>
            </>
          )}
        </SettingGroup>
      )}

      {/* ================= 关于与更新 ================= */}
      <SettingGroup
        title="关于与在线更新"
        meta="GitHub Release 差量更新 (Blockmap)"
      >
        <SettingRow
          settingId="app-update"
          label={
            <span className="flex items-center gap-2">
              <span
                className={
                  appTheme === "macaron"
                    ? "w-[26px] h-[26px] rounded-[8px] border-2 border-white bg-[var(--cf-accent)] text-white font-bold text-[11px] grid place-items-center shrink-0 shadow-[var(--mac-shadow-sticker)]"
                    : "w-[26px] h-[26px] rounded-[7px] bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_60%,#2F49C4_100%)] text-white font-bold text-[11px] grid place-items-center shrink-0 shadow-[0_3px_8px_-3px_rgba(59,91,217,.6)]"
                }
              >
                D
              </span>
              devNotes 桌面工作台
              <span className="font-mono text-[11.5px] font-normal text-ink-muted">
                v{version || "2.0.1"}
              </span>
            </span>
          }
          description="极简暖灰阶开发者工作台 · 离线优先，数据全部留在本机"
        >
          {updateStatus?.state === "downloaded" ? (
            <SettingButton variant="primary" onClick={handleInstallNow}>
              <Sparkles size={13} />
              立即重启并安装 v{updateStatus.version}
            </SettingButton>
          ) : updateStatus?.state === "checking" ? (
            <SettingButton variant="subtle" disabled>
              <RefreshCw size={12} className="animate-spin" />
              检查中…
            </SettingButton>
          ) : updateStatus?.state === "downloading" ? (
            <SettingButton variant="subtle" disabled>
              <RefreshCw size={12} className="animate-spin" />
              差量下载中 {updateStatus.percent}%
            </SettingButton>
          ) : (
            <SettingButton onClick={() => void handleCheckUpdate()}>
              <RefreshCw size={12} />
              检查更新
            </SettingButton>
          )}
        </SettingRow>

        {updateStatus && (
          <div className="px-4 py-3.5 bg-glass-fill">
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
              <SettingFeedback tone="warn">
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles size={12} />
                  发现新版本 v{updateStatus.version}，正在准备差量更新…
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

        {/* checkForUpdates 返回「已在后台开始下载」时会带 progress，下载事件里还能拿到字节数与总量 */}
        {(updateStatus?.state === "downloading" ||
          updateStatus?.state === "available") &&
          updateStatus.percent !== undefined && (
            <div className="px-4 py-3.5 bg-glass-fill">
              <div className="space-y-2">
                <div className="flex justify-between text-[11.5px] text-ink-muted">
                  <span>正在进行 Blockmap 差量更新下载…</span>
                  <span className="font-mono">{updateStatus.percent}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-wash overflow-hidden">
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
            </div>
          )}

        <div className="px-4 py-3.5 bg-glass-fill text-[11.5px] leading-relaxed text-ink-muted flex items-start gap-2">
          <SettingPill tone="neutral" className="shrink-0 mt-px">
            <Zap size={10} className="text-ochre" />
            差量更新
          </SettingPill>
          <span className="min-w-0">
            客户端用 GitHub Releases 托管的 Blockmap
            校验二进制分块，尽可能复用未变化的数据；
            实际下载量取决于新旧版本的差异。
          </span>
        </div>
      </SettingGroup>
    </div>
  );
}
