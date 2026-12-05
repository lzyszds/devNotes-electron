import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/*
 * 全站唯一 Button 标准（冷白 · 玻璃 · 靛蓝，设计稿见 .oil-ui/cold-glass）：
 * - default:     靛蓝渐变实心主按钮（背后光斑透出，是页面上唯一的高饱和色）
 * - outline:     白底 + 发丝线描边次按钮
 * - secondary:   #F1F3F8 冷灰底次级按钮
 * - ghost:       透明底悬浮冷灰
 * - destructive: 白底红描边，悬浮浅红底
 *
 * 色彩只取 --cf-* 令牌（src/glass.css），不在组件里另写色值。
 *
 * 尺寸标尺：
 * - xs:      h-7 (28px) px-2.5 text-xs rounded-md (6px)
 * - sm:      h-8 (32px) px-3.5 text-xs rounded-[7px] (默认标准)
 * - default: h-8 (32px) px-3.5 text-xs rounded-[7px]
 * - lg:      h-9 (36px) px-4 text-[13px] rounded-lg (8px)
 * - icon:    h-7 w-7 rounded-lg
 * - icon-sm: h-7 w-7 rounded-lg
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cf-accent)]/45 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "text-white bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_58%,#2F49C4_100%)] shadow-[0_1px_0_rgba(255,255,255,.28)_inset,0_8px_18px_-10px_rgba(59,91,217,.75)] hover:brightness-[1.06]",
        destructive:
          "border border-[var(--cf-danger)]/25 bg-white text-[var(--cf-danger)] hover:bg-[var(--cf-danger-wash)]",
        outline:
          "border border-[var(--cf-line)] bg-white text-[var(--cf-ink)] shadow-[0_1px_2px_rgba(17,21,28,.04)] hover:bg-[var(--cf-wash)]",
        secondary:
          "bg-[var(--cf-wash)] text-[var(--cf-ink)] hover:bg-[var(--cf-wash-strong)]",
        ghost:
          "text-[var(--cf-muted)] hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)]",
        link: "text-[var(--cf-accent)] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-8 rounded-[7px] px-3.5 text-xs",
        xs: "h-7 rounded-md px-2.5 text-xs gap-1",
        sm: "h-8 rounded-[7px] px-3.5 text-xs",
        lg: "h-9 rounded-lg px-4 text-[13px] gap-2",
        icon: "h-7 w-7 rounded-lg p-0",
        "icon-sm": "h-7 w-7 rounded-lg p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
