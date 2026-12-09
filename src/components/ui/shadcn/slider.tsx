"use client"

import * as React from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"

import { cn } from "@/lib/utils"

const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn(
      "relative flex w-full touch-none select-none items-center",
      className
    )}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-2 w-full grow overflow-hidden rounded-full bg-wash-strong shadow-well">
      <SliderPrimitive.Range className="absolute h-full rounded-full bg-[linear-gradient(90deg,#5B7BF0_0%,#3B5BD9_100%)]" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb className="block h-[18px] w-[18px] cursor-grab rounded-full border-2 border-cobalt bg-sheet shadow-[0_3px_10px_-2px_rgba(23,31,53,0.28),0_1px_0_rgba(255,255,255,0.98)_inset] transition-transform duration-200 ease-[var(--spring)] hover:scale-110 active:scale-115 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/35 disabled:pointer-events-none disabled:opacity-50" />
  </SliderPrimitive.Root>
))
Slider.displayName = SliderPrimitive.Root.displayName

export { Slider }
