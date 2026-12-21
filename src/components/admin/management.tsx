"use client";

import { Check, Copy, KeyRound, Megaphone, MessageCircle, Pencil, Trash2, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { ALERT_TYPES, DEFAULT_ALERTS, looksSensitive, REASON_MAX, SUMMARY_LABELS } from "@/modules/management/alert-types";

/** Management alerts: recipients and their codes, approving staff escalations, and raising one. */

type Code = { code: string; message: string; url: string | null; expiresAt: string };
export type RecipientRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  alerts: string[];
  immediate: boolean;
  summary: "NONE" | "DAILY" | "WEEKLY";
  summaryHour: number;
  active: boolean;
};

function useBusy() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function run<T>(key: string, method: string, url: string, body: unknown, success: string): Promise<T | null> {
    setBusy(key);
    const result = await send<T>(method, url, body);
    setBusy(null);
    if (!result.ok) {
      toast({ title: "Not done", description: result.errors[0]?.message ?? result.message, variant: "error" });
      return null;
    }
    toast({ title: success, variant: "success" });
    router.refresh();
    return result.data;
  }
  return { busy, run };
}

/** The code a recipient sends from their WhatsApp, with a link that fills it in. */
export function ConfirmCodePanel({ code, name }: { code: Code; name: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-emerald-50 p-4 text-sm ring-1 ring-emerald-200" role="status">
      <p className="font-semibold text-emerald-900">Ask {name} to send this from their WhatsApp</p>
      <p className="rounded-lg bg-white p-3 font-mono text-base text-slate-900 ring-1 ring-emerald-200">{code.message}</p>
      <p className="text-emerald-900">
        Code {code.code}, valid until {new Date(code.expiresAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" })}. Their number receives
        nothing until it arrives from that number.
      </p>
      <div className="flex flex-wrap gap-2">
        {code.url ? (
          <Button asChild size="sm" variant="outline">
            <a href={code.url} target="_blank" rel="noreferrer">
              <MessageCircle aria-hidden="true" />
              WhatsApp link to share
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(code.url ?? code.message).then(() => setCopied(true));
          }}
        >
          <Copy aria-hidden="true" />
          {copied ? "Copied" : code.url ? "Copy link" : "Copy message"}
        </Button>
      </div>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Adds a recipient or changes one. */
export function RecipientForm({ recipient }: { recipient?: RecipientRow }) {
  const { busy, run } = useBusy();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<Code | null>(null);
  const [savedName, setSavedName] = useState("");
  const ids = useId();
  const editing = Boolean(recipient);
  const alerts = new Set(recipient?.alerts ?? DEFAULT_ALERTS);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setCode(null);
      }}
    >
      <DialogTrigger asChild>
        {editing ? (
          <Button type="button" size="sm" variant="outline">
            <Pencil aria-hidden="true" />
            Change<span className="sr-only"> {recipient!.name}</span>
          </Button>
        ) : (
          <Button type="button">
            <UserPlus aria-hidden="true" />
            Add recipient
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {code ? (
          <div className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Confirm the WhatsApp number</DialogTitle>
              <DialogDescription>Emails start at once. WhatsApp starts when the code arrives.</DialogDescription>
            </DialogHeader>
            <ConfirmCodePanel code={code} name={savedName} />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button">Done</Button>
              </DialogClose>
            </DialogFooter>
          </div>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const name = String(form.get("name") ?? "").trim();
              const email = String(form.get("email") ?? "").trim();
              const phone = String(form.get("phone") ?? "").trim();
              if (name.length < 2) return setError("Enter their name.");
              if (!email && !phone) return setError("Give a WhatsApp number, an email address, or both.");
              setError(null);
              const body = {
                name,
                email: email || null,
                ...(editing && phone === "" ? {} : { phone: phone || null }),
                alerts: ALERT_TYPES.map((t) => t.type).filter((t) => form.get(`alert.${t}`) === "on"),
                immediate: form.get("immediate") === "on",
                summary: String(form.get("summary")),
                summaryHour: Number(form.get("summaryHour")),
                ...(editing ? { active: form.get("active") === "on" } : {}),
              };
              const saved = await run<{ code: Code | null }>(
                "save",
                editing ? "PATCH" : "POST",
                editing ? `/api/v1/admin/management-recipients/${recipient!.id}` : "/api/v1/admin/management-recipients",
                body,
                editing ? "Recipient saved" : "Recipient added",
              );
              if (!saved) return;
              if (saved.code) {
                setSavedName(name);
                setCode(saved.code);
              } else setOpen(false);
            }}
          >
            <DialogHeader>
              <DialogTitle>{editing ? `Change ${recipient!.name}` : "Add a management recipient"}</DialogTitle>
              <DialogDescription>Alerts carry the service, reference, status and reason only: never identity, account or bank numbers.</DialogDescription>
            </DialogHeader>
            <Field id={`${ids}-name`} label="Name" required>
              {(control) => <Input {...control} name="name" defaultValue={recipient?.name} maxLength={80} autoComplete="off" />}
            </Field>
            <Field
              id={`${ids}-phone`}
              label="WhatsApp number"
              description={editing ? `Now ${recipient!.phone ?? "none"}. Leave empty to keep it; a new number must be confirmed again.` : "They confirm it by sending a code from it."}
            >
              {(control) => <Input {...control} name="phone" type="tel" inputMode="tel" autoComplete="off" placeholder="0803 123 4567" />}
            </Field>
            <Field id={`${ids}-email`} label="Email">
              {(control) => <Input {...control} name="email" type="email" defaultValue={recipient?.email ?? ""} autoComplete="off" />}
            </Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-slate-900">Alerts</legend>
              {ALERT_TYPES.map((t) => (
                <label key={t.type} className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name={`alert.${t.type}`} defaultChecked={alerts.has(t.type)} className="mt-0.5 size-4 accent-brand-700" />
                  <span>
                    <span className="font-medium text-slate-900">{t.label}</span>
                    <span className="block text-xs text-slate-500">{t.description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="immediate" defaultChecked={recipient?.immediate ?? true} className="size-4 accent-brand-700" />
              Send these alerts as they happen
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={`${ids}-summary`} label="Summary">
                {(control) => (
                  <Select {...control} name="summary" defaultValue={recipient?.summary ?? "DAILY"}>
                    {(Object.keys(SUMMARY_LABELS) as (keyof typeof SUMMARY_LABELS)[]).map((s) => (
                      <option key={s} value={s}>
                        {SUMMARY_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field id={`${ids}-hour`} label="At (Lagos time)">
                {(control) => (
                  <Select {...control} name="summaryHour" defaultValue={String(recipient?.summaryHour ?? 8)}>
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {hourLabel(h)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            {editing ? (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="active" defaultChecked={recipient!.active} className="size-4 accent-brand-700" />
                Active (untick to pause everything for this recipient)
              </label>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm font-medium text-red-700">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={busy === "save"}>
                {editing ? "Save" : "Add recipient"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A fresh confirmation code, shown in a dialog. */
export function NewCode({ id, name }: { id: string; name: string }) {
  const { busy, run } = useBusy();
  const [code, setCode] = useState<Code | null>(null);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        loading={busy === "code"}
        onClick={async () => {
          const created = await run<Code>("code", "POST", `/api/v1/admin/management-recipients/${id}/code`, undefined, "New code created");
          if (created) setCode(created);
        }}
      >
        <KeyRound aria-hidden="true" />
        New code<span className="sr-only"> for {name}</span>
      </Button>
      <Dialog open={code !== null} onOpenChange={(open) => !open && setCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm {name}&rsquo;s WhatsApp</DialogTitle>
            <DialogDescription>Earlier codes for this number no longer work.</DialogDescription>
          </DialogHeader>
          {code ? <ConfirmCodePanel code={code} name={name} /> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Done</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RemoveRecipient({ id, name }: { id: string; name: string }) {
  const { busy, run } = useBusy();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost">
          <Trash2 aria-hidden="true" />
          Remove<span className="sr-only"> {name}</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {name}?</DialogTitle>
          <DialogDescription>They stop receiving alerts and summaries at once. Messages already sent are kept in the alert history.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button type="button" variant="destructive" loading={busy === "rm"} onClick={() => void run("rm", "DELETE", `/api/v1/admin/management-recipients/${id}`, undefined, "Recipient removed")}>
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Approve or reject a staff escalation, with an optional note to its author. */
export function DecideAlert({ id, label }: { id: string; label: string }) {
  const { busy, run } = useBusy();
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" onClick={() => setDecision("approve")}>
        <Check aria-hidden="true" />
        Approve<span className="sr-only">: {label}</span>
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setDecision("reject")}>
        <X aria-hidden="true" />
        Reject<span className="sr-only">: {label}</span>
      </Button>
      <Dialog open={decision !== null} onOpenChange={(open) => !open && setDecision(null)}>
        <DialogContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (note && looksSensitive(note)) return setError("Leave out identity, account and phone numbers.");
              setError(null);
              const done = await run("decide", "POST", `/api/v1/admin/management-alerts/${id}/${decision}`, note.trim() ? { note: note.trim() } : {}, decision === "approve" ? "Approved and sent" : "Rejected");
              if (done) {
                setDecision(null);
                setNote("");
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{decision === "approve" ? "Send to management?" : "Reject this escalation?"}</DialogTitle>
              <DialogDescription>{decision === "approve" ? `${label}. It goes to the recipients who receive "Raised by staff", by WhatsApp and email.` : `${label}. It is not sent; its author is told.`}</DialogDescription>
            </DialogHeader>
            <Field id={`${ids}-note`} label="Note to the author (optional)">
              {(control) => <Textarea {...control} rows={3} maxLength={REASON_MAX} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
            {error ? (
              <p role="alert" className="text-sm font-medium text-red-700">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" variant={decision === "reject" ? "destructive" : "primary"} loading={busy === "decide"}>
                {decision === "approve" ? "Approve and send" : "Reject"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Staff ask management to look at an application; an approver decides before it is sent. */
export function EscalateToManagement({ applicationId, reference }: { applicationId: string; reference: string }) {
  const { busy, run } = useBusy();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="w-fit">
          <Megaphone aria-hidden="true" />
          Escalate to management
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const text = reason.trim();
            if (text.length < 10) return setError("Say what management should know (at least 10 characters).");
            if (looksSensitive(text)) return setError("Leave out identity, account and phone numbers: this goes to WhatsApp and email.");
            setError(null);
            if (await run("send", "POST", `/api/v1/admin/registrations/${applicationId}/management-alerts`, { reason: text }, "Sent for approval")) {
              setOpen(false);
              setReason("");
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Escalate {reference} to management</DialogTitle>
            <DialogDescription>An approver checks it first; only then is it sent to management&rsquo;s WhatsApp and email. You are told the decision.</DialogDescription>
          </DialogHeader>
          <Field id={`${ids}-reason`} label="What management should know" required description="The service, reference and status are added for you.">
            {(control) => <Textarea {...control} rows={4} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy === "send"}>
              Send for approval
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
