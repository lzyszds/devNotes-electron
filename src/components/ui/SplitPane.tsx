import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useUiPrefsStore } from "../../store/uiPrefsStore";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  type ImperativePanelGroupHandle,
} from "./shadcn/resizable";

/*
 * 可拖拽的左右分栏（底层基于 shadcn Resizable 原语）。
 *
 * 保持原有 SplitPaneProps 接口与 uiPrefsStore.splitRatios (0~1) 完全兼容：
 * - 桌面端（容器宽度足够容纳左右两栏）渲染 ResizablePanelGroup + gutter 把手；
 * - 窄屏 / 移动端（< 544px）自动退化为上下堆叠单列，避免左右各被挤成细条。
 */

/** 每一侧的最小宽度，低于这个值卡片标题栏的操作区就挤没了 */
const MIN_PANE_PX = 260;

export interface SplitPaneProps {
  /** 持久化键：同一工具内多处分栏要给不同的 key，否则会互相覆盖 */
  storageKey: string;
  left: ReactNode;
  right: ReactNode;
  /** 初始比例（左栏占比 0~1），默认 0.5 */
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
  const groupRef = useRef<ImperativePanelGroupHandle>(null);

  const initialRatio = Math.min(Math.max(stored ?? defaultRatio, 0.15), 0.85);
  const [ratio, setRatio] = useState(initialRatio);
  const [resizable, setResizable] = useState(true);
  const [minPct, setMinPct] = useState(20);

  // 外部同步（云端恢复 / 重置）时同步布局
  useLayoutEffect(() => {
    if (typeof stored !== "number") return;
    const clamped = Math.min(Math.max(stored, minPct / 100), 1 - minPct / 100);
    setRatio(clamped);
    const leftPct = Math.round(clamped * 1000) / 10;
    groupRef.current?.setLayout([leftPct, 100 - leftPct]);
  }, [stored, minPct]);

  // 监测容器宽度，窄于两栏最小宽度之和时退化为上下堆叠
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const canResize = width >= MIN_PANE_PX * 2 + 24;
      setResizable(canResize);
      if (!canResize || width <= 0) return;
      const nextMinPct = Math.min(
        45,
        Math.max(15, Math.round((MIN_PANE_PX / width) * 100))
      );
      setMinPct(nextMinPct);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleLayout = useCallback(
    (sizes: number[]) => {
      if (sizes.length < 2) return;
      const nextRatio = Math.min(Math.max(sizes[0] / 100, 0.15), 0.85);
      setRatio(nextRatio);
      setSplitRatio(storageKey, Number(nextRatio.toFixed(4)));
    },
    [setSplitRatio, storageKey]
  );

  const resetRatio = useCallback(() => {
    const clamped = Math.min(
      Math.max(defaultRatio, minPct / 100),
      1 - minPct / 100
    );
    const leftPct = Math.round(clamped * 1000) / 10;
    groupRef.current?.setLayout([leftPct, 100 - leftPct]);
    setRatio(clamped);
    setSplitRatio(storageKey, clamped);
  }, [defaultRatio, minPct, setSplitRatio, storageKey]);

  const leftPctDisplay = Math.round(ratio * 100);
  const rightPctDisplay = 100 - leftPctDisplay;
  const badgeText = paneLabels
    ? `${paneLabels[0]} ${leftPctDisplay}% · ${paneLabels[1]} ${rightPctDisplay}%`
    : `${leftPctDisplay}% : ${rightPctDisplay}%`;

  const defaultLeftPct = Math.round(initialRatio * 1000) / 10;
  // 满高分栏（调用方传了 flex-1）由内部面板自管滚动；自然流分栏（放在 ToolShell scroll=true 里）
  // 必须按内容自然撑高且禁止 Panel 的 inline overflow:hidden 裁切底部内容，否则整页无法滚动。
  const isFillHeight = /\bflex-1\b/.test(className);

  return (
    <div
      ref={containerRef}
      className={`flex flex-col ${
        resizable ? "md:flex-row" : "gap-3"
      } ${isFillHeight ? "min-h-0" : "shrink-0"} min-w-0 ${className}`}
    >
      {resizable ? (
        <ResizablePanelGroup
          ref={groupRef}
          direction="horizontal"
          onLayout={handleLayout}
          className={`${isFillHeight ? "h-full" : "!h-auto"} w-full items-stretch`}
          style={isFillHeight ? undefined : { overflow: "visible" }}
        >
          <ResizablePanel
            defaultSize={defaultLeftPct}
            minSize={minPct}
            maxSize={100 - minPct}
            className={`min-w-0 flex flex-col ${isFillHeight ? "min-h-0 overflow-hidden" : "!overflow-visible"}`}
            style={isFillHeight ? undefined : { overflow: "visible" }}
          >
            {left}
          </ResizablePanel>

          <ResizableHandle
            variant="gutter"
            withHandle
            title={handleTitle}
            onDoubleClick={resetRatio}
            badge={badgeText}
          />

          <ResizablePanel
            defaultSize={100 - defaultLeftPct}
            minSize={minPct}
            maxSize={100 - minPct}
            className={`min-w-0 flex flex-col ${isFillHeight ? "min-h-0 overflow-hidden" : "!overflow-visible"}`}
            style={isFillHeight ? undefined : { overflow: "visible" }}
          >
            {right}
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <>
          <div className={`min-w-0 flex-1 flex flex-col ${isFillHeight ? "min-h-0 overflow-hidden" : ""}`}>
            {left}
          </div>
          <div className={`min-w-0 flex-1 flex flex-col ${isFillHeight ? "min-h-0 overflow-hidden" : ""}`}>
            {right}
          </div>
        </>
      )}
    </div>
  );
}
