"use client";

import { Check, Copy, Eye, EyeOff, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { send } from "@/components/registration/api";
import type { FileInfo } from "@/components/registration/field-view";
import { ReviewSummary } from "@/components/registration/registration-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { FormValues, ServiceDefinition } from "@/registration-engine/types";

type Sensitive = { path: string; label: string; value: string };
type Revealed = { values: FormValues; sensitive: Sensitive[] };

/** Revealed values hide themselves after this long, in case the screen is left open. */
const AUTO_HIDE_MS = 10 * 60 * 1000;

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Button type="button" size="sm" variant="outline" onClick={copy} aria-label={`Copy ${label}`}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/**
 * The application's answers for staff. Identity and bank numbers arrive masked; staff allowed to see
 * them can reveal the full values (audited on the server) and copy each one into an agency's portal.
 */
export function RevealableAnswers({
  applicationId,
  definition,
  values,
  files,
  canReveal,
}: {
  applicationId: string;
  definition: ServiceDefinition;
  values: FormValues;
  files: Record<string, FileInfo>;
  canReveal: boolean;
}) {
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setRevealed(null);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function reveal() {
    setBusy(true);
    setError(null);
    const result = await send<Revealed>("POST", `/api/v1/admin/registrations/${applicationId}/reveal`);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setRevealed(result.data);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(hide, AUTO_HIDE_MS);
  }

  return (
    <div className="flex flex-col gap-4">
      {canReveal ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="flex items-center gap-2 text-sm text-slate-700">
            <ShieldAlert aria-hidden="true" className="size-4 shrink-0 text-accent-700" />
            {revealed ? "Full details are showing. They hide again after 10 minutes." : "Identity and bank numbers are hidden. Showing them is recorded in the audit log."}
          </p>
          {revealed ? (
            <Button type="button" size="sm" variant="outline" onClick={hide}>
              <EyeOff aria-hidden="true" />
              Hide full details
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={reveal} disabled={busy}>
              <Eye aria-hidden="true" />
              {busy ? "Loading…" : "Show full details"}
            </Button>
          )}
        </div>
      ) : null}
      {error ? <Alert variant="error" title="Could not show the full details">{error}</Alert> : null}

      {revealed && revealed.sensitive.length > 0 ? (
        <section aria-labelledby="filing-details" className="rounded-xl border border-accent-200 bg-accent-50/50 p-4">
          <h3 id="filing-details" className="font-semibold text-slate-900">
            Filing details
          </h3>
          <p className="mb-3 text-sm text-slate-600">For copying into the agency&apos;s portal. Don&apos;t paste these anywhere else.</p>
          <ul className="flex flex-col divide-y divide-accent-100">
            {revealed.sensitive.map((item) => (
              <li key={item.path} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-slate-600">{item.label}</p>
                  <p className="font-mono text-base font-semibold tracking-wide break-all text-slate-900">{item.value}</p>
                </div>
                <CopyButton value={item.value} label={item.label} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ReviewSummary definition={definition} values={revealed?.values ?? values} files={files} />
    </div>
  );
}
