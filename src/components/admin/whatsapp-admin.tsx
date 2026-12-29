"use client";

import { Archive, CheckCircle2, FilePlus2, Link2, MessageSquarePlus, Pencil, RefreshCw, Send, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { TEMPLATE_VARIABLES, type TemplateVariable, variablesFor } from "@/modules/whatsapp/template-rules";

export type TemplateRow = { id: string; purpose: string; name: string; language: string; category: string; status: string; body: string };
export type PurposeOption = { value: string; label: string };

const preview = (body: string) =>
  body.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => (name in TEMPLATE_VARIABLES ? TEMPLATE_VARIABLES[name as TemplateVariable].example : whole));

/** Creates a template draft, or edits a draft or rejected template. */
export function TemplateEditor({ purposes, template }: { purposes: PurposeOption[]; template?: TemplateRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [body, setBody] = useState(template?.body ?? "Hello {{customerName}}, ");
  const [purpose, setPurpose] = useState(template?.purpose ?? purposes[0]?.value ?? "");
  const editing = Boolean(template);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const payload = {
      purpose: String(form.get("purpose")),
      name: String(form.get("name") ?? "").trim(),
      language: String(form.get("language") ?? "en").trim() || "en",
      category: "UTILITY",
      body,
    };
    const result = editing ? await send("PUT", `/api/v1/admin/whatsapp/templates/${template!.id}`, payload) : await send("POST", "/api/v1/admin/whatsapp/templates", payload);
    setBusy(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(result.errors.map((e) => [e.path, e.message])));
      setMessage(result.errors.length ? "Check the highlighted fields." : result.message);
      return;
    }
    setOpen(false);
    setErrors({});
    setMessage(null);
    toast({ title: "Draft saved", description: "Submit it to Meta for review when it reads well.", variant: "success" });
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {editing ? (
          <Button type="button" variant="outline" size="sm">
            <Pencil aria-hidden="true" />
            Edit<span className="sr-only"> {template!.name}</span>
          </Button>
        ) : (
          <Button type="button">
            <FilePlus2 aria-hidden="true" />
            New template
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit template" : "New template"}</DialogTitle>
            <DialogDescription>
              Meta reviews every template before it can be sent. Keep it to service information: no promotions, and nothing personal beyond the variables below.
            </DialogDescription>
          </DialogHeader>
          {message ? <Alert variant="error">{message}</Alert> : null}
          <Field id="wa-purpose" label="Used for" required error={errors.purpose}>
            {(control) => (
              <Select {...control} name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                {purposes.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field id="wa-name" label="Template name" required error={errors.name} description="Lower-case letters, digits and underscores. A new version needs a new name.">
            {(control) => <Input {...control} name="name" defaultValue={template?.name ?? "smegear_"} autoComplete="off" spellCheck={false} />}
          </Field>
          <Field id="wa-language" label="Language code" required error={errors.language} description="en for English. Must match the language you choose in Meta.">
            {(control) => <Input {...control} name="language" defaultValue={template?.language ?? "en"} autoComplete="off" className="max-w-32" />}
          </Field>
          <Field
            id="wa-body"
            label="Message"
            required
            error={errors.body}
            description={`Variables: ${variablesFor(purpose)
              .map((v) => `{{${v}}}`)
              .join(", ")}. Start and end with words, not a variable.`}
          >
            {(control) => <Textarea {...control} rows={6} value={body} onChange={(e) => setBody(e.target.value)} />}
          </Field>
          <div>
            <p className="text-sm font-medium text-slate-900">Preview</p>
            <p className="mt-1 rounded-xl bg-emerald-50 p-3 text-sm whitespace-pre-wrap text-slate-800 ring-1 ring-emerald-200">{preview(body)}</p>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy}>
              Save draft
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Submit, use or archive a template, depending on where it is in review. */
export function TemplateActions({ template }: { template: TemplateRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function act(action: "submit" | "activate" | "archive", done: string) {
    setBusy(action);
    const result = await send("POST", `/api/v1/admin/whatsapp/templates/${template.id}/${action}`);
    setBusy(null);
    if (!result.ok) {
      toast({ title: "Not done", description: result.message, variant: "error" });
      return;
    }
    toast({ title: done, variant: "success" });
    router.refresh();
  }
  const label = <span className="sr-only"> {template.name}</span>;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {template.status === "DRAFT" ? (
        <Button type="button" size="sm" loading={busy === "submit"} onClick={() => void act("submit", "Sent to Meta for review")}>
          <Send aria-hidden="true" />
          Submit for review{label}
        </Button>
      ) : null}
      {template.status === "APPROVED" ? (
        <Button type="button" size="sm" loading={busy === "activate"} onClick={() => void act("activate", "Now in use")}>
          <CheckCircle2 aria-hidden="true" />
          Use this one{label}
        </Button>
      ) : null}
      {template.status !== "ARCHIVED" ? (
        <Button type="button" size="sm" variant="outline" loading={busy === "archive"} onClick={() => void act("archive", "Archived")}>
          <Archive aria-hidden="true" />
          Archive{label}
        </Button>
      ) : null}
    </div>
  );
}

export function SyncTemplatesButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function sync() {
    setBusy(true);
    const result = await send<{ updated: number }>("POST", "/api/v1/admin/whatsapp/templates/sync");
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not check with Meta", description: result.message, variant: "error" });
      return;
    }
    toast({ title: result.data.updated === 0 ? "No review results yet" : `${result.data.updated} updated`, variant: "success" });
    router.refresh();
  }
  return (
    <Button type="button" variant="outline" loading={busy} onClick={() => void sync()}>
      <RefreshCw aria-hidden="true" />
      Check review results
    </Button>
  );
}

/** Subscribes the app to the WhatsApp account's webhooks: the usual fix when Meta sends nothing here. */
export function SubscribeWebhooksButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function subscribe() {
    setBusy(true);
    const result = await send<{ apps: string[] }>("POST", "/api/v1/admin/whatsapp/subscribe");
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not connect to Meta", description: result.message, variant: "error" });
      return;
    }
    toast({
      title: "Incoming messages switched on",
      description: `${result.data.apps.length > 0 ? `Receiving: ${result.data.apps.join(", ")}. ` : ""}Send a WhatsApp message to the business number to check.`,
      variant: "success",
    });
    router.refresh();
  }
  return (
    <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void subscribe()}>
      <RefreshCw aria-hidden="true" />
      Switch on incoming messages
    </Button>
  );
}

/** Sends a template in use (sample details) to a phone, to prove the setup end to end. */
export function TestMessageForm() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const phone = String(new FormData(event.currentTarget).get("phone") ?? "");
    setBusy(true);
    const response = await send<{ providerMessageId: string }>("POST", "/api/v1/admin/whatsapp/test", { phone });
    setBusy(false);
    setResult(response.ok ? { ok: true, text: "WhatsApp accepted it. Check the phone: it should arrive within a minute." } : { ok: false, text: response.errors[0]?.message ?? response.message });
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field id="wa-test-phone" label="Your WhatsApp number" required description="Sends one of your templates in use, with sample details. Meta may charge for it.">
        {(control) => <Input {...control} name="phone" type="tel" autoComplete="tel" placeholder="+234 803 123 4567" className="max-w-xs" />}
      </Field>
      <div>
        <Button type="submit" variant="outline" loading={busy}>
          <Send aria-hidden="true" />
          Send test message
        </Button>
      </div>
      <p role="status" className={result?.ok === false ? "text-sm font-medium text-red-700" : "text-sm text-slate-700"}>
        {result?.text}
      </p>
    </form>
  );
}

/** Mock mode only: pretend a number wrote to us, to try the inbox, codes and STOP without Meta. */
export function SimulateForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const result = await send("POST", "/api/v1/admin/whatsapp/simulate", { phone: String(form.get("phone") ?? ""), text: String(form.get("text") ?? ""), name: "Test sender" });
    setBusy(false);
    setStatus(result.ok ? "Received and handled, as if it came from WhatsApp." : (result.errors[0]?.message ?? result.message));
    if (result.ok) router.refresh();
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field id="wa-sim-phone" label="From number" required>
        {(control) => <Input {...control} name="phone" type="tel" placeholder="+234 803 123 4567" className="max-w-xs" />}
      </Field>
      <Field id="wa-sim-text" label="Message" required description="Try a connection code from a customer's account, STOP, START, or a question.">
        {(control) => <Textarea {...control} name="text" rows={3} />}
      </Field>
      <div>
        <Button type="submit" variant="outline" loading={busy}>
          <MessageSquarePlus aria-hidden="true" />
          Simulate incoming message
        </Button>
      </div>
      <p role="status" className="text-sm text-slate-700">
        {status}
      </p>
    </form>
  );
}

/** Files an unmatched message under an application, or dismisses it. */
export function UnmatchedActions({ id, from }: { id: string; from: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"link" | "dismiss" | null>(null);
  const [error, setError] = useState<string | undefined>();

  async function link(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reference = String(new FormData(event.currentTarget).get("reference") ?? "");
    setBusy("link");
    const result = await send<{ conversationId: string }>("POST", `/api/v1/admin/whatsapp/unmatched/${id}/link`, { reference });
    setBusy(null);
    if (!result.ok) {
      setError(result.errors[0]?.message ?? result.message);
      return;
    }
    setOpen(false);
    toast({ title: "Filed under the application", variant: "success" });
    router.push(`/admin/communications/${result.data.conversationId}`);
  }
  async function dismiss() {
    setBusy("dismiss");
    const result = await send("POST", `/api/v1/admin/whatsapp/unmatched/${id}/dismiss`);
    setBusy(null);
    if (!result.ok) {
      toast({ title: "Not dismissed", description: result.message, variant: "error" });
      return;
    }
    toast({ title: "Dismissed", variant: "success" });
    router.refresh();
  }

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" size="sm">
            <Link2 aria-hidden="true" />
            File under an application<span className="sr-only"> (message from {from})</span>
          </Button>
        </DialogTrigger>
        <DialogContent>
          <form onSubmit={link} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>File under an application</DialogTitle>
              <DialogDescription>
                The message (and any file) is added to that application&rsquo;s conversation as an internal note: the applicant does not see it unless you pass it on.
                This gives the sender no access to anything.
              </DialogDescription>
            </DialogHeader>
            <Field id={`ref-${id}`} label="Application reference" required error={error}>
              {(control) => <Input {...control} name="reference" autoComplete="off" placeholder="SMG-2026-000123" />}
            </Field>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={busy === "link"}>
                File it
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Button type="button" size="sm" variant="outline" loading={busy === "dismiss"} onClick={() => void dismiss()}>
        <Trash2 aria-hidden="true" />
        Dismiss<span className="sr-only"> message from {from}</span>
      </Button>
    </div>
  );
}
