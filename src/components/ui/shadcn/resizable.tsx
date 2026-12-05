"use client"

import * as React from "react"
import * as ResizablePrimitive from "react-resizable-panels"

import { cn } from "@/lib/utils"

/*
 * 基于 react-resizable-panels 的统一可拖拽分栏原语。
 *
 * 视觉规范（冷白 · 玻璃 · 靛蓝，颜色全部走 --cf-* 变量）：
 * - line 模式（默认，用于外层侧栏 ↔ 主画布等紧贴分栏）：1px --cf-line 发丝分割线，
 *   hover / 拖拽时提亮为靛蓝并浮现居中胶囊把手；
 * - gutter 模式（用于工具页双卡片间距分栏）：w-3.5 间距槽，hover / 拖拽时显示
 *   中轴细线与胶囊把手，支持顶部拖拽百分比微提示 badge。
 */

const ResizablePanelGroup = ({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.PanelGroup>) => (
  <ResizablePrimitive.PanelGroup
    className={cn(
      "flex h-full w-full data-[panel-group-direction=vertical]:flex-col",
      className
    )}
    {...props}
  />
)

const ResizablePanel = ResizablePrimitive.Panel

export interface ResizableHandleProps
  extends Omit<
    React.ComponentProps<typeof ResizablePrimitive.PanelResizeHandle>,
    "onDoubleClick"
  > {
  withHandle?: boolean
  /**
   * line: 紧贴 1px 暖灰分割线（侧栏 ↔ 主画布）
   * gutter: 14px 卡片间距分栏条（工具页左右双卡片）
   */
  variant?: "line" | "gutter"
  /** 拖拽时显示在顶部的百分比/标签微提示 */
  badge?: React.ReactNode
  onDoubleClick?: React.MouseEventHandler<HTMLDivElement>
  title?: string
}

const ResizableHandle = ({
  withHandle = true,
  variant = "line",
  badge,
  onDoubleClick,
  title,
  className,
  ...props
}: ResizableHandleProps) => {
  if (variant === "gutter") {
    return (
      <ResizablePrimitive.PanelResizeHandle
        className={cn(
          "group relative z-10 flex w-3.5 shrink-0 select-none items-center justify-center cursor-col-resize touch-none focus-visible:outline-none data-[panel-group-direction=vertical]:h-3.5 data-[panel-group-direction=vertical]:w-full data-[panel-group-direction=vertical]:cursor-row-resize",
          className
        )}
        {...props}
      >
        <div
          title={title}
          onDoubleClick={onDoubleClick}
          className="relative flex h-full w-full items-center justify-center"
        >
          {/* 中轴引导线 */}
          <div className="h-full w-[1px] rounded-full bg-transparent transition-colors group-hover:bg-[var(--cf-line)] group-data-[resize-handle-state=drag]:bg-[var(--cf-accent)]/40" />
          {/* 居中胶囊把手：默认 --cf-faint，hover / 拖拽亮成靛蓝，提示“可拖”但不抢视觉 */}
          {withHandle && (
            <div className="
              absolute top-1/2 -translate-y-1/2 w-[4px] rounded-full transition-all duration-150 shadow-2xs
              h-8 bg-[var(--cf-faint)]/35
              group-hover:h-11 group-hover:bg-[var(--cf-faint)]
              group-data-[resize-handle-state=drag]:h-12 group-data-[resize-handle-state=drag]:bg-[var(--cf-accent)] group-data-[resize-handle-state=drag]:scale-105
            " />
          )}
          {/* 拖拽百分比微提示 */}
          {badge && (
            <div className="pointer-events-none absolute top-2 left-1/2 z-20 hidden -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-[var(--cf-ink)]/92 px-2 py-0.5 font-mono text-[10px] tracking-tight text-white shadow-md group-data-[resize-handle-state=drag]:block">
              {badge}
            </div>
          )}
        </div>
      </ResizablePrimitive.PanelResizeHandle>
    )
  }

  return (
    <ResizablePrimitive.PanelResizeHandle
      className={cn(
        "group relative z-20 flex w-px shrink-0 select-none items-center justify-center bg-[var(--cf-line)] transition-colors cursor-col-resize touch-none hover:bg-[var(--cf-accent)]/35 data-[resize-handle-state=drag]:bg-[var(--cf-accent)]/60 focus-visible:outline-none data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full data-[panel-group-direction=vertical]:cursor-row-resize",
        /* 左右各扩 4px 隐形热区，保证 1px 细线好抓不丢手 */
        "after:absolute after:inset-y-0 after:left-1/2 after:w-2.5 after:-translate-x-1/2 data-[panel-group-direction=vertical]:after:left-0 data-[panel-group-direction=vertical]:after:h-2.5 data-[panel-group-direction=vertical]:after:w-full data-[panel-group-direction=vertical]:after:-translate-y-1/2 data-[panel-group-direction=vertical]:after:translate-x-0",
        className
      )}
      {...props}
    >
      <div
        title={title}
        onDoubleClick={onDoubleClick}
        className="relative flex h-full w-full items-center justify-center"
      >
        {withHandle && (
          <div className="
            pointer-events-none z-10 h-7 w-[3px] rounded-full bg-transparent opacity-0 transition-all duration-150
            group-hover:bg-[var(--cf-faint)] group-hover:opacity-100
            group-data-[resize-handle-state=drag]:h-10 group-data-[resize-handle-state=drag]:bg-[var(--cf-accent)] group-data-[resize-handle-state=drag]:opacity-100
          " />
        )}
        {badge && (
          <div className="pointer-events-none absolute top-2 left-1/2 z-30 hidden -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-[var(--cf-ink)]/92 px-2 py-0.5 font-mono text-[10px] tracking-tight text-white shadow-md group-data-[resize-handle-state=drag]:block">
            {badge}
          </div>
        )}
      </div>
    </ResizablePrimitive.PanelResizeHandle>
  )
}

export type {
  ImperativePanelHandle,
  ImperativePanelGroupHandle,
} from "react-resizable-panels"

export { ResizablePanelGroup, ResizablePanel, ResizableHandle }
