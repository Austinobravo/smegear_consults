"use client";

import { ArrowRightLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Radio, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { type ApplicationStatus, STATUS_META } from "@/registration-engine/status";

export type CorrectionTargets = {
  fields: { path: string; label: string; step: string }[];
  documents: { type: string; label: string }[];
};

/** What completing needs: the agency's number, and whether anything was attached for the applicant yet. */
export type CompletionInfo = { numberLabel: string; numberExample: string; issuedCount: number };

type Picked = Record<string, { kind: "FIELD" | "DOCUMENT"; target: string; note: string }>;

const NEEDS_REASON: readonly ApplicationStatus[] = ["ACTION_REQUIRED", "REJECTED"];

/** Moves the application on: the next statuses the workflow allows, a message for the applicant, and an internal note. */
export function StatusPanel({
  applicationId,
  version,
  status,
  next,
  targets,
  completion,
}: {
  applicationId: string;
  version: number;
  status: ApplicationStatus;
  next: readonly ApplicationStatus[];
  targets: CorrectionTargets;
  completion: CompletionInfo;
}) {
  const router = useRouter();
  const [to, setTo] = useState<ApplicationStatus | "">("");
  const [reason, setReason] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [picked, setPicked] = useState<Picked>({});
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const visibleFields = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? targets.fields.filter((f) => `${f.step} ${f.label}`.toLowerCase().includes(q)) : targets.fields;
  }, [filter, targets.fields]);

  if (next.length === 0) {
    return <p className="text-sm text-slate-600">{STATUS_META[status].label} is final: no further status changes are possible.</p>;
  }

  const toggle = (key: string, item: { kind: "FIELD" | "DOCUMENT"; target: string }) =>
    setPicked((current) => {
      const copy = { ...current };
      if (copy[key]) delete copy[key];
      else copy[key] = { ...item, note: "" };
      return copy;
    });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!to) return;
    setError(null);
    setFieldErrors({});
    if (NEEDS_REASON.includes(to) && !reason.trim()) {
      setFieldErrors({ reason: to === "ACTION_REQUIRED" ? "Tell the applicant what to correct." : "Tell the applicant why." });
      return;
    }
    if (to === "COMPLETED" && !registrationNumber.trim()) {
      setFieldErrors({ registrationNumber: `Enter the ${completion.numberLabel}, for example ${completion.numberExample}.` });
      return;
    }
    setBusy(true);
    const corrections = to === "ACTION_REQUIRED" ? Object.values(picked).map((p) => ({ kind: p.kind, target: p.target, ...(p.note.trim() ? { note: p.note.trim() } : {}) })) : undefined;
    const result = await send<{ version: number; status: ApplicationStatus }>("PATCH", `/api/v1/registrations/${applicationId}`, {
      version,
      status: to,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(internalNote.trim() ? { internalNote: internalNote.trim() } : {}),
      ...(corrections?.length ? { corrections } : {}),
      ...(to === "COMPLETED" ? { registrationNumber: registrationNumber.trim() } : {}),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.code === "VERSION_CONFLICT" ? "Someone else changed this application. Reload the page to see the latest version." : result.message);
      setFieldErrors(Object.fromEntries(result.errors.map((e) => [e.path, e.message])));
      return;
    }
    toast({ title: `Status changed to ${STATUS_META[result.data.status].label}`, variant: "success" });
    setTo("");
    setReason("");
    setInternalNote("");
    setRegistrationNumber("");
    setPicked({});
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-slate-900">Move to</legend>
        {next.map((status) => (
          <label key={status} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
            <Radio name="to" value={status} checked={to === status} onChange={() => setTo(status)} className="mt-0.5" />
            <span>
              <span className="font-semibold text-slate-900">{STATUS_META[status].label}</span>
              <span className="block text-slate-600">{STATUS_META[status].description}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {to ? (
        <>
          {to === "COMPLETED" ? (
            <>
              <Field
                id="status-registration-number"
                label={completion.numberLabel}
                description="Emailed to the applicant and shown to them and to any partner who applied."
                example={completion.numberExample}
                required
                error={fieldErrors.registrationNumber}
              >
                {(control) => (
                  <Input {...control} maxLength={40} autoComplete="off" value={registrationNumber} onChange={(event) => setRegistrationNumber(event.target.value)} />
                )}
              </Field>
              {completion.issuedCount === 0 ? (
                <Alert variant="warning" title="No issued documents attached">
                  The applicant will have nothing to download. Attach the certificate under Issued documents first, unless it is being delivered another way.
                </Alert>
              ) : null}
            </>
          ) : null}
          <Field
            id="status-reason"
            label="Message to the applicant"
            description="Shown on their application page and in the email. Never include identity or bank numbers."
            required={NEEDS_REASON.includes(to)}
            error={fieldErrors.reason}
          >
            {(control) => <Textarea {...control} rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />}
          </Field>

          {to === "ACTION_REQUIRED" ? (
            <fieldset className="flex flex-col gap-3 rounded-xl border border-accent-200 bg-accent-50/40 p-3">
              <legend className="px-1 text-sm font-semibold text-slate-900">What should they correct?</legend>
              <p className="text-sm text-slate-600">Optional, but it highlights these on their form. {Object.keys(picked).length} selected.</p>
              {fieldErrors.corrections ? <p className="text-sm font-medium text-red-700">{fieldErrors.corrections}</p> : null}
              {targets.documents.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Documents</p>
                  {targets.documents.map((doc) => (
                    <PickRow key={`d:${doc.type}`} id={`d:${doc.type}`} label={doc.label} picked={picked} onToggle={() => toggle(`d:${doc.type}`, { kind: "DOCUMENT", target: doc.type })} onNote={setPicked} />
                  ))}
                </div>
              ) : null}
              <div className="flex flex-col gap-1">
                <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Answers</p>
                <Input type="search" aria-label="Find an answer" placeholder="Find an answer" value={filter} onChange={(event) => setFilter(event.target.value)} />
                <div className="mt-1 flex max-h-64 flex-col gap-1 overflow-y-auto pr-1">
                  {visibleFields.map((field) => (
                    <PickRow
                      key={`f:${field.path}`}
                      id={`f:${field.path}`}
                      label={`${field.step} › ${field.label}`}
                      picked={picked}
                      onToggle={() => toggle(`f:${field.path}`, { kind: "FIELD", target: field.path })}
                      onNote={setPicked}
                    />
                  ))}
                </div>
              </div>
            </fieldset>
          ) : null}

          <Field id="status-note" label="Internal note" description="Staff only. Never shown to the applicant.">
            {(control) => <Textarea {...control} rows={2} maxLength={2000} value={internalNote} onChange={(event) => setInternalNote(event.target.value)} />}
          </Field>

          <Button type="submit" loading={busy} className="w-fit">
            <ArrowRightLeft aria-hidden="true" />
            Change to {STATUS_META[to].label}
          </Button>
        </>
      ) : null}
    </form>
  );
}

function PickRow({
  id,
  label,
  picked,
  onToggle,
  onNote,
}: {
  id: string;
  label: string;
  picked: Picked;
  onToggle: () => void;
  onNote: React.Dispatch<React.SetStateAction<Picked>>;
}) {
  const item = picked[id];
  const inputId = `pick-${id.replace(/[^a-zA-Z0-9]/g, "-")}`;
  return (
    <div className="rounded-lg bg-white px-2 py-1.5 ring-1 ring-slate-200">
      <label htmlFor={inputId} className="flex cursor-pointer items-center gap-2 text-sm text-slate-800">
        <Checkbox id={inputId} checked={Boolean(item)} onChange={onToggle} />
        {label}
      </label>
      {item ? (
        <Input
          aria-label={`Note for ${label}`}
          placeholder="What is wrong? (optional)"
          maxLength={500}
          className="mt-1.5"
          value={item.note}
          onChange={(event) => onNote((current) => ({ ...current, [id]: { ...item, note: event.target.value } }))}
        />
      ) : null}
    </div>
  );
}
