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
import { forwardRef, useState } from "react";
import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogClose, DialogTitle } from "./shadcn/dialog";

export interface AppDialogProps {
  open: boolean;
  onClose: () => void;
  /** 顶栏主标题（h1 语义） */
  title: ReactNode;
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
}

export const AppDialog = forwardRef<HTMLDivElement, AppDialogProps>(function AppDialog(
  { open, onClose, title, subtitle, headerExtra, footerStatus, footerActions, children, width, height = 648, overlay },
  ref,
) {
  const hasFooter = footerStatus != null || footerActions != null;
  /* 关闭键提示的两种触发：真实鼠标悬停、键盘聚焦（:focus-visible） */
  const [closeHovered, setCloseHovered] = useState(false);
  const [closeFocusVisible, setCloseFocusVisible] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        {/* 遮罩：墨色半透明，与设置弹窗同一档；不做模糊（理由见文件头） */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#11151C]/20 data-[state=open]:animate-overlay-show data-[state=closed]:animate-overlay-hide" />
        <DialogPrimitive.Content
          ref={ref}
          aria-describedby={undefined}
          className="fixed left-[50%] top-[50%] z-50 translate-x-[-50%] translate-y-[-50%] p-0 gap-0 border border-glass-line bg-[rgba(252,252,251,0.97)] rounded-[22px] overflow-hidden flex flex-col settings-dialog-enter"
          style={{
            width: width ? `min(${width}px, calc(100vw - 2rem))` : "min(920px, calc(100vw - 2rem))",
            height: `min(${height}px, calc(100vh - 2.5rem))`,
            boxShadow:
              "0 1px 0 rgba(255, 255, 255, 0.9) inset, 0 2px 6px rgba(17, 21, 28, 0.06), 0 26px 60px -22px rgba(23, 31, 53, 0.34)",
          }}
        >
          {/* 固定顶栏：标题 + 说明 +（可选）页签控件 + 关闭 */}
          <header className="h-[60px] flex-shrink-0 px-5 md:px-7 border-b border-line-soft bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <DialogTitle asChild>
                <h1 className="text-[16.5px] font-bold tracking-[-0.015em] text-ink truncate">{title}</h1>
              </DialogTitle>
              {subtitle != null && (
                <p className="text-xs text-ink-muted truncate mt-0.5">{subtitle}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerExtra}
              {/*
               * 关闭键的「Esc」提示由自己画，不走 Radix Tooltip。
               *
               * 两件事叠在一起：弹窗打开时 FocusScope 把焦点落到第一颗可聚焦元素（就是它），
               * Radix Tooltip 的 trigger 收到 focus 立即打开；而受控 open 又会连带让
               * TooltipProvider 重挂、指针进入标记被重置，hover 路径同样不可靠。
               * 这里用最简单的办法：只在真实鼠标悬停时显示，键盘聚焦不触发，位置按按钮算。
               */}
              <span className="relative inline-flex">
                <DialogClose
                  type="button"
                  aria-label="关闭（Esc）"
                  onPointerEnter={(e) => {
                    if (e.pointerType === "touch") return;
                    setCloseHovered(true);
                  }}
                  onPointerLeave={() => setCloseHovered(false)}
                  onFocus={(e) => {
                    // 弹窗刚打开时浏览器（FocusScope）给的焦点不算：只有用户按过键才显示
                    setCloseFocusVisible(e.currentTarget.matches(":focus-visible"));
                  }}
                  onBlur={() => setCloseFocusVisible(false)}
                  className="w-[30px] h-[30px] rounded-full bg-transparent hover:bg-[rgba(17,21,28,0.05)] flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-4 h-4">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </DialogClose>
                {(closeHovered || closeFocusVisible) && (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute right-0 top-[calc(100%+8px)] z-10 whitespace-nowrap rounded-md bg-ink px-3 py-1.5 text-xs text-white animate-in fade-in-0 zoom-in-95"
                  >
                    关闭（Esc）
                  </span>
                )}
              </span>
            </div>
          </header>

          {/*
           * 滚动区。窄窗（<md）去掉左右内边距外的额外压缩，正文自己决定卡片间距；
           * 桌面端统一 20/28px，与设置页一致。
           */}
          <div className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain">{children}</div>

          {/* 统一底栏：只在传了状态或按钮时出现 */}
          {hasFooter && (
            <footer className="flex-shrink-0 px-5 md:px-7 py-3 border-t border-line-soft bg-[rgba(250,250,249,0.96)] flex items-center justify-between gap-3">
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
