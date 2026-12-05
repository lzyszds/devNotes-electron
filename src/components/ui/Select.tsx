import { useMemo } from "react";
import Tooltip from "./Tooltip";
import {
  Select as ShadcnSelect,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "./shadcn/select";
import { cn } from "../../lib/utils";

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
  disabled?: boolean;
  group?: string;
  children?: SelectOption<T>[];
}

export interface SelectProps<T extends string | number = string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  title?: string;
  menuMinWidth?: number | string;
  size?: "md" | "sm";
  placement?: "down" | "up";
}

const EMPTY_SENTINEL = "__devnotes_select_empty__";

function toRadixValue(value: string | number): string {
  if (value === "") return EMPTY_SENTINEL;
  return String(value);
}

function fromRadixValue<T extends string | number>(
  raw: string,
  options: SelectOption<T>[],
): T {
  if (raw === EMPTY_SENTINEL) {
    const empty = findOption(options, "" as T);
    return empty ? empty.value : ("" as T);
  }
  const matched = findOptionByString(options, raw);
  if (matched) return matched.value;
  const asNum = Number(raw);
  if (Number.isFinite(asNum)) {
    const numHit = findOption(options, asNum as T);
    if (numHit) return numHit.value;
  }
  return raw as T;
}

function findOption<T extends string | number>(
  options: SelectOption<T>[],
  value: T,
): SelectOption<T> | undefined {
  for (const opt of options) {
    if (opt.children?.length) {
      const child = opt.children.find((c) => c.value === value);
      if (child) return child;
    } else if (opt.value === value) {
      return opt;
    }
  }
  return undefined;
}

function findOptionByString<T extends string | number>(
  options: SelectOption<T>[],
  raw: string,
): SelectOption<T> | undefined {
  for (const opt of options) {
    if (opt.children?.length) {
      const child = opt.children.find((c) => String(c.value) === raw);
      if (child) return child;
    } else if (String(opt.value) === raw) {
      return opt;
    }
  }
  return undefined;
}

type RenderBlock<T extends string | number> =
  | { type: "items"; items: SelectOption<T>[] }
  | { type: "group"; label: string; items: SelectOption<T>[] };

function buildBlocks<T extends string | number>(
  options: SelectOption<T>[],
): RenderBlock<T>[] {
  const blocks: RenderBlock<T>[] = [];
  let pending: SelectOption<T>[] = [];
  let pendingGroup: string | undefined;

  const flushPending = () => {
    if (!pending.length) return;
    if (pendingGroup) {
      blocks.push({ type: "group", label: pendingGroup, items: pending });
    } else {
      blocks.push({ type: "items", items: pending });
    }
    pending = [];
    pendingGroup = undefined;
  };

  for (const opt of options) {
    if (opt.children?.length) {
      flushPending();
      blocks.push({ type: "group", label: opt.label, items: opt.children });
      continue;
    }
    const g = opt.group;
    if (g !== pendingGroup) {
      flushPending();
      pendingGroup = g;
    }
    pending.push(opt);
  }
  flushPending();
  return blocks;
}

/** 与项目其余控件统一：32px 高、7px 圆角、暖灰边框、炭黑聚焦环 */
const triggerSizes = {
  md: "h-8 min-w-[88px] px-2.5 text-[13px] font-normal",
  sm: "h-7 min-w-[76px] px-2 text-[12px] font-medium",
} as const;

export default function Select<T extends string | number = string>({
  value,
  options,
  onChange,
  placeholder = "请选择",
  disabled = false,
  className = "",
  title,
  menuMinWidth,
  size = "md",
  placement = "down",
}: SelectProps<T>) {
  const blocks = useMemo(() => buildBlocks(options), [options]);
  const selected = findOption(options, value);
  const radixValue = toRadixValue(value);

  const orphan =
    selected == null && String(value).length > 0
      ? ({ value, label: String(value) } as SelectOption<T>)
      : null;

  const contentStyle =
    menuMinWidth != null
      ? {
          minWidth:
            typeof menuMinWidth === "number"
              ? `${menuMinWidth}px`
              : menuMinWidth,
        }
      : undefined;

  const trigger = (
    <SelectTrigger
      disabled={disabled}
      className={cn(
        triggerSizes[size],
        "w-full rounded-[7px] border border-[#E6E6E3] bg-white text-[#191918] placeholder:text-[#9B9A97] outline-none transition-all",
        /* 聚焦环跟 Input / Button 统一：靛蓝 20% 的细环 + 靛蓝描边。
           原来是 #1C1C1C 纯黑 1px 环，在暖灰底上像给控件套了根黑铁丝。 */
        "shadow-none focus:border-[var(--cf-accent)] focus:ring-2 focus:ring-[var(--cf-accent)]/20",
        disabled && "opacity-50 cursor-not-allowed",
        className
      )}
    >
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
  );

  return (
    <ShadcnSelect
      value={radixValue}
      disabled={disabled}
      onValueChange={(next) => onChange(fromRadixValue(next, options))}
    >
      {title ? <Tooltip content={title}>{trigger}</Tooltip> : trigger}

      <SelectContent
        side={placement === "up" ? "top" : "bottom"}
        position="popper"
        style={contentStyle}
        className={cn(
          // 强制覆盖 shadcn 默认：bg-popover / text-popover-foreground / shadow-md / rounded-md / border
          "bg-white text-[#191918] shadow-none border border-[#E6E6E3] rounded-[10px]",
          // 下拉面板柔和阴影（项目统一的模态框阴影色板）
          "shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)]",
          // 限制最大高度（最多360px，不超出屏幕可用高度），超出则滚动；
          // 配合 shadcn SelectContent 自带的 overflow-y-auto，下拉不会再撑破屏幕
          "max-h-[min(360px,var(--radix-select-content-available-height))] overflow-y-auto",
          // 打开/关闭动画：animate-in / animate-out 由 index.css 里的 @utility 补全
          // （映射到 tw-animate-css 的 --animate-in / --animate-out），配合
          // fade-in-0 / zoom-in-95 实现淡入 + 微放大，与项目其余浮层完全一致
          "data-[state=open]:animate-in data-[state=closed]:animate-out",
          "data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0",
          "data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95"
        )}
      >
        {orphan && (
          <SelectGroup>
            <SelectItem
              value={toRadixValue(orphan.value)}
              className="text-[#191918]"
            >
              {orphan.label}
            </SelectItem>
          </SelectGroup>
        )}
        {blocks.map((block, index) => {
          if (block.type === "items") {
            return (
              <SelectGroup key={`items-${index}`}>
                {block.items.map((item) => (
                  <SelectItem
                    key={toRadixValue(item.value)}
                    value={toRadixValue(item.value)}
                    disabled={item.disabled}
                    className={cn(
                      "text-[#191918] transition-colors",
                      disabled && "opacity-40 cursor-not-allowed",
                      // 悬停态：暖灰底 + 炭黑字，覆盖 shadcn 默认 focus:bg-accent
                      "data-[highlighted]:bg-[#F7F7F5] data-[highlighted]:text-[#1C1C1C]"
                    )}
                  >
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            );
          }
          return (
            <SelectGroup key={`group-${block.label}-${index}`}>
              {/* 分组标题：小字号、灰色、半大写，视觉上与选项区分 */}
              <SelectLabel
                className="px-3 py-2 text-[11px] font-semibold text-[#5F5E5B] tracking-[0.02em] uppercase"
              >
                {block.label}
              </SelectLabel>
              {block.items.map((item) => (
                <SelectItem
                  key={toRadixValue(item.value)}
                  value={toRadixValue(item.value)}
                  disabled={item.disabled}
                  className={cn(
                    "text-[#191918] transition-colors",
                    disabled && "opacity-40 cursor-not-allowed",
                    "data-[highlighted]:bg-[#F7F7F5] data-[highlighted]:text-[#1C1C1C]"
                  )}
                >
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          );
        })}
        {blocks.length === 0 && !orphan && (
          <div className="px-3 py-2 text-xs text-[#5F5E5B]">暂无选项</div>
        )}
      </SelectContent>
    </ShadcnSelect>
  );
}
