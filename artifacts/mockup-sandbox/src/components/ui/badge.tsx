import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "whitespace-nowrap inline-flex items-center gap-1.5 rounded-full border-[0.5px] px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2" +
  " hover-elevate ",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground shadow-[0_8px_18px_color-mix(in_srgb,var(--gothos-forest)_18%,transparent)]",
        secondary:
          "border-transparent bg-mist text-forest",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow-[0_8px_18px_color-mix(in_srgb,var(--tone-terracotta)_20%,transparent)]",
        outline: "text-foreground border-[0.5px] bg-card border-line",
        verified:
          "border-emerald-300 bg-emerald-100 text-emerald-900",
        pending:
          "border-amber-300 bg-amber-100 text-amber-900",
        rejected:
          "border-rose-300 bg-rose-100 text-rose-900",
        info:
          "border-blue-300 bg-blue-100 text-blue-900",
        teal:
          "border-cyan-300 bg-cyan-100 text-cyan-900",
        plum:
          "border-violet-300 bg-violet-100 text-violet-900",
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
