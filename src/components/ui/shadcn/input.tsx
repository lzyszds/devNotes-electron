import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准单行输入框：
 * h-8 (32px) + rounded-[7px] + --cf-line 发丝边框 + 靛蓝聚焦描边（--cf-accent）。
 * 边框与文字都走 --cf-* 变量而不是写死 hex，换主题时不必再改组件本体。
 */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-8 w-full rounded-[7px] border border-[var(--cf-line)] bg-white px-2.5 py-1 text-[13px] text-[var(--cf-ink)] transition-colors file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-[var(--cf-ink)] placeholder:text-[var(--cf-faint)] focus-visible:outline-none focus-visible:border-[var(--cf-accent)] focus-visible:ring-2 focus-visible:ring-[var(--cf-accent)]/20 disabled:cursor-not-allowed disabled:opacity-50",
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
