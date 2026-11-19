import { cloneElement, type ReactElement, type ReactNode } from 'react'
import { Tooltip as Root, TooltipProvider, TooltipTrigger, TooltipContent } from './shadcn/tooltip'
import type { TooltipPlacement } from './tooltipPosition'

export type TooltipProps = {
  content: ReactNode
  children: ReactElement
  delay?: number
  disabled?: boolean
  placement?: TooltipPlacement
}
export default function Tooltip({ content, children, delay = 400, disabled = false, placement = 'top' }: TooltipProps) {
  if (disabled || !content) return children
  const trigger = cloneElement(children as ReactElement<Record<string, unknown>>, {
    'aria-label':
      (children.props as Record<string, unknown>)['aria-label'] ??
      (typeof content === 'string' ? content : undefined),
  })
  return (
    <TooltipProvider delayDuration={delay}>
      <Root>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side={placement}>{content}</TooltipContent>
      </Root>
    </TooltipProvider>
  )
}
