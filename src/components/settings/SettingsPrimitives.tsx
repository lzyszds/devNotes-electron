import {
  createContext,
  useContext,
  useRef,
  useState,
  type InputHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "../ui";
import Tooltip from "../ui/Tooltip";
import { cn } from "../../lib/utils";

/*
 * ==========================================================================
 * 设置页统一视觉原语（严格跟随项目现有双主题令牌 --cf-*）
 *
 * - 默认毛玻璃主题（glass）：冷白磨砂 + 靛蓝主色（--cf-accent）；
 * - 马卡龙主题（macaron）：暖奶油纸面 + 粉彩贴纸 + 炭黑主色（--cf-accent）；
 * - 全部使用语义变量，不硬编码单一主题颜色，切换主题即时同步。
 * ==========================================================================
 */

export interface SettingsChromeContextValue {
  /** 当前所在面板是否正处于激活显示状态 */
  active: boolean;
  /** 面板标题行右侧动作槽位容器 */
  headerSlotEl: HTMLElement | null;
  /** 搜索跳转定位的目标 settingId（用于短暂高亮提醒） */
  highlightedSettingId: string | null;
}

export const SettingsChromeContext = createContext<SettingsChromeContextValue>({
  active: false,
  headerSlotEl: null,
  highlightedSettingId: null,
});

/**
 * 把子面板的「状态说明 + 操作按钮」传送到对应卡片标题行右侧槽位。
 */
export function SettingsHeaderSlot({
  status,
  children,
}: {
  status?: ReactNode;
  children: ReactNode;
}) {
  const { active, headerSlotEl } = useContext(SettingsChromeContext);
  if (!active || !headerSlotEl) return null;
  return createPortal(
    <>
      {status != null && status !== false && (
        <span
          title={typeof status === "string" ? status : undefined}
          className="hidden lg:inline-block min-w-0 max-w-[220px] truncate text-[12px] text-ink-muted mr-1"
        >
          {status}
        </span>
      )}
      {children}
    </>,
    headerSlotEl
  );
}

/**
 * 分组块：卡外轻标题 + 凹槽行表容器。
 */
export function SettingGroup({
  title,
  meta,
  children,
  className,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-2", className)}>
      <div className="flex items-baseline justify-between gap-3 px-0.5">
        <h3 className="text-[11px] font-mono font-bold text-ink-muted tracking-wider uppercase truncate">
          {title}
        </h3>
        {meta && (
          <span className="text-[11px] text-ink-muted truncate shrink-0 max-w-[65%]">
            {meta}
          </span>
        )}
      </div>
      <div className="sb-inner-group-box divide-y divide-line-soft">
        {children}
      </div>
    </section>
  );
}

/** 分组行表内的单行设置项 */
export function SettingRow({
  label,
  badge,
  description,
  children,
  sub = false,
  disabled = false,
  stack = false,
  settingId,
  controlClassName,
  className,
}: {
  label: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** 从属子项（如「自动保存 → 写入延迟」） */
  sub?: boolean;
  disabled?: boolean;
  /** 竖排布局 */
  stack?: boolean;
  /** 供跨分区搜索点击跳转时定位并高亮 */
  settingId?: string;
  controlClassName?: string;
  className?: string;
}) {
  const { highlightedSettingId } = useContext(SettingsChromeContext);
  const highlighted = Boolean(settingId && highlightedSettingId === settingId);

  return (
    <div
      data-setting-id={settingId}
      className={cn(
        "relative px-4 py-3 transition-colors duration-300",
        stack
          ? "flex flex-col items-stretch gap-2.5"
          : "flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-5",
        sub && "bg-sheet/45 sm:pl-7",
        disabled && "opacity-45 pointer-events-none",
        highlighted && "bg-cobalt-wash/80",
        className
      )}
    >
      {sub && (
        <span
          aria-hidden
          className="hidden sm:block absolute left-4 top-3 bottom-3 w-[2px] rounded-full bg-line-strong"
        />
      )}

      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-ink flex items-center gap-2 flex-wrap">
          <span>{label}</span>
          {badge}
        </div>
        {description && (
          <div className="mt-0.5 text-[11.5px] leading-[1.55] text-ink-muted">
            {description}
          </div>
        )}
      </div>

      {children !== undefined && (
        <div
          className={cn(
            stack
              ? "w-full flex flex-col gap-2.5"
              : "shrink-0 flex items-center justify-end gap-2",
            controlClassName
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** 带显隐切换的密码 / API Key 输入框 */
export function SecretInput({
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={cn("relative flex items-center w-full", className)}>
      <Input
        type={visible ? "text" : "password"}
        className="pr-9 font-mono text-xs"
        {...props}
      />
      <Tooltip content={visible ? "隐藏" : "显示"}>
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "隐藏内容" : "显示内容"}
          className="absolute right-1.5 w-6 h-6 rounded-md text-ink-muted hover:text-ink hover:bg-wash grid place-items-center transition-colors cursor-pointer"
        >
          {visible ? (
            <EyeOff className="w-3.5 h-3.5" />
          ) : (
            <Eye className="w-3.5 h-3.5" />
          )}
        </button>
      </Tooltip>
    </div>
  );
}

/** 分段切换控件（凹槽底 + 浮起白片） */
export function SegmentedControl<T extends string | number>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      className={cn(
        "inline-flex items-center gap-0.5 p-1 rounded-[10px] bg-wash shadow-[inset_0_1.5px_3px_rgba(15,23,42,0.07)]",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "h-[26px] px-2.5 rounded-[7px] text-[12px] transition-[background-color,color,box-shadow] whitespace-nowrap cursor-pointer",
              active
                ? "bg-white text-ink font-semibold shadow-[0_2px_6px_-2px_rgba(15,23,42,0.16)]"
                : "text-ink-muted hover:text-ink font-medium"
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** 语义状态胶囊（走主题语义色） */
export function SettingPill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "green" | "amber" | "red";
  children: ReactNode;
  className?: string;
}) {
  const styles = {
    neutral: "bg-wash border-line text-ink-muted",
    green: "bg-jade-wash border-transparent text-jade",
    amber: "bg-ochre-wash border-transparent text-ochre",
    red: "bg-danger-wash border-transparent text-danger",
  }[tone];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 h-[21px] px-2.5 rounded-full border text-[11px] font-semibold whitespace-nowrap",
        styles,
        className
      )}
    >
      {children}
    </span>
  );
}

/** 行内测试 / 状态反馈条 */
export function SettingFeedback({
  tone,
  children,
  right,
  className,
}: {
  tone: "ok" | "err" | "warn";
  children: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  const styles = {
    ok: "bg-jade-wash border-jade/15 text-jade",
    err: "bg-danger-wash border-danger/15 text-danger",
    warn: "bg-ochre-wash border-ochre/15 text-ochre",
  }[tone];

  return (
    <div
      role="status"
      className={cn(
        "px-3.5 py-2.5 rounded-xl border text-[12px] flex items-center justify-between gap-3",
        styles,
        className
      )}
    >
      <div className="min-w-0 flex-1 break-all select-text">{children}</div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

/** 设置页统一下拉触发器追加类名（严格配合 @/components/ui/Select 使用） */
export const SETTING_SELECT_CLS =
  "h-8 rounded-[10px] border-line bg-sheet text-[12.5px] font-medium text-ink shadow-2xs hover:border-line-strong";

/**
 * 触感拖动滑块（替代原生 range input，用于语音朗读语速 / 音调 / 音量）。
 * 支持指针拖拽与键盘方向键调节，颜色跟随当前主题 --cf-accent。
 */
export function TactileScrubSlider({
  value,
  min,
  max,
  step = 0.1,
  ariaLabel,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  ariaLabel: string;
  onChange: (next: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const clampAndSnap = (raw: number) => {
    const snapped = Math.round((raw - min) / step) * step + min;
    const clamped = Math.max(min, Math.min(max, snapped));
    return Number(clamped.toFixed(4));
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onChange(clampAndSnap(min + ratio * (max - min)));
  };

  const pct =
    max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(clampAndSnap(value + step));
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(clampAndSnap(value - step));
        }
      }}
      className="sb-scrub-track outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30"
    >
      <div className="sb-scrub-fill" style={{ width: `${pct}%` }} />
      <div
        className="sb-scrub-bar"
        style={{ left: `clamp(4px, calc(${pct}% - 2px), calc(100% - 7px))` }}
      />
    </div>
  );
}
