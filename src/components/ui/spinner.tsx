import { LoaderCircle } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Loading indicator. Pass `label=""` when the surrounding control already
 * announces its busy state (for example `aria-busy` on a button).
 */
export function Spinner({ className, label = "Loading" }: { className?: string; label?: string }) {
  return (
    <span role={label ? "status" : undefined} className="inline-flex items-center">
      <LoaderCircle aria-hidden="true" className={cn("size-5 animate-spin", className)} />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}
