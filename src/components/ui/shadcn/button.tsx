import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/*
 * 全站唯一 Button 标准（Notion 极简暖灰阶）：
 * - default:     #1C1C1C 炭黑实心主按钮
 * - outline:     #FFFFFF 白底 + #E6E6E3 描边次按钮
 * - secondary:   #F3F3F1 浅暖灰底次级按钮
 * - ghost:       透明底悬浮 #F3F3F1
 * - destructive: 危险操作（白底玫瑰红描边，悬浮浅玫瑰红底）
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
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1C1C1C] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[#1C1C1C] text-white shadow-2xs hover:bg-neutral-800",
        destructive:
          "border border-rose-200 bg-white text-rose-600 hover:bg-rose-50",
        outline:
          "border border-[#E6E6E3] bg-white text-[#191918] hover:bg-[#F3F3F1]",
        secondary:
          "border border-[#E6E6E3] bg-[#F3F3F1] text-[#191918] hover:bg-[#EAEAE7]",
        ghost:
          "text-[#787774] hover:bg-[#F3F3F1] hover:text-[#191918]",
        link: "text-[#191918] underline-offset-4 hover:underline",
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
