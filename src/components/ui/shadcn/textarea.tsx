import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准多行文本框：
 * rounded-[7px] + #E6E6E3 暖灰边框 + #1C1C1C 聚焦描边。
 */
const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[60px] w-full rounded-[7px] border border-[#E6E6E3] bg-white px-3 py-2 text-[13px] text-[#191918] transition-colors placeholder:text-[#9A9996] focus-visible:outline-none focus-visible:border-[#1C1C1C] focus-visible:ring-1 focus-visible:ring-[#1C1C1C]/15 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
