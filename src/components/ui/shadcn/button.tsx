import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/*
 * 全站唯一 Button 标准（冷白 · 冰晶蓝 · 触感毛玻璃，遵循 tactile-ui 规范）：
 * - default:     冰晶蓝渐变实心主按钮，带 1px 顶部高光与冰蓝柔和投影，按下微下陷
 * - outline:     纯白触感浮雕 + 发丝线描边 + 顶部内高光
 * - secondary:   冰雾浅蓝底次级按钮（bg-wash）
 * - ghost:       静止透明，悬停冰雾柔和填充
 * - destructive: 白底红描边，悬停浅红底
 *
 * 尺寸标尺（同心圆角对齐：标准档按钮 9px / 紧凑档 7px）：
 * - xs:      h-7 (28px) px-2.5 text-xs rounded-[7px]
 * - sm:      h-8 (32px) px-3.5 text-xs rounded-[9px]
 * - default: h-8 (32px) px-3.5 text-xs rounded-[9px]
 * - lg:      h-9 (36px) px-4 text-[13px] rounded-[10px]
 * - icon:    h-7 w-7 rounded-[8px]
 * - icon-sm: h-7 w-7 rounded-[8px]
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold transition-all duration-150 ease-[var(--ease)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/35 active:translate-y-[0.5px] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 cursor-pointer [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "text-white bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_58%,#2F49C4_100%)] shadow-[0_1px_0_rgba(255,255,255,.32)_inset,0_8px_18px_-10px_rgba(59,91,217,.75),0_1px_2px_rgba(42,68,180,.22)] hover:brightness-[1.06]",
        destructive:
          "border border-danger/25 bg-sheet text-danger shadow-[0_1px_0_rgba(255,255,255,.9)_inset,0_1px_2px_rgba(15,23,34,.04)] hover:bg-danger-wash",
        outline:
          "border border-line bg-sheet text-ink shadow-[0_1px_0_rgba(255,255,255,.95)_inset,0_1px_2px_rgba(15,23,34,.05)] hover:border-line-strong hover:bg-wash/70",
        secondary:
          "bg-wash text-ink shadow-[0_1px_0_rgba(255,255,255,.8)_inset] hover:bg-wash-strong",
        ghost:
          "text-ink-muted hover:bg-wash/80 hover:text-ink",
        link: "text-cobalt underline-offset-4 hover:underline",
      },
      size: {
        default: "h-8 rounded-[9px] px-3.5 text-xs",
        xs: "h-7 rounded-[7px] px-2.5 text-xs gap-1",
        sm: "h-8 rounded-[9px] px-3.5 text-xs",
        lg: "h-9 rounded-[10px] px-4 text-[13px] gap-2",
        icon: "h-7 w-7 rounded-[8px] p-0",
        "icon-sm": "h-7 w-7 rounded-[8px] p-0",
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
