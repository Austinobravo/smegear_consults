import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

export type Step = { id: string; title: string };

/**
 * Multi-step form progress. Shows the full step list on larger screens and a
 * compact "Step 2 of 5" summary with a progress bar on mobile.
 */
export function Stepper({ steps, current, className }: { steps: readonly Step[]; current: number; className?: string }) {
  const total = steps.length;
  const index = Math.min(Math.max(current, 0), total - 1);
  const percent = total > 1 ? Math.round((index / (total - 1)) * 100) : 100;

  return (
    <nav aria-label="Form progress" className={className}>
      <div className="md:hidden">
        <p className="text-sm font-medium text-slate-900">
          Step {index + 1} of {total}: <span className="text-brand-700">{steps[index]?.title}</span>
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label="Form completion"
        >
          <div className="h-full rounded-full bg-brand-700 transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <ol className="hidden items-center gap-2 md:flex">
        {steps.map((step, i) => {
          const state = i < index ? "complete" : i === index ? "current" : "upcoming";
          return (
            <li key={step.id} className="flex flex-1 items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
              <span
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ring-2",
                  state === "complete" && "bg-brand-700 text-white ring-brand-700",
                  state === "current" && "bg-white text-brand-700 ring-brand-700",
                  state === "upcoming" && "bg-white text-slate-500 ring-slate-300",
                )}
              >
                {state === "complete" ? <Check aria-hidden="true" className="size-4" /> : i + 1}
              </span>
              <span
                className={cn(
                  "text-sm font-medium",
                  state === "upcoming" ? "text-slate-500" : "text-slate-900",
                )}
              >
                {step.title}
                {state === "complete" ? <span className="sr-only"> (completed)</span> : null}
              </span>
              {i < total - 1 ? <span aria-hidden="true" className="mx-1 h-px flex-1 bg-slate-200" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
