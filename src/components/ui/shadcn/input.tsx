import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准单行输入框（冷白 · 冰晶蓝触感风格）：
 * h-8 (32px) + rounded-[9px]（与标准按钮同心圆角）+ 微内陷底影 + 冰晶蓝聚焦光环。
 */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-8 w-full rounded-[9px] border border-line bg-sheet/95 px-2.5 py-1 text-[13px] text-ink shadow-[inset_0_1px_2px_rgba(15,23,34,.04),0_1px_0_rgba(255,255,255,.9)] transition-all duration-150 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-ink placeholder:text-faint hover:border-line-strong focus-visible:outline-none focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20 disabled:cursor-not-allowed disabled:opacity-50",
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
