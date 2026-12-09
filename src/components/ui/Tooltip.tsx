import { cloneElement, type ReactElement, type ReactNode } from 'react'
import { Tooltip as Root, TooltipProvider, TooltipTrigger, TooltipContent } from './shadcn/tooltip'
import type { TooltipPlacement } from './tooltipPosition'

export type TooltipProps = {
  content: ReactNode
  children: ReactElement
  delay?: number
  disabled?: boolean
  placement?: TooltipPlacement
  /** 受控展开。传了就完全由外部决定，内部不在悬停时自动打开 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}
export default function Tooltip({
  content,
  children,
  delay = 120,
  disabled = false,
  placement = 'top',
  open,
  onOpenChange,
}: TooltipProps) {
  if (disabled || !content) return children
  const trigger = cloneElement(children as ReactElement<Record<string, unknown>>, {
    'aria-label':
      (children.props as Record<string, unknown>)['aria-label'] ??
      (typeof content === 'string' ? content : undefined),
  })
  return (
    <TooltipProvider delayDuration={delay} skipDelayDuration={0}>
      <Root open={open} onOpenChange={onOpenChange}>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side={placement}>{content}</TooltipContent>
      </Root>
    </TooltipProvider>
  )
}
