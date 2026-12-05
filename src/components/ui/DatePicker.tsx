/*
 * 日期 / 时间选择器：基于 shadcn 原语自己拼，取代原生 <input type="date|time">。
 *
 * 为什么不用原生控件：各平台的日期弹层长得完全不一样（Chrome 是日历面板、Safari 是滚轮、
 * 还会弹出系统级的数字键盘），和这套冷白玻璃弹窗同框时像另一套系统。这里统一成
 * Popover + 自绘网格，日期值仍走 "YYYY-MM-DD"、时间值仍走 "HH:mm" 字符串 —— 调用方不用改数据格式。
 *
 * 没有引 react-day-picker / date-fns：我们只需要「月视图 + 点选一天」，一个几十行的
 * 网格比一整套依赖轻，也免得为中文显示再配一次 locale。
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";
import { cn } from "@/lib/utils";

type Tone = "line" | "solid";

function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

function toKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** 月历网格：周一起始，补满整月前后 = 6 行 × 7 列，格子高度固定不跳动 */
function MonthGrid({ value, onPick }: { value: string; onPick: (key: string) => void }) {
  const selected = parseKey(value);
  const [cursor, setCursor] = useState(() => new Date(selected.getFullYear(), selected.getMonth(), 1));
  const todayKey = toKey(new Date());

  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [cursor]);

  const shift = (delta: number) => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));

  return (
    <div className="w-[252px]">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label="上个月"
          className="grid h-7 w-7 place-items-center rounded-full text-ink-muted transition-colors hover:bg-[rgba(17,21,28,0.05)] hover:text-ink"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="text-[12.5px] font-semibold text-ink">
          {cursor.getFullYear()} 年 {cursor.getMonth() + 1} 月
        </span>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label="下个月"
          className="grid h-7 w-7 place-items-center rounded-full text-ink-muted transition-colors hover:bg-[rgba(17,21,28,0.05)] hover:text-ink"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAYS.map((w) => (
          <span key={w} className="pb-1 text-[10px] font-medium text-faint">
            {w}
          </span>
        ))}
        {cells.map((d) => {
          const key = toKey(d);
          const inMonth = d.getMonth() === cursor.getMonth();
          const isSel = key === value;
          const isToday = key === todayKey;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={isSel}
              onClick={() => onPick(key)}
              className={cn(
                "mx-auto grid h-8 w-8 place-items-center rounded-[9px] text-[12px] tabular-nums transition-colors",
                inMonth ? "text-ink" : "text-faint/70",
                !isSel && "hover:bg-[rgba(17,21,28,0.05)]",
                isToday && !isSel && "font-semibold text-cobalt",
                isSel && "bg-cobalt font-semibold text-white shadow-[0_4px_10px_-4px_rgba(59,91,217,0.65)]",
              )}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 时间列：小时 00–23、分钟按 5 分钟步长；选取后自动跳下一列或收起 */
function TimeColumns({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [hh, mm] = value.split(":");
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
  const minutes = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
  const column = "flex max-h-[188px] w-[52px] flex-col items-center gap-0.5 overflow-y-auto px-1 pb-1";
  const item = (active: boolean) =>
    cn(
      "h-7 w-full shrink-0 rounded-[7px] text-[12px] tabular-nums transition-colors",
      active ? "bg-cobalt font-semibold text-white" : "text-ink-muted hover:bg-[rgba(17,21,28,0.05)] hover:text-ink",
    );

  return (
    <div className="flex gap-1">
      <div className={column}>
        {hours.map((h) => (
          <button key={h} type="button" className={item(h === hh)} onClick={() => onChange(`${h}:${mm}`)}>
            {h}
          </button>
        ))}
      </div>
      <div className={column}>
        {minutes.map((m) => (
          <button key={m} type="button" className={item(m === mm)} onClick={() => onChange(`${hh}:${m}`)}>
            {m}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  /** 与输入框一致的视觉：line = 细边框（表单内），solid = 玻璃面（筛选条） */
  tone?: Tone;
  className?: string;
  disabled?: boolean;
}

export function DatePicker({ value, onChange, tone = "line", className, disabled }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const d = parseKey(value);
  const label = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  const triggerCls =
    tone === "solid"
      ? "rounded-full border border-line bg-white/70 hover:bg-white"
      : "rounded-[11px] border border-[rgba(17,21,28,0.1)] bg-white hover:border-[rgba(17,21,28,0.2)]";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex h-[38px] w-full items-center justify-between px-3 text-[12.5px] text-ink outline-none transition-colors",
            "focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/22 disabled:cursor-not-allowed disabled:opacity-50",
            triggerCls,
            className,
          )}
        >
          <span className="truncate tabular-nums">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-3">
        <MonthGrid
          value={value}
          onPick={(key) => {
            onChange(key);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function TimePicker({ value, onChange, tone = "line", className, disabled }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerCls =
    tone === "solid"
      ? "rounded-full border border-line bg-white/70 hover:bg-white"
      : "rounded-[11px] border border-[rgba(17,21,28,0.1)] bg-white hover:border-[rgba(17,21,28,0.2)]";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex h-[38px] w-full items-center justify-between px-3 text-[12.5px] text-ink outline-none transition-colors",
            "focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/22 disabled:cursor-not-allowed disabled:opacity-50",
            triggerCls,
            className,
          )}
        >
          <span className="truncate tabular-nums">{value || "--:--"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <TimeColumns value={value || "00:00"} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}
