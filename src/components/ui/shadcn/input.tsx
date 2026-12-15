import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准单行输入框（冷白 · 冰晶蓝触感风格）：
 * 对齐全站高度标尺：xs (24px) / sm (28px) / md (32px 默认)，同心圆角 6/7/9px。
 */
const INPUT_SIZES = {
  xs: "h-6 rounded-[6px] px-2 text-[11px]",
  sm: "h-7 rounded-[7px] px-2.5 text-xs",
  md: "h-8 rounded-[9px] px-2.5 text-[13px]",
} as const

export interface InputProps extends React.ComponentProps<"input"> {
  /** 尺寸档位（避免与原生 HTML size 属性冲突） */
  inputSize?: "xs" | "sm" | "md"
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, inputSize = "md", ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex w-full border border-line bg-sheet/95 py-1 text-ink shadow-[inset_0_1px_2px_rgba(15,23,34,.04),0_1px_0_rgba(255,255,255,.9)] transition-all duration-150 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-ink placeholder:text-faint hover:border-line-strong focus-visible:outline-none focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20 disabled:cursor-not-allowed disabled:opacity-50",
          INPUT_SIZES[inputSize],
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
