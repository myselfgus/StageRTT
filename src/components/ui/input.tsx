import * as React from "react"
import { cn } from "@/lib/utils"

/** Input do SettlerUI: fg-input (campo entalhado). */

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "fg-input w-full min-w-0 file:text-foreground",
        "aria-invalid:border-destructive",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
