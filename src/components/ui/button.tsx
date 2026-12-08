import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

/**
 * Button e IconButton do SettlerUI (src/styles/settlerui.css): fg-btn + variante (default, outline, ghost,
 * destructive) + tamanho (sm, lg, icon). secondary vira outline (campo entalhado); link continua link de texto.
 */
const buttonVariants = cva(
  "shrink-0 whitespace-nowrap disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "fg-btn fg-btn--default",
        destructive: "fg-btn fg-btn--destructive",
        outline: "fg-btn fg-btn--outline",
        secondary: "fg-btn fg-btn--outline",
        ghost: "fg-btn fg-btn--ghost",
        link: "inline-flex items-center gap-2 text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "",
        sm: "fg-btn--sm",
        lg: "fg-btn--lg",
        icon: "fg-btn--icon",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : "button"
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
