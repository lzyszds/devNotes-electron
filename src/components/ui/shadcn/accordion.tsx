"use client"

import * as React from "react"
import * as AccordionPrimitive from "@radix-ui/react-accordion"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

const Accordion = AccordionPrimitive.Root

const AccordionItem = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>
>(({ className, ...props }, ref) => (
  <AccordionPrimitive.Item
    ref={ref}
    className={cn(
      "mb-2 overflow-hidden rounded-[14px] border border-line bg-sheet/95 shadow-[0_1px_2px_rgba(17,21,28,0.03)] transition-colors last:mb-0 hover:border-line-strong",
      className
    )}
    {...props}
  />
))
AccordionItem.displayName = "AccordionItem"

const AccordionTrigger = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <AccordionPrimitive.Header className="flex">
    <AccordionPrimitive.Trigger
      ref={ref}
      data-no-ripple
      className={cn(
        "group flex flex-1 items-center justify-between px-3.5 py-3 text-left text-[13px] font-semibold text-ink transition-colors hover:bg-wash/55 [&[data-state=open]_.acc-chev]:rotate-180 [&[data-state=open]_.acc-chev]:bg-cobalt-wash [&[data-state=open]_.acc-chev]:text-cobalt",
        className
      )}
      {...props}
    >
      {children}
      <span className="acc-chev flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-wash text-ink-muted transition-all duration-300 ease-[var(--spring)]">
        <ChevronDown className="h-3.5 w-3.5" />
      </span>
    </AccordionPrimitive.Trigger>
  </AccordionPrimitive.Header>
))
AccordionTrigger.displayName = AccordionPrimitive.Trigger.displayName

const AccordionContent = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <AccordionPrimitive.Content
    ref={ref}
    className="overflow-hidden text-sm data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down"
    {...props}
  >
    <div className={cn("border-t border-line-soft px-3.5 pb-3.5 pt-2.5 text-xs leading-relaxed text-ink-muted", className)}>{children}</div>
  </AccordionPrimitive.Content>
))
AccordionContent.displayName = AccordionPrimitive.Content.displayName

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent }
