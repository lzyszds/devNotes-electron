"use client"

import * as React from "react"
import * as CheckboxPrimitive from "@radix-ui/react-checkbox"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "grid place-content-center peer h-4 w-4 shrink-0 rounded-[5px] border border-line-strong bg-sheet shadow-[inset_0_1px_2px_rgba(17,21,28,0.06)] transition-all duration-150 ease-[var(--spring)] hover:border-cobalt/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-cobalt data-[state=checked]:bg-[linear-gradient(150deg,#5B7BF0_0%,#3B5BD9_100%)] data-[state=checked]:text-white data-[state=checked]:shadow-[0_1px_0_rgba(255,255,255,0.32)_inset,0_2px_6px_-2px_rgba(59,91,217,0.55)]",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator
      className={cn("grid place-content-center text-current")}
    >
      <Check className="h-3 w-3 stroke-[2.5]" />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = CheckboxPrimitive.Root.displayName

export { Checkbox }
