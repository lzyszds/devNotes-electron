import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * 全站标准多行文本框（冷白 · 冰晶蓝触感风格）：
 * rounded-[11px]（同心内层块圆角）+ 微内陷底影 + 冰晶蓝聚焦光环，与 Input 保持同一套变量。
 */
const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-[60px] w-full rounded-[11px] border border-line bg-sheet/95 px-3 py-2 text-[13px] text-ink shadow-[inset_0_1px_2px_rgba(15,23,34,.04),0_1px_0_rgba(255,255,255,.9)] transition-all duration-150 placeholder:text-faint hover:border-line-strong focus-visible:outline-none focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
