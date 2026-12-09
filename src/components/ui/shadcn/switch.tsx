"use client"

import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

/*
 * 全站标准开关（触感弹簧升级版）：
 * 凹陷轨道（shadow-well）+ 按下时旋钮横向拉伸再弹簧落位 + 开启时冰晶蓝外光。
 * 保持 Radix Switch 完整无障碍与 Props 兼容，全站已用 <Switch> 的地方零改动自动获得触感手感。
 */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "group peer inline-flex h-[24px] w-[44px] shrink-0 cursor-pointer items-center rounded-full border border-line p-[3px] shadow-well transition-[background-color,box-shadow,border-color] duration-250 ease-[var(--ease)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/35 disabled:cursor-not-allowed disabled:opacity-45 data-[state=checked]:border-cobalt/75 data-[state=checked]:bg-cobalt data-[state=checked]:shadow-[0_0_0_3px_rgba(59,91,217,0.16),inset_0_1px_2px_rgba(42,68,180,0.3)] data-[state=unchecked]:bg-wash-strong",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none block h-[18px] w-[18px] rounded-full bg-sheet shadow-[0_2px_6px_-1px_rgba(17,21,28,0.28),0_1px_0_rgba(255,255,255,0.98)_inset] ring-0 transition-[transform,width] duration-350 ease-[var(--spring)] group-active:w-[22px] data-[state=checked]:translate-x-[20px] data-[state=checked]:group-active:translate-x-[16px] data-[state=unchecked]:translate-x-0"
      )}
    />
  </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
