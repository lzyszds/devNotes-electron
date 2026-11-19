import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准单行输入框：
 * h-8 (32px) + rounded-[7px] + #E6E6E3 暖灰边框 + #1C1C1C 聚焦描边。
 */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-8 w-full rounded-[7px] border border-[#E6E6E3] bg-white px-2.5 py-1 text-[13px] text-[#191918] transition-colors file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-[#191918] placeholder:text-[#9A9996] focus-visible:outline-none focus-visible:border-[#1C1C1C] focus-visible:ring-1 focus-visible:ring-[#1C1C1C]/15 disabled:cursor-not-allowed disabled:opacity-50",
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
