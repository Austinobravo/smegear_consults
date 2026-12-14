"use client";

import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

export const API_SCOPES = [
  ["SERVICES_READ", "Read the service catalogue"],
  ["REGISTRATIONS_READ", "Read the applications they created"],
  ["REGISTRATIONS_WRITE", "Create, fill in and submit applications"],
  ["UPLOADS_WRITE", "Upload documents"],
] as const;

type Issued = { apiClientId: string; keyId: string; key: string; display: string };

/** Issues a key for a new or existing client. The secret is shown once, in this dialog only. */
export function IssueKeyDialog({ clients }: { clients: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "new");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copied, setCopied] = useState(false);

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      if (issued) router.refresh();
      setIssued(null);
      setErrors({});
      setMessage(null);
      setCopied(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const scopes = form.getAll("scopes").map(String);
    const ipAllowlist = text("ipAllowlist")
      .split(/[\s,]+/)
      .filter(Boolean);
    const expires = text("expiresAt");
    const rate = text("rateLimitPerMinute");
    const body = {
      ...(clientId === "new" ? { client: { name: text("clientName"), contactEmail: text("contactEmail") } } : { apiClientId: clientId }),
      name: text("name"),
      scopes,
      ...(ipAllowlist.length ? { ipAllowlist } : {}),
      ...(expires ? { expiresAt: new Date(`${expires}T23:59:59+01:00`).toISOString() } : {}),
      ...(rate ? { rateLimitPerMinute: Number(rate) } : {}),
    };
    setBusy(true);
    const result = await send<Issued>("POST", "/api/v1/admin/api-keys", body);
    setBusy(false);
    if (!result.ok) {
      const next: Record<string, string> = {};
      for (const e of result.errors) {
        const key = e.path.startsWith("client.") ? (e.path === "client.name" ? "clientName" : "contactEmail") : e.path.split(".")[0]!;
        next[key] ??= e.message;
      }
      setErrors(next);
      setMessage(result.errors.length ? "Check the highlighted fields." : result.message);
      return;
    }
    setIssued(result.data);
  }

  async function copy() {
    if (!issued) return;
    await navigator.clipboard.writeText(issued.key);
    setCopied(true);
    toast({ title: "Key copied", variant: "success" });
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden="true" />
          Issue a key
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy the key now</DialogTitle>
              <DialogDescription>We store only a fingerprint of it, so it can never be shown again. If it is lost, revoke it and issue another.</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2 rounded-xl bg-slate-950 p-3">
              <code className="flex-1 break-all font-mono text-sm text-emerald-300" aria-label="New API key">
                {issued.key}
              </code>
              <Button size="sm" variant="secondary" onClick={() => void copy()}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-sm text-slate-600">Send it to the partner over a secure channel. Partners send it as <code className="font-mono text-xs">Authorization: Bearer &lt;key&gt;</code>, never in a URL.</p>
            <DialogFooter>
              <DialogClose asChild>
                <Button>Done</Button>
              </DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
            <DialogHeader>
              <DialogTitle>Issue an API key</DialogTitle>
              <DialogDescription>Keys reach partner endpoints only. They never grant access to the staff portal or staff API.</DialogDescription>
            </DialogHeader>
            {message ? <Alert variant="error">{message}</Alert> : null}
            <Field id="clientId" label="Partner">
              {(control) => (
                <Select {...control} value={clientId} onChange={(event) => setClientId(event.target.value)}>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="new">A new partner…</option>
                </Select>
              )}
            </Field>
            {clientId === "new" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="clientName" label="Partner name" required error={errors.clientName}>
                  {(control) => <Input {...control} name="clientName" maxLength={120} />}
                </Field>
                <Field id="contactEmail" label="Technical contact email" required error={errors.contactEmail}>
                  {(control) => <Input {...control} name="contactEmail" type="email" />}
                </Field>
              </div>
            ) : null}
            <Field id="name" label="Key name" description="What it is for, e.g. Production server." required error={errors.name}>
              {(control) => <Input {...control} name="name" maxLength={80} />}
            </Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-slate-900">Scopes</legend>
              {API_SCOPES.map(([scope, label]) => (
                <label key={scope} className="flex items-start gap-3 text-sm text-slate-700">
                  <Checkbox name="scopes" value={scope} defaultChecked={scope !== "REGISTRATIONS_WRITE" && scope !== "UPLOADS_WRITE"} className="mt-0.5" />
                  <span>
                    {label} <span className="font-mono text-xs text-slate-500">{scope}</span>
                  </span>
                </label>
              ))}
              {errors.scopes ? <p className="text-sm font-medium text-red-700">Choose at least one scope.</p> : null}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="expiresAt" label="Expires on" description="Optional." error={errors.expiresAt}>
                {(control) => <Input {...control} name="expiresAt" type="date" />}
              </Field>
              <Field id="rateLimitPerMinute" label="Requests per minute" description="Default 60." error={errors.rateLimitPerMinute}>
                {(control) => <Input {...control} name="rateLimitPerMinute" type="number" min={1} max={6000} inputMode="numeric" />}
              </Field>
            </div>
            <Field id="ipAllowlist" label="Allowed IP addresses" description="Optional. IPs or CIDR blocks, separated by commas or spaces." error={errors.ipAllowlist}>
              {(control) => <Input {...control} name="ipAllowlist" placeholder="203.0.113.10, 198.51.100.0/24" />}
            </Field>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline" type="button">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={busy}>
                <KeyRound aria-hidden="true" />
                Issue key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Revokes a key after confirmation. Requests with it fail from the next call. */
export function RevokeKeyButton({ keyId, label }: { keyId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    const result = await send("DELETE", `/api/v1/admin/api-keys/${keyId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast({ title: "Key revoked", variant: "success" });
    router.refresh();
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50 hover:text-red-800">
          Revoke
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Revoke {label}?</DialogTitle>
          <DialogDescription>Every request using this key fails from now on. This cannot be undone; issue a new key if they still need access.</DialogDescription>
        </DialogHeader>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep it</Button>
          </DialogClose>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            Revoke key
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
