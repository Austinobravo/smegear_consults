"use client";

import { Lock, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export type SettingItem = {
  /** Unique within the form. */
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  locked?: boolean;
  /** Shown under the description, e.g. who changed it. */
  note?: string | null;
  /** What is sent to the API for this item when it changes. */
  change: Record<string, unknown>;
};

/** A list of switches saved together with one button; essential items show as always on. */
export function SettingsForm({ items, endpoint, legend, saveLabel = "Save" }: { items: readonly SettingItem[]; endpoint: string; legend: string; saveLabel?: string }) {
  const router = useRouter();
  const id = useId();
  const [values, setValues] = useState(() => Object.fromEntries(items.map((i) => [i.key, i.enabled])));
  const [busy, setBusy] = useState(false);
  const changed = items.filter((i) => !i.locked && values[i.key] !== i.enabled);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (changed.length === 0) return;
    setBusy(true);
    const result = await send("PUT", endpoint, { changes: changed.map((i) => ({ ...i.change, enabled: values[i.key] })) });
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Not saved", description: result.errors[0]?.message ?? result.message, variant: "error" });
      return;
    }
    toast({ title: "Saved", variant: "success" });
    router.refresh();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <fieldset className="flex flex-col divide-y divide-slate-100 rounded-2xl bg-white ring-1 ring-slate-200">
        <legend className="sr-only">{legend}</legend>
        {items.map((item) => {
          const inputId = `${id}-${item.key}`;
          return (
            <div key={item.key} className="flex items-start gap-3 p-4">
              <input
                id={inputId}
                type="checkbox"
                className="mt-1 size-5 shrink-0 accent-brand-700 disabled:opacity-60"
                checked={item.locked ? true : values[item.key]}
                disabled={item.locked || busy}
                aria-describedby={`${inputId}-description`}
                onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.checked }))}
              />
              <div className="min-w-0">
                <label htmlFor={inputId} className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                  {item.label}
                  {item.locked ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                      <Lock aria-hidden="true" className="size-3" />
                      Always sent
                    </span>
                  ) : null}
                </label>
                <p id={`${inputId}-description`} className="text-sm text-slate-600">
                  {item.description}
                </p>
                {item.note ? <p className="mt-0.5 text-xs text-slate-500">{item.note}</p> : null}
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className="flex items-center gap-3">
        <Button type="submit" loading={busy} disabled={changed.length === 0}>
          <Save aria-hidden="true" />
          {saveLabel}
        </Button>
        <p className="text-sm text-slate-600" role="status">
          {changed.length > 0 ? `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}` : null}
        </p>
      </div>
    </form>
  );
}
