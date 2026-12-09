"use client"

import * as React from "react"
import * as TogglePrimitive from "@radix-ui/react-toggle"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const toggleVariants = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-[8px] text-xs font-medium text-ink-muted transition-all duration-180 ease-[var(--spring)] hover:bg-wash hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30 active:scale-95 disabled:pointer-events-none disabled:opacity-45 data-[state=on]:bg-sheet data-[state=on]:text-cobalt data-[state=on]:font-semibold data-[state=on]:shadow-[0_2px_8px_-2px_rgba(23,31,53,0.16),0_1px_2px_rgba(17,21,28,0.06),inset_0_1px_0_rgba(255,255,255,0.95)] [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline:
          "border border-line bg-sheet/80 shadow-[0_1px_2px_rgba(17,21,28,0.04)] hover:border-line-strong hover:bg-sheet data-[state=on]:border-cobalt-line data-[state=on]:bg-cobalt-wash data-[state=on]:text-cobalt-deep",
      },
      size: {
        default: "h-8 px-2.5 min-w-8",
        sm: "h-7 px-2 min-w-7",
        lg: "h-9 px-3 min-w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const Toggle = React.forwardRef<
  React.ElementRef<typeof TogglePrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root> &
    VariantProps<typeof toggleVariants>
>(({ className, variant, size, ...props }, ref) => (
  <TogglePrimitive.Root
    ref={ref}
    className={cn(toggleVariants({ variant, size, className }))}
    {...props}
  />
))

Toggle.displayName = TogglePrimitive.Root.displayName

export { Toggle, toggleVariants }
