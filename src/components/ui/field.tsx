import { CircleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-sm font-medium text-slate-900", className)} {...props} />;
}

/** Accessibility attributes a field passes to its control. */
export type FieldControlProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
};

type FieldProps = {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  example?: string;
  error?: string;
  required?: boolean;
  className?: string;
  /** Render prop receives the ids and ARIA wiring for the control. */
  children: (control: FieldControlProps) => ReactNode;
};

/**
 * Label + control + help text + error, with ids wired for screen readers.
 * Required fields are marked visually and with `aria-required`.
 */
export function Field({ id, label, description, example, error, required, className, children }: FieldProps) {
  const descriptionId = description || example ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="ml-0.5 text-red-600" aria-hidden="true">
            *
          </span>
        ) : (
          <span className="ml-1.5 text-xs font-normal text-slate-500">(optional)</span>
        )}
      </Label>
      {children({
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
        "aria-required": required ? true : undefined,
      })}
      {descriptionId ? (
        <p id={descriptionId} className="text-sm text-slate-600">
          {description}
          {example ? (
            <span className="block text-slate-500">
              Example: <span className="font-medium text-slate-700">{example}</span>
            </span>
          ) : null}
        </p>
      ) : null}
      {errorId ? (
        <p id={errorId} className="flex items-start gap-1.5 text-sm font-medium text-red-700">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Groups radios or checkboxes under one accessible legend. */
export function FieldSet({
  legend,
  description,
  error,
  required,
  className,
  children,
}: {
  legend: ReactNode;
  description?: ReactNode;
  error?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className={cn("flex flex-col gap-2", className)} aria-invalid={error ? true : undefined}>
      <legend className="text-sm font-medium text-slate-900">
        {legend}
        {required ? (
          <span className="ml-0.5 text-red-600" aria-hidden="true">
            *
          </span>
        ) : null}
      </legend>
      {description ? <p className="text-sm text-slate-600">{description}</p> : null}
      {children}
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-red-700">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
