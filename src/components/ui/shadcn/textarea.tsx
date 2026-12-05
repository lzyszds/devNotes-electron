import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准多行文本框：
 * rounded-[7px] + --cf-line 发丝边框 + 靛蓝聚焦描边（--cf-accent），与 Input 保持同一套变量。
 */
const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[60px] w-full rounded-[7px] border border-line bg-white px-3 py-2 text-[13px] text-ink transition-colors placeholder:text-faint focus-visible:outline-none focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
