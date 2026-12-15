"use client";

import { Award, Download, FileUp, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/utils";

export type IssuedDoc = { id: string; documentType: string; label: string; filename: string; bytes: number; createdAt: string };

/**
 * What we deliver on completion: the registration number and the issued
 * documents, which the applicant or their partner downloads. Staff with
 * registrations.issue_documents attach, replace and withdraw them while the
 * application is approved or completed.
 */
export function IssuedDocuments({
  applicationId,
  documents,
  types,
  numberLabel,
  numberExample,
  registrationNumber,
  canIssue,
  open,
}: {
  applicationId: string;
  documents: readonly IssuedDoc[];
  types: readonly { type: string; label: string }[];
  numberLabel: string;
  numberExample: string;
  registrationNumber: string | null;
  /** The staff member may attach and withdraw. */
  canIssue: boolean;
  /** The application is approved or completed. */
  open: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200">
        <div>
          <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{numberLabel}</p>
          <p className="font-mono text-base font-semibold text-slate-900">{registrationNumber ?? "Not recorded yet"}</p>
        </div>
        {canIssue && open && registrationNumber ? (
          <NumberDialog applicationId={applicationId} label={numberLabel} example={numberExample} current={registrationNumber} />
        ) : null}
      </div>
      {!registrationNumber && open ? <p className="text-sm text-slate-600">It is recorded when you mark the application completed.</p> : null}

      {documents.length === 0 ? (
        <p className="text-sm text-slate-600">{open ? "Nothing attached yet." : "Documents can be attached once the application is approved."}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Award aria-hidden="true" className="size-4 text-emerald-600" />
                  {doc.label}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {doc.filename} · {formatBytes(doc.bytes)} · <span className="font-mono">{doc.documentType}</span>
                </p>
              </div>
              <div className="flex gap-2">
                <Button asChild variant="outline" size="sm">
                  <a href={`/api/v1/documents/${doc.id}/download`} target="_blank" rel="noopener noreferrer">
                    <Download aria-hidden="true" />
                    Open<span className="sr-only"> {doc.label}</span>
                  </a>
                </Button>
                {canIssue && open ? <WithdrawButton applicationId={applicationId} doc={doc} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canIssue && open ? <AttachForm applicationId={applicationId} types={types} existing={documents} /> : null}
    </div>
  );
}

function AttachForm({ applicationId, types, existing }: { applicationId: string; types: readonly { type: string; label: string }[]; existing: readonly IssuedDoc[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [type, setType] = useState(types[0]?.type ?? "");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const replaces = type !== "other_document" && existing.some((d) => d.documentType === type);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setMessage(null);
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setErrors({ file: "Choose the file to attach." });
      return;
    }
    setBusy(true);
    const result = await send<IssuedDoc>("POST", `/api/v1/admin/registrations/${applicationId}/issued-documents`, form);
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      setErrors(Object.fromEntries(result.errors.map((e) => [e.path, e.message])));
      return;
    }
    toast({ title: replaces ? "Document replaced" : "Document attached", variant: "success" });
    formRef.current?.reset();
    router.refresh();
  }

  return (
    <form ref={formRef} onSubmit={(event) => void submit(event)} className="flex flex-col gap-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/40 p-3" noValidate>
      <p className="text-sm font-semibold text-slate-900">Attach an issued document</p>
      {message ? <Alert variant="error">{message}</Alert> : null}
      <Field id="issued-type" label="Document" required error={errors.documentType}>
        {(control) => (
          <Select {...control} name="documentType" value={type} onChange={(event) => setType(event.target.value)}>
            {types.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="issued-file" label="File" description="PDF, JPG, PNG or WebP." required error={errors.file}>
        {(control) => <Input {...control} name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" />}
      </Field>
      {replaces ? <p className="text-sm text-accent-800">This replaces the current one. The applicant will only see the new file.</p> : null}
      <Button type="submit" loading={busy} className="w-fit">
        <FileUp aria-hidden="true" />
        {replaces ? "Replace document" : "Attach document"}
      </Button>
    </form>
  );
}

function WithdrawButton({ applicationId, doc }: { applicationId: string; doc: IssuedDoc }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  async function confirm() {
    setBusy(true);
    const result = await send<void>("DELETE", `/api/v1/admin/registrations/${applicationId}/issued-documents/${doc.id}`);
    setBusy(false);
    if (!result.ok) {
      toast({ title: result.message, variant: "error" });
      return;
    }
    setOpen(false);
    toast({ title: `${doc.label} withdrawn`, variant: "success" });
    router.refresh();
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50 hover:text-red-800">
          <Trash2 aria-hidden="true" />
          Withdraw<span className="sr-only"> {doc.label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Withdraw {doc.label}?</DialogTitle>
          <DialogDescription>
            Use this for a file attached by mistake. The applicant and any partner will no longer see it, and the file is deleted. To correct it, attach the
            right file instead: it replaces this one.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep it</Button>
          </DialogClose>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            Withdraw
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NumberDialog({ applicationId, label, example, current }: { applicationId: string; label: string; example: string; current: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await send<{ registrationNumber: string }>("PUT", `/api/v1/admin/registrations/${applicationId}/registration-number`, { registrationNumber: value });
    setBusy(false);
    if (!result.ok) {
      setError(result.errors.find((e) => e.path === "registrationNumber")?.message ?? result.message);
      return;
    }
    setOpen(false);
    toast({ title: `${label} saved`, variant: "success" });
    router.refresh();
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <Pencil aria-hidden="true" />
          Correct<span className="sr-only"> the {label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Correct the {label}</DialogTitle>
            <DialogDescription>The change is recorded in the audit log. The applicant is not emailed again.</DialogDescription>
          </DialogHeader>
          <Field id="registration-number-edit" label={label} example={example} required error={error}>
            {(control) => <Input {...control} value={value} maxLength={40} autoComplete="off" onChange={(event) => setValue(event.target.value)} />}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" type="button">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
