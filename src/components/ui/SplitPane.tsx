import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useUiPrefsStore } from "../../store/uiPrefsStore";

/*
 * 可拖拽的左右分栏。
 *
 * 动机：工具页的双栏原先都是 `grid lg:grid-cols-2` —— 断点一成不变的五五开。
 * JSON 输入长、对比结果短，或者正则文本长、匹配列表短的时候，用户只能干看着
 * 一半宽度空在那儿。这里把「分几比几」交给用户，比例写进 uiPrefsStore 持久化。
 *
 * 与翻译页那套手写 splitter 的取舍差异：
 * - 那边是两张大卡片 + 挂件（比例气泡、双击复原），拖拽期间 local state 驱动；
 * - 这里是「工具页通用件」，任何工具塞两个卡片进去就能用，气泡和标签都做成
 *   可选参数。指针捕获、select-none、aria 语义两边一致。
 *
 * 移动端（< md）不出现分栏条，退回上下单列：窄屏上左右各 300px 的编辑器
 * 还不如上下堆叠好用。
 */

/** 每一侧的最小宽度，低于这个值卡片标题栏的操作区就挤没了 */
const MIN_PANE_PX = 260;

export interface SplitPaneProps {
  /** 持久化键：同一工具内多处分栏要给不同的 key，否则会互相覆盖 */
  storageKey: string;
  left: ReactNode;
  right: ReactNode;
  /** 初始比例（左栏占比），默认 0.5 */
  defaultRatio?: number;
  /** 自定义分栏条标题；不传就用默认文案 */
  handleTitle?: string;
  /** 左 / 右卡片的标签，拖拽时显示在比例气泡上（如「输入 / 输出」） */
  paneLabels?: [string, string];
  /** 双栏容器追加类名（保留 tool-cascade 等原有落位动画） */
  className?: string;
}

export default function SplitPane({
  storageKey,
  left,
  right,
  defaultRatio = 0.5,
  handleTitle = "拖动调整左右宽度 · 双击复原",
  paneLabels,
  className = "",
}: SplitPaneProps) {
  const stored = useUiPrefsStore((s) => s.splitRatios[storageKey]);
  const setSplitRatio = useUiPrefsStore((s) => s.setSplitRatio);

  const containerRef = useRef<HTMLDivElement>(null);
  const ratioRef = useRef(stored ?? defaultRatio);
  const [ratio, setRatio] = useState(stored ?? defaultRatio);
  const [dragging, setDragging] = useState(false);
  /** 分栏条是否真的可拖（受容器宽度约束），窄到放不下两栏时直接隐藏 */
  const [resizable, setResizable] = useState(true);

  // 别的入口改了同一条比例（云端同步写回、设置页复原）时跟一下
  useLayoutEffect(() => {
    if (dragging) return;
    if (typeof stored !== "number") return;
    ratioRef.current = stored;
    setRatio(stored);
  }, [stored, dragging]);

  /*
   * 容器变窄时把存下来的比例夹回安全区间，并把分栏条藏起来。
   * 用 ResizeObserver 而不是 window.resize：侧栏展开 / 收起时窗口尺寸没变，
   * 只是工具区被挤窄了，靠窗口事件收不到。
   */
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const canResize = width >= MIN_PANE_PX * 2 + 24;
      setResizable(canResize);
      if (!canResize) return;
      const min = MIN_PANE_PX / width;
      const clamped = Math.min(Math.max(ratioRef.current, min), 1 - min);
      if (clamped !== ratioRef.current) {
        ratioRef.current = clamped;
        setRatio(clamped);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const commit = useCallback(
    (next: number) => {
      ratioRef.current = next;
      setSplitRatio(storageKey, next);
    },
    [setSplitRatio, storageKey]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const el = containerRef.current;
    if (!el || el.clientWidth <= 0) return;
    const rect = el.getBoundingClientRect();
    const min = MIN_PANE_PX / rect.width;
    const next = Math.min(
      Math.max((e.clientX - rect.left) / rect.width, min),
      1 - min
    );
    ratioRef.current = next;
    setRatio(next);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 指针已经丢了，捕获自然也不存在 */
    }
    // 拖拽期间只动 local state（60fps 不掉帧），松手才落盘
    commit(ratioRef.current);
  };

  const resetRatio = () => {
    if (!resizable) return;
    const el = containerRef.current;
    const min = el && el.clientWidth > 0 ? MIN_PANE_PX / el.clientWidth : 0;
    commit(Math.min(Math.max(defaultRatio, min), 1 - min));
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-col ${
        resizable ? "md:flex-row" : ""
      } md:items-stretch ${
        dragging ? "select-none cursor-col-resize" : ""
      } ${className}`}
    >
      <div
        className="min-h-0 min-w-0 flex flex-col overflow-hidden"
        style={resizable ? { flex: `${ratio} 1 0px` } : { flex: "1 1 0px" }}
      >
        {left}
      </div>

      {resizable && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-valuenow={Math.round(ratio * 100)}
          aria-label="拖动调整左右宽度，双击复原"
          title={handleTitle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={resetRatio}
          className="hidden md:flex items-center justify-center w-3.5 shrink-0 relative select-none cursor-col-resize z-10 group touch-none"
        >
          <div
            className={`w-[2px] h-full rounded-full transition-colors ${
              dragging
                ? "bg-[#1C1C1C]/60"
                : "bg-transparent group-hover:bg-[#C1C0BD]"
            }`}
          />
          <div
            className={`absolute top-1/2 -translate-y-1/2 w-[4px] rounded-full transition-all duration-150 shadow-xs ${
              dragging
                ? "h-14 bg-[#1C1C1C] scale-110"
                : "h-8 bg-[#D8D7D3] group-hover:h-12 group-hover:bg-[#1C1C1C] group-hover:scale-105"
            }`}
          />
          {dragging && (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#1C1C1C]/90 text-white text-[10px] font-mono tracking-tight shadow-md pointer-events-none whitespace-nowrap z-20 border border-white/10">
              {paneLabels
                ? `${paneLabels[0]} ${Math.round(ratio * 100)}% · ${
                    paneLabels[1]
                  } ${Math.round((1 - ratio) * 100)}%`
                : `${Math.round(ratio * 100)}% : ${Math.round(
                    (1 - ratio) * 100
                  )}%`}
            </div>
          )}
        </div>
      )}

      <div
        className="min-h-0 min-w-0 flex flex-col overflow-hidden"
        style={resizable ? { flex: `${1 - ratio} 1 0px` } : { flex: "1 1 0px" }}
      >
        {right}
      </div>
    </div>
  );
}
