import {
  createContext,
  useContext,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
import { Switch as ShadcnSwitch } from "../ui/shadcn/switch";
import Tooltip from "../ui/Tooltip";
import { cn } from "../../lib/utils";
import { useUiPrefsStore } from "../../store/uiPrefsStore";

function useIsMacaron(): boolean {
  return useUiPrefsStore((s) => s.appTheme === "macaron");
}

/*
 * ==========================================================================
 * 设置弹窗统一视觉原语（冷白 · 玻璃 · 靛蓝 · 分组行表体系）
 *
 * 所有 7 个设置面板共用这一套行容器、按钮、输入与状态胶囊，避免各面板
 * 自抄一套样式导致暖灰、冷灰（slate-*）与靛蓝互相打架。
 * ==========================================================================
 */

export interface SettingsChromeContextValue {
  /** 当前所在面板是否正处于激活显示状态 */
  active: boolean;
  /** 顶栏右侧动作区容器（由 SettingsModal 挂载） */
  headerSlotEl: HTMLElement | null;
  /** 底部操作栏左/右容器（由 SettingsModal 挂载） */
  footerStatusEl: HTMLElement | null;
  footerActionsEl: HTMLElement | null;
  /** 搜索跳转定位的目标 settingId（用于短暂高亮提醒） */
  highlightedSettingId: string | null;
}

export const SettingsChromeContext = createContext<SettingsChromeContextValue>({
  active: false,
  headerSlotEl: null,
  footerStatusEl: null,
  footerActionsEl: null,
  highlightedSettingId: null,
});

/**
 * 把子面板自己的顶栏动作（如快捷键的「全部恢复默认 / 保存并生效」）
 * 传送到 SettingsModal 固定顶栏右侧；仅当前面板激活时挂载，避免多面板抢占槽位。
 */
export function SettingsHeaderSlot({ children }: { children: ReactNode }) {
  const { active, headerSlotEl } = useContext(SettingsChromeContext);
  if (!active || !headerSlotEl) return null;
  return createPortal(children, headerSlotEl);
}

/**
 * 把子面板的「测试 + 保存」底栏传送到 SettingsModal 底部固定条；
 * 传入 status（左侧状态说明）与 actions（右侧按钮组）。
 */
export function SettingsFooterSlot({
  status,
  actions,
}: {
  status?: ReactNode;
  actions: ReactNode;
}) {
  const { active, footerStatusEl, footerActionsEl } = useContext(
    SettingsChromeContext
  );
  if (!active || !footerStatusEl || !footerActionsEl) return null;
  return (
    <>
      {createPortal(status ?? null, footerStatusEl)}
      {createPortal(actions, footerActionsEl)}
    </>
  );
}

/**
 * 分组块：分组标题 + 白色行表是同一张卡片。
 * 标题放进卡片内（px-4 与行内文字左缘对齐），卡片外不再漂浮一行小字——
 * 之前标题悬在卡外、行表贴边，两块各自对齐，读起来像拼接。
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
  const isMacaron = useIsMacaron();
  return (
    <section
      className={cn(
        "overflow-hidden shadow-tile",
        isMacaron
          ? "mac-setting-group rounded-[16px] border border-white/95 ring-1 ring-[rgba(26,25,22,0.06)] bg-white"
          : "rounded-2xl border border-white/90 ring-1 ring-line bg-[rgba(255,255,255,0.92)]",
        className
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-3 h-9 px-4 border-b border-line-soft",
          isMacaron ? "bg-[#FAF8F2]" : "bg-[rgba(248,250,254,0.85)]"
        )}
      >
        <h3 className="text-[12px] font-semibold text-ink-2 tracking-[0.01em] flex items-center gap-2 min-w-0">
          {isMacaron && (
            <span aria-hidden className="mac-group-dot w-1.5 h-1.5 rounded-full shrink-0" />
          )}
          <span className="truncate">{title}</span>
        </h3>
        {meta && (
          <span className="text-[11.5px] text-ink-muted truncate">{meta}</span>
        )}
      </div>
      <div className="divide-y divide-line-soft">{children}</div>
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
  /** 从属子项（如「自动保存 → 写入延迟」），使用暖灰缩进底色 + 左侧细竖线区分层级 */
  sub?: boolean;
  disabled?: boolean;
  /** 竖排布局（适合芯片选择器、多选模型清单等占据整行宽度的控件） */
  stack?: boolean;
  /** 供跨分区搜索点击跳转时定位并高亮 */
  settingId?: string;
  controlClassName?: string;
  className?: string;
}) {
  const { highlightedSettingId } = useContext(SettingsChromeContext);
  const isMacaron = useIsMacaron();
  const highlighted = Boolean(settingId && highlightedSettingId === settingId);

  return (
    <div
      data-setting-id={settingId}
      className={cn(
        "relative px-4 py-3.5 transition-colors",
        stack
          ? "flex flex-col items-stretch gap-2.5"
          : "flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-5",
        sub && (isMacaron ? "bg-[rgba(244,241,234,0.55)] sm:pl-[30px]" : "bg-[rgba(17,21,28,0.022)] sm:pl-[30px]"),
        disabled && "opacity-45 pointer-events-none",
        highlighted && (isMacaron ? "bg-[rgba(243,229,188,0.48)]" : "bg-cobalt-wash/80"),
        className
      )}
    >
      {sub && (
        <span
          aria-hidden
          className={cn(
            "hidden sm:block absolute left-4 top-3 bottom-3 w-0.5 rounded-full",
            isMacaron ? "bg-[var(--mac-butter-deep)]" : "bg-cobalt/35"
          )}
        />
      )}

      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-ink flex items-center gap-2 flex-wrap">
          <span>{label}</span>
          {badge}
        </div>
        {description && (
          <div className="mt-0.5 text-[12px] leading-[1.5] text-ink-muted">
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

/** 统一设置按钮：h-8 (32px)，靛蓝渐变主按钮与白底细框次按钮 */
export function SettingButton({
  variant = "secondary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "subtle" | "danger";
}) {
  const isMacaron = useIsMacaron();
  const styles = isMacaron
    ? {
        primary:
          "border-transparent bg-[var(--cf-accent)] text-white hover:bg-[var(--cf-accent-deep)] shadow-[0_1px_0_rgba(255,255,255,.16)_inset,0_4px_10px_-6px_rgba(28,28,28,.5)]",
        secondary:
          "bg-white border-line text-ink hover:bg-wash shadow-[0_1px_0_rgba(255,255,255,.9)_inset,0_1px_2px_rgba(48,44,36,.05)]",
        subtle: "bg-wash border-transparent text-ink hover:bg-wash-strong",
        danger:
          "bg-white border-danger/25 text-danger hover:bg-danger-wash",
      }[variant]
    : {
        primary:
          "border-transparent bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_58%,#2F49C4_100%)] text-white hover:brightness-[1.06] shadow-[0_1px_0_rgba(255,255,255,.28)_inset,0_6px_14px_-8px_rgba(59,91,217,.8)]",
        secondary:
          "bg-white/90 border-line text-ink hover:bg-white shadow-[0_1px_2px_rgba(17,21,28,.04)]",
        subtle: "bg-wash border-transparent text-ink hover:bg-wash-strong",
        danger:
          "bg-white border-danger/25 text-danger hover:bg-danger-wash",
      }[variant];

  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 h-8 px-3 border text-[12.5px] font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none cursor-pointer",
        isMacaron ? "rounded-[10px]" : "rounded-full",
        styles,
        className
      )}
      {...props}
    />
  );
}

/** 统一设置输入框：h-8 (32px)，聚焦环跟随主题 */
export function SettingInput({
  mono = false,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  const isMacaron = useIsMacaron();
  return (
    <input
      className={cn(
        "h-8 w-full px-2.5 border border-line text-ink placeholder:text-faint outline-none transition-[background-color,border-color,box-shadow]",
        isMacaron
          ? "rounded-[9px] bg-white focus:border-ink-2 focus:ring-2 focus:ring-[rgba(28,28,28,0.12)]"
          : "rounded-[10px] bg-white/88 focus:bg-white focus:border-cobalt focus:ring-2 focus:ring-cobalt/15",
        mono ? "font-mono text-[12.5px]" : "text-[13px]",
        className
      )}
      {...props}
    />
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
      <SettingInput
        mono
        type={visible ? "text" : "password"}
        className="pr-9"
        {...props}
      />
      <Tooltip content={visible ? "隐藏" : "显示"}>
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "隐藏内容" : "显示内容"}
          className="absolute right-1.5 w-6 h-6 rounded-[7px] text-ink-muted hover:text-ink hover:bg-wash grid place-items-center transition-colors cursor-pointer"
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

/** 分段切换控件（如 5秒 / 10秒 / 30秒，或 OpenAI 兼容 / LibreTranslate） */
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
  const isMacaron = useIsMacaron();
  return (
    <div
      className={cn(
        "inline-flex items-center gap-0.5 p-0.5",
        isMacaron
          ? "rounded-[10px] bg-[rgba(26,25,22,0.05)]"
          : "rounded-full bg-[rgba(17,21,28,0.045)]",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "h-[26px] px-3 text-[12.5px] transition-[background-color,color,box-shadow] whitespace-nowrap cursor-pointer",
              isMacaron ? "rounded-[8px]" : "rounded-full",
              active
                ? isMacaron
                  ? "bg-white text-ink font-semibold shadow-[0_1px_2px_rgba(48,44,36,.10)]"
                  : "bg-white text-ink font-semibold shadow-[0_1px_2px_rgba(17,21,28,.08)]"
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

/** 语义状态胶囊 */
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
    neutral: "bg-wash border-transparent text-ink-muted",
    green: "bg-jade-wash border-transparent text-jade",
    amber: "bg-ochre-wash border-transparent text-ochre",
    red: "bg-danger-wash border-transparent text-danger",
  }[tone];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 h-[21px] px-2 rounded-full border text-[11.5px] font-medium whitespace-nowrap",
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
    ok: "bg-jade-wash border-transparent text-jade",
    err: "bg-danger-wash border-transparent text-danger",
    warn: "bg-ochre-wash border-transparent text-ochre",
  }[tone];

  return (
    <div
      className={cn(
        "px-3 py-2 rounded-[8px] border text-[12.5px] flex items-center justify-between gap-3",
        styles,
        className
      )}
    >
      <div className="min-w-0 flex-1 break-all select-text">{children}</div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

/** 设置页统一下拉触发器追加类名（把 Select.tsx 默认 h-9 收成 h-8 对齐） */
export const SETTING_SELECT_CLS =
  "h-8 rounded-[9px] border-line text-[13px] font-normal shadow-none";

/** 设置页专用开关：未选中轨随主题冷/暖灰，选中轨走主题主动作色（毛玻璃靛蓝 / 马卡龙炭黑） */
export function SettingSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const isMacaron = useIsMacaron();
  return (
    <ShadcnSwitch
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        "data-[state=checked]:bg-cobalt",
        isMacaron
          ? "data-[state=unchecked]:bg-[rgba(26,25,22,0.16)]"
          : "data-[state=unchecked]:bg-[rgba(17,21,28,0.16)]"
      )}
    />
  );
}
