import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-cobalt/35",
  {
    variants: {
      variant: {
        default:
          "border-cobalt-line bg-cobalt-wash text-cobalt-deep",
        secondary:
          "border-line-soft bg-wash text-ink-2",
        destructive:
          "border-danger/25 bg-danger-wash text-danger",
        outline: "border-line bg-sheet/80 text-ink",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
