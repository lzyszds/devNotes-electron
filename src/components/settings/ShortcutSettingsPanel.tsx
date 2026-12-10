import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Globe,
  MonitorSmartphone,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { useShortcutSettings } from "../../hooks/useShortcutSettings";
import { useToast } from "../ui/Toast";
import ShortcutGuideModal, {
  type ShortcutItem,
} from "../ui/ShortcutGuideModal";
import {
  SHORTCUT_BINDINGS,
  defaultShortcutMap,
  eventToAccelerator,
  findConflicts,
  formatAccelerator,
  isModifierKey,
  normalizeForCompare,
  setRecordingShortcut,
  saveShortcutMap,
  type ShortcutBinding,
  type ShortcutMap,
} from "../../utils/shortcutSettings";
import { Button } from "../ui";
import {
  SettingGroup,
  SettingsHeaderSlot,
  SettingPill,
  SettingRow,
} from "./SettingsPrimitives";

/**
 * 键位框 / 录制框共用的宽度。
 *
 * 两态必须严格同宽：录制框若宽出一截，行内靠右的几个按钮会被顶开，
 * 退出录制又弹回来 —— 用户正在操作的按钮会在指针底下跑掉。
 */
const ROW_FIELD_WIDTH = "w-[152px]";

/**
 * 快捷键行内的图标按钮样式。
 *
 * 固定 32×32 且禁用时只降透明度、不隐藏 —— 按钮一消失，同行其余按钮
 * 就会横向挪位，鼠标下的目标会跑掉。
 */
const ROW_ICON_BTN =
  "inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-[10px] text-ink-muted hover:bg-wash hover:text-ink transition-colors cursor-pointer disabled:opacity-30 disabled:pointer-events-none disabled:cursor-default";

/** 把 accelerator 拆成独立的 3D 机械键帽显示数组 */
function keycapParts(accelerator: string): string[] {
  if (!accelerator) return [];
  return accelerator
    .split("+")
    .map((part) => {
      switch (part) {
        case "Command":
        case "CommandOrControl":
          return isMac ? "⌘" : "Ctrl";
        case "Control":
          return isMac ? "⌃" : "Ctrl";
        case "Alt":
          return isMac ? "⌥" : "Alt";
        case "Shift":
          return isMac ? "⇧" : "Shift";
        case "Return":
          return "↵";
        case "Space":
          return "Space";
        default:
          return part.length === 1 ? part.toUpperCase() : part;
      }
    })
    .filter(Boolean);
}

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);

/** 静态分组提前在模块顶层切好，避免每次重渲染重新过滤 */
const GLOBAL_BINDINGS = SHORTCUT_BINDINGS.filter((b) => b.scope === "global");
const APP_BINDINGS = SHORTCUT_BINDINGS.filter((b) => b.scope === "app");

/**
 * accelerator -> 演示用的按键数据。
 *
 * 引导动画支持的是 ⌘ / ⌥ / ⇧ / Ctrl 这几个修饰键的图示，而用户录进去的
 * 键位可能是 Alt+Shift+F 这种写法。这里做一次映射，认不出的（比如功能键
 * 组合里的 F5）就原样带上，动画里会当成普通字符展示。
 *
 * 第二参传「当前那份」键位（面板草稿），而不是绑定表的默认值 —— 否则用户
 * 改键 / 清空之后点演示，动画播的还是出厂键位，等于在演示一个不存在的键。
 * 键位为空（被清空）时返回 null：没有键可演示，按钮那头用 disabled 表达。
 */
function demoItemFor(
  binding: ShortcutBinding,
  accelerator: string
): ShortcutItem | null {
  if (!accelerator) return null;
  const parts = accelerator.split("+");
  const display = parts
    .map((part) => {
      switch (part) {
        case "Command":
        case "CommandOrControl":
          return "⌘";
        case "Control":
          return "⌃";
        case "Alt":
          return "⌥";
        case "Shift":
          return "⇧";
        case "Return":
          return "↵";
        case "Space":
          return "空格";
        default:
          return part;
      }
    })
    .filter(Boolean);

  return {
    id: binding.id,
    keys: display.join(" "),
    keyParts: display,
    label: binding.label,
    description: binding.description,
    category: binding.scope === "global" ? "全局快捷键" : "应用内快捷键",
    icon: binding.scope === "global" ? Globe : MonitorSmartphone,
  };
}

/**
 * 快捷键设置。
 *
 * 全局键与应用内键分两组显示：前者即使应用没聚焦也生效、会跟系统和其他
 * 应用抢；后者只在窗口聚焦时生效。混在一起用户没法判断某个键为什么没反应。
 *
 * 顶部说明与「全部恢复默认 / 保存并生效」放进弹窗固定顶栏（SettingsHeaderSlot）：
 * 键位表很长，滚动到一半仍需随时保存，按钮跟着滚走就没法用了。
 */
export default function ShortcutSettingsPanel() {
  const saved = useShortcutSettings();
  const [draft, setDraft] = useState<ShortcutMap>(saved);
  /** 正在录制的绑定 id，null 表示没在录 */
  const [recording, setRecording] = useState<string | null>(null);
  /** 注册失败的 id（键位被系统或其他应用占用） */
  const [failed, setFailed] = useState<string[]>([]);
  const { showToast } = useToast();
  /** 速查表里点开的条目，非空时弹出按键引导动画 */
  const [activeShortcut, setActiveShortcut] = useState<ShortcutItem | null>(
    null
  );

  // 外部改了配置（比如另一处重置）时同步草稿
  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  const conflicts = useMemo(() => findConflicts(draft), [draft]);
  const dirty = useMemo(
    () => SHORTCUT_BINDINGS.some((b) => draft[b.id] !== saved[b.id]),
    [draft, saved]
  );

  const startRecording = (id: string) => {
    setRecording(id);
    setFailed([]);
  };

  const cancelRecording = () => setRecording(null);

  /** 清空某条绑定（用户不想要这个快捷键了） */
  const clearBinding = (id: string) => {
    setDraft((prev) => ({ ...prev, [id]: "" }));
    setFailed((prev) => prev.filter((f) => f !== id));
  };

  const resetAll = () => {
    setDraft(defaultShortcutMap());
    setFailed([]);
    showToast("已恢复默认键位，记得保存");
  };

  const resetOne = (binding: ShortcutBinding) => {
    setDraft((prev) => ({ ...prev, [binding.id]: binding.defaultAccelerator }));
    setFailed((prev) => prev.filter((f) => f !== binding.id));
  };

  const apply = async () => {
    const result = await saveShortcutMap(draft);
    setFailed(result.failed);
    if (result.failed.length) {
      // 不能静默成功：键位被别的应用占着，用户会以为设上了
      showToast(
        `${result.failed.length} 个快捷键被系统或其他应用占用`,
        "error"
      );
    } else {
      showToast("快捷键已生效");
    }
  };

  const renderRow = (binding: ShortcutBinding) => {
    const accelerator = draft[binding.id] ?? "";
    const isRecording = recording === binding.id;
    const hasFailed = failed.includes(binding.id);
    // findConflicts 返回的 key 是归一化后的串（修饰键排序 + 大小写统一），
    // 这里也要按归一化键去查：直接拿原始串查，行里存的是 Shift+ALT+T 这类
    // 顺序不同的写法时，重复的这行自己不亮警告、对面的行却亮着，谁看了都懵
    const conflictIds = conflicts.get(normalizeForCompare(accelerator)) ?? [];
    const hasConflict = Boolean(accelerator) && conflictIds.length > 1;

    return (
      <SettingRow
        key={binding.id}
        label={binding.label}
        badge={
          <>
            {hasFailed && (
              <SettingPill tone="red">
                <AlertCircle size={11} />
                被占用
              </SettingPill>
            )}
            {hasConflict && !hasFailed && (
              <SettingPill tone="amber">
                <AlertCircle size={11} />
                与同组其他快捷键重复
              </SettingPill>
            )}
          </>
        }
        description={binding.description}
      >
        {/*
          动作区。
          三个按钮一律常驻、宽高写死：清空键位时按钮若跟着消失，整行的
          内容宽度会变，右侧几个图标会横向挪位；录制框与键位框高度也不一样，
          切换时行高会跳。都占住位置，只改 disabled / 透明度，布局就不动。
        */}
        <div className="flex items-center gap-1">
          {/* 键位框固定宽度，内容长短不一（⌘K / ⌥⇧N）时右侧按钮不会跟着挪。
              宽度与 RecordingField 共用同一个常量，两态必须严格同宽 */}
          <span className={`inline-flex ${ROW_FIELD_WIDTH} shrink-0`}>
            {isRecording ? (
              <RecordingField
                currentAccelerator={accelerator}
                onCapture={(next) => {
                  setDraft((prev) => ({ ...prev, [binding.id]: next }));
                  setRecording(null);
                  setFailed((prev) => prev.filter((f) => f !== binding.id));
                }}
                onCancel={cancelRecording}
              />
            ) : (
              <button
                type="button"
                onClick={() => startRecording(binding.id)}
                title={
                  accelerator
                    ? `点击重新录制（当前：${formatAccelerator(accelerator, isMac)}）`
                    : "点击录制快捷键"
                }
                className={`sb-keycap-slot w-full ${
                  !accelerator ? "border-dashed border-[rgba(20,21,24,0.16)]" : ""
                }`}
              >
                {accelerator ? (
                  keycapParts(accelerator).map((cap, idx) => (
                    <span key={`${cap}-${idx}`} className="sb-mech-key">
                      {cap}
                    </span>
                  ))
                ) : (
                  <span className="text-[11.5px] font-medium text-faint">
                    点击录制
                  </span>
                )}
              </button>
            )}
          </span>

          <button
            type="button"
            onClick={() => clearBinding(binding.id)}
            // 没设置键位时按钮仍在，只是不可点 —— 见上方关于「不要跳动」的说明
            disabled={!accelerator || isRecording}
            title="清空这个快捷键"
            aria-label={`清空「${binding.label}」的快捷键`}
            className={ROW_ICON_BTN}
          >
            <X size={14} />
          </button>
          <button
            type="button"
            onClick={() => resetOne(binding)}
            disabled={isRecording}
            title="恢复这一条的默认键位"
            aria-label={`恢复「${binding.label}」的默认键位`}
            className={ROW_ICON_BTN}
          >
            <RotateCcw size={14} />
          </button>

          {/* 演示放最右：它只是「看一眼」的次要动作，不该挤在键位框前面
              抢走主操作（录制 / 清空 / 恢复）的位置。键位被清空时禁用：
              没有键可演示，按钮藏在原地（同上面的「不动布局」原则） */}
          <button
            type="button"
            onClick={() => {
              const item = demoItemFor(binding, accelerator);
              if (item) setActiveShortcut(item);
            }}
            disabled={!accelerator}
            title={
              accelerator ? "播放按键演示动画" : "当前未设置键位，无可演示"
            }
            aria-label={`演示「${binding.label}」的按键`}
            className={ROW_ICON_BTN}
          >
            <Play size={14} />
          </button>
        </div>
      </SettingRow>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeaderSlot>
        <Button variant="outline" size="sm" onClick={resetAll}>
          <RotateCcw size={13} />
          全部恢复默认
        </Button>
        <Button
          variant="default"
          size="sm"
          onClick={() => void apply()}
          disabled={!dirty}
        >
          <Check size={13} />
          保存并生效
        </Button>
      </SettingsHeaderSlot>

      <SettingGroup
        title="全局快捷键"
        meta={`${GLOBAL_BINDINGS.length} 项 · 应用未聚焦时也生效`}
      >
        <div
          data-setting-id="shortcuts-global"
          className="divide-y divide-line-soft"
        >
          {GLOBAL_BINDINGS.map(renderRow)}
        </div>
      </SettingGroup>

      <SettingGroup
        title="应用内快捷键"
        meta={`${APP_BINDINGS.length} 项 · 仅在窗口聚焦时生效`}
      >
        <div
          data-setting-id="shortcuts-app"
          className="divide-y divide-line-soft"
        >
          {APP_BINDINGS.map(renderRow)}
        </div>
      </SettingGroup>

      <p className="px-0.5 text-[11.5px] leading-relaxed text-ink-muted">
        点键位框后直接按下想要的组合（必须带 ⌘ / Ctrl / ⌥ / ⇧ 之一），Esc
        取消录制； 改完点右上角「保存并生效」，未保存的改动只留在这张表里。
      </p>

      {/* 按键引导动画：点某行右侧的「演示」时弹出来，把这套键位敲一遍 */}
      <ShortcutGuideModal
        shortcut={activeShortcut}
        onClose={() => setActiveShortcut(null)}
        onTriggerAction={() => {
          /*
           * 只演示、不执行。
           *
           * 原先挂在「通用」面板下时能顺手改主题、恢复侧栏宽度；搬到快捷键页后
           * 这些回调不在手边。何况用户点「演示」只是想看看这组键长什么样，
           * 顺手把主题改了会很意外。
           */
        }}
      />
    </div>
  );
}

/**
 * 录制中的键位框。
 *
 * 用 window 的 keydown 捕获而不是给这个元素挂 onKeyDown：录制期间用户可能
 * 点过别处，但只要还在录制就该收到按键。capture 阶段拦下并 preventDefault，
 * 免得按 ⌘K 时把命令面板真给呼出来了。
 */
function RecordingField({
  currentAccelerator,
  onCapture,
  onCancel,
}: {
  currentAccelerator: string;
  onCapture: (accelerator: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  /** 录不进来的原因。静默忽略会让用户以为是自己没按对 */
  const [hint, setHint] = useState("");
  /** 已按下的修饰键，如 '⌘⇧'，让用户看到录制在进行中 */
  const [live, setLive] = useState("");
  /** 完整事件诊断，挂在 title 上备用（修饰键识别异常时排查用） */
  const [diagnostic, setDiagnostic] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === "Escape") {
        onCancel();
        return;
      }

      // 框里只显示「已经按下的修饰键」，让用户看到录制在进行中。
      // 完整的事件诊断（key/code/flags）只在看不出来时才有意义，
      // 常驻显示会让框里内容一直变，所以挪去 title 里备用
      const held = [
        event.metaKey && "⌘",
        event.ctrlKey && "⌃",
        event.altKey && "⌥",
        event.shiftKey && "⇧",
      ]
        .filter(Boolean)
        .join("");
      setLive(held || "");
      setDiagnostic(
        `flags=${
          [
            event.metaKey && "meta",
            event.ctrlKey && "ctrl",
            event.altKey && "alt",
            event.shiftKey && "shift",
          ]
            .filter(Boolean)
            .join("+") || "none"
        } key=${event.key} code=${event.code}`
      );

      const accelerator = eventToAccelerator(event);
      if (!accelerator) {
        // 单个修饰键是正常的中间状态，不提示；其余情况说明这个键认不出来
        if (!isModifierKey(event.key)) setHint("这个键不支持，换一个试试");
        return;
      }
      // 没有修饰键的组合会跟普通打字冲突，必须带一个
      if (!/Command|Control|Alt|Shift/.test(accelerator)) {
        setHint("需要带上 ⌘ / Ctrl / ⌥ / ⇧ 这类修饰键");
        return;
      }
      setHint("");
      onCapture(accelerator);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel, onCapture]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  /**
   * 录制期间关掉所有快捷键。
   *
   * 放在 effect 里而不是 startRecording 里：取消、保存、组件卸载（比如切到
   * 别的设置分类）都要恢复，统一挂在生命周期上不会漏掉某条退出路径。
   */
  useEffect(() => {
    setRecordingShortcut(true);
    return () => setRecordingShortcut(false);
  }, []);

  /*
   * 尺寸写死，且宽度与行内键位框完全一致（见 ROW_FIELD_WIDTH）。
   *
   * 早先这里用 w-[132px]，而键位框那格只有 104px —— 录制时这一格突然变宽，
   * 把右侧的清空/重置按钮顶出去，两个按钮叠在一起糊成一团。
   * 现在两者同宽，进入与退出录制都不会让任何元素横向移动。
   *
   * 「原 ⌥⇧N」的提示也不再挂在框外：那会额外占宽。改成把原键位塞进 title，
   * 鼠标悬停就能看到，不再影响布局。
   */
  return (
    <span
      ref={ref}
      tabIndex={-1}
      title={
        hint ||
        diagnostic ||
        (currentAccelerator
          ? `按下想用的组合键，Esc 取消；当前为 ${formatAccelerator(
              currentAccelerator,
              isMac
            )}`
          : "按下想用的组合键，Esc 取消")
      }
      className={`sb-keycap-slot is-rec w-full outline-none text-[12px] font-bold ${
        hint ? "border-ochre bg-ochre-wash text-ochre" : "text-ink"
      }`}
    >
      <span className="truncate px-1.5">{hint || live || "请按下组合键..."}</span>
    </span>
  );
}
