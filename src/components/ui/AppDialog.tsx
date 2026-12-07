/*
 * 应用级弹窗外壳：设置弹窗与日历各弹窗共用一套语法。
 *
 * 为什么抽出来而不是各写一份：设置弹窗最早做出来（左导航 + 固定顶栏 + 统一底栏），
 * 日历那批是后加的，各画各的 —— 圆角 24 vs 22、标题 23px vs 16.5px、遮罩透明度也不一样，
 * 同一个应用里弹窗像是两套设计。现在几何、遮罩、投影、进场动画都只在 AppDialog 里定，
 * 具体内容只负责正文和底栏按钮。
 *
 * 不用 backdrop-blur：面板底下是全屏内容，模糊要每帧重新采样一整屏（高 DPI 下接近
 * 2880×1800），打开动画期间尤其卡。改成接近实色的白玻璃面 + 更实的投影来实现「浮起的瓷片」。
 */
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogClose, DialogTitle } from "./shadcn/dialog";
import { cn } from "../../lib/utils";

/** 关闭按钮提示的悬停延迟（ms），避免打开弹窗或鼠标扫过时闪现 */
const CLOSE_TIP_DELAY_MS = 380;
/** 弹窗刚打开的一小段窗口期（ms），过滤光标原本就停在右上角时浏览器补发的合成 pointerenter */
const OPEN_HOVER_GUARD_MS = 160;

export interface AppDialogProps {
  open: boolean;
  onClose: () => void;
  /** 顶栏主标题（h1 语义） */
  title: ReactNode;
  /** 标题左侧可选图标徽章 */
  titleIcon?: ReactNode;
  /** 标题下方一行说明，没有就只显示标题 */
  subtitle?: ReactNode;
  /** 顶栏左侧的页签 / 分段控件等，渲染在标题右侧、关闭按钮左边 */
  headerExtra?: ReactNode;
  /** 底栏左侧状态文字 */
  footerStatus?: ReactNode;
  /** 底栏右侧操作按钮 */
  footerActions?: ReactNode;
  /** 正文内容 */
  children: ReactNode;
  /** 面板宽度上限（px）。高度统一跟视口走，见 h-[min(648px,calc(100vh-2.5rem))] */
  width?: number;
  /** 宽屏时高度上限（px），默认 648 */
  height?: number;
  /** 叠在正文下方、随面板一起定位的其它层（一般不用） */
  overlay?: ReactNode;
  /** 弹窗标识（挂载为 data-dialog，供按主题做独立皮肤） */
  dialogName?: string;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  footerClassName?: string;
}

export const AppDialog = forwardRef<HTMLDivElement, AppDialogProps>(function AppDialog(
  {
    open,
    onClose,
    title,
    titleIcon,
    subtitle,
    headerExtra,
    footerStatus,
    footerActions,
    children,
    width,
    height = 648,
    overlay,
    dialogName,
    className,
    headerClassName,
    bodyClassName,
    footerClassName,
  },
  ref,
) {
  const hasFooter = footerStatus != null || footerActions != null;
  /*
   * 关闭键提示仅在用户真实悬停并停留片刻后才显示：
   * 1) 弹窗关闭时 Content 会被 Portal 卸载，onPointerLeave/onBlur 不会触发，所以必须在 open 变化时复位；
   * 2) 快捷键（如 ⌘, / ⌘K）打开弹窗时 FocusScope 会把焦点落到第一颗可聚焦元素（即关闭键），
   *    此时 :focus-visible 为 true，若监听 focus 会导致一打开弹窗就自动弹出提示；
   * 3) 打开瞬间若鼠标恰好停在按钮所在坐标，浏览器会补发一次 pointerenter，用时间窗口与 pointermove 兜住。
   */
  const [closeTipOpen, setCloseTipOpen] = useState(false);
  const tipTimerRef = useRef<number | null>(null);
  const openedAtRef = useRef<number>(0);

  const clearTipTimer = useCallback(() => {
    if (tipTimerRef.current !== null) {
      window.clearTimeout(tipTimerRef.current);
      tipTimerRef.current = null;
    }
  }, []);

  const hideCloseTip = useCallback(() => {
    clearTipTimer();
    setCloseTipOpen(false);
  }, [clearTipTimer]);

  const scheduleCloseTip = useCallback(() => {
    if (tipTimerRef.current !== null || closeTipOpen) return;
    tipTimerRef.current = window.setTimeout(() => {
      tipTimerRef.current = null;
      setCloseTipOpen(true);
    }, CLOSE_TIP_DELAY_MS);
  }, [closeTipOpen]);

  useEffect(() => {
    if (open) {
      openedAtRef.current = Date.now();
    } else {
      hideCloseTip();
    }
    return clearTipTimer;
  }, [open, hideCloseTip, clearTipTimer]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        {/* 遮罩：墨色半透明，与设置弹窗同一档；不做模糊（理由见文件头） */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#11151C]/20 data-[state=open]:animate-overlay-show data-[state=closed]:animate-overlay-hide" />
        <DialogPrimitive.Content
          ref={ref}
          data-dialog={dialogName}
          aria-describedby={undefined}
          className={cn(
            /*
             * 用 fixed inset-0 m-auto 居中而非 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2：
             * translate(-50%) 在奇数视口高度下会落到 .5px 半像素坐标上，叠加内部滚动与圆角裁切时
             * 容易让 1px 分隔线与卡片边框在滚动中发生闪动；m-auto 由布局引擎直接对齐整像素。
             */
            "fixed inset-0 m-auto z-50 p-0 gap-0 border border-glass-line bg-[rgba(252,252,251,0.97)] rounded-[22px] overflow-hidden flex flex-col isolate settings-dialog-enter",
            className
          )}
          style={{
            width: width ? `min(${width}px, calc(100vw - 2rem))` : "min(920px, calc(100vw - 2rem))",
            height: `min(${height}px, calc(100vh - 2.5rem))`,
            boxShadow:
              "0 1px 0 rgba(255, 255, 255, 0.9) inset, 0 2px 6px rgba(17, 21, 28, 0.06), 0 26px 60px -22px rgba(23, 31, 53, 0.34)",
          }}
        >
          {/* 固定顶栏：标题 + 说明 +（可选）页签控件 + 关闭 */}
          <header
            className={cn(
              "h-[60px] flex-shrink-0 px-5 md:px-7 border-b border-line-soft bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-4",
              headerClassName
            )}
          >
            <div className="min-w-0 flex-1 flex items-center gap-3">
              {titleIcon}
              <div className="min-w-0 flex-1">
                <DialogTitle asChild>
                  <h1 className="text-[16.5px] font-bold tracking-[-0.015em] text-ink truncate">{title}</h1>
                </DialogTitle>
                {subtitle != null && (
                  <p className="text-xs text-ink-muted truncate mt-0.5">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerExtra}
              <span className="relative inline-flex">
                <DialogClose
                  type="button"
                  aria-label="关闭 (Esc)"
                  onPointerEnter={(e) => {
                    if (e.pointerType === "touch") return;
                    if (Date.now() - openedAtRef.current < OPEN_HOVER_GUARD_MS) return;
                    scheduleCloseTip();
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerType === "touch") return;
                    scheduleCloseTip();
                  }}
                  onPointerLeave={hideCloseTip}
                  onPointerDown={hideCloseTip}
                  onClick={hideCloseTip}
                  className="w-[30px] h-[30px] rounded-full bg-transparent hover:bg-[rgba(17,21,28,0.05)] flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-4 h-4">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </DialogClose>
                {closeTipOpen && (
                  <span
                    role="tooltip"
                    className="pointer-events-none select-none absolute right-0 top-[calc(100%+6px)] z-20 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-sheet px-2 py-1 text-[11px] font-medium text-ink-2 shadow-tile animate-in fade-in-0 zoom-in-95 duration-150"
                  >
                    <span className="leading-none">关闭</span>
                    <kbd className="inline-flex items-center justify-center h-4 px-1 rounded-[4px] border border-line-soft bg-wash font-mono text-[10px] font-medium leading-none text-ink-muted">
                      Esc
                    </kbd>
                  </span>
                )}
              </span>
            </div>
          </header>

          {/*
           * 滚动区。窄窗（<md）去掉左右内边距外的额外压缩，正文自己决定卡片间距；
           * 桌面端统一 20/28px，与设置页一致。
           */}
          <div className={cn("flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain", bodyClassName)}>
            {children}
          </div>

          {/* 统一底栏：只在传了状态或按钮时出现 */}
          {hasFooter && (
            <footer
              className={cn(
                "flex-shrink-0 px-5 md:px-7 py-3 border-t border-line-soft bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-3",
                footerClassName
              )}
            >
              <div className="text-xs text-ink-muted truncate min-w-0">{footerStatus}</div>
              <div className="flex items-center gap-2 shrink-0">{footerActions}</div>
            </footer>
          )}
        </DialogPrimitive.Content>
        {overlay}
      </DialogPrimitive.Portal>
    </Dialog>
  );
});

export default AppDialog;
