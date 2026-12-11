"use client";

import { KeyRound, LogOut, Mail, Settings2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import type { Permission } from "@/lib/rbac/permissions";

export type RoleOption = { key: string; name: string; description: string; permissions: Permission[] };
type Effect = "GRANT" | "DENY";
export type StaffRow = {
  id: string;
  fullName: string;
  email: string;
  role: { key: string; name: string };
  isActive: boolean;
  invitePending: boolean;
  overrides: { permission: Permission; effect: Effect }[];
};

/** Invites a colleague; they get a one-time link to set their own password. */
export function InviteStaffDialog({ roles }: { roles: RoleOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [roleKey, setRoleKey] = useState(roles.find((r) => r.key === "REVIEWER")?.key ?? roles[0]?.key ?? "");
  const role = roles.find((r) => r.key === roleKey);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const result = await send<{ delivered: boolean }>("POST", "/api/v1/admin/staff", {
      fullName: String(form.get("fullName") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      roleKey,
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(Object.fromEntries(result.errors.map((e) => [e.path, e.message])));
      setMessage(result.errors.length ? "Check the highlighted fields." : result.message);
      return;
    }
    setOpen(false);
    setErrors({});
    setMessage(null);
    toast(
      result.data.delivered
        ? { title: "Invitation sent", description: "They have 48 hours to set a password.", variant: "success" }
        : { title: "Account created, but the email failed", description: "Use “Send set-password link” to try again.", variant: "error" },
    );
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden="true" />
          Invite staff
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Invite a staff member</DialogTitle>
            <DialogDescription>We email them a one-time link to choose their own password. Nobody else ever sees it.</DialogDescription>
          </DialogHeader>
          {message ? <Alert variant="error">{message}</Alert> : null}
          <Field id="invite-name" label="Full name" required error={errors.fullName}>
            {(control) => <Input {...control} name="fullName" maxLength={120} autoComplete="off" />}
          </Field>
          <Field id="invite-email" label="Work email" required error={errors.email}>
            {(control) => <Input {...control} name="email" type="email" autoComplete="off" />}
          </Field>
          <Field id="invite-role" label="Role" description={role?.description} required error={errors.roleKey}>
            {(control) => (
              <Select {...control} value={roleKey} onChange={(event) => setRoleKey(event.target.value)}>
                {roles.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy}>
              <Mail aria-hidden="true" />
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const overrideMap = (overrides: StaffRow["overrides"]) => new Map(overrides.map((o) => [o.permission, o.effect]));

/** Role, access and per-permission overrides for one colleague, plus session and password-link actions. */
export function ManageStaffDialog({
  member,
  roles,
  permissions,
}: {
  member: StaffRow;
  roles: RoleOption[];
  permissions: { key: Permission; label: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [roleKey, setRoleKey] = useState(member.role.key);
  const [isActive, setIsActive] = useState(member.isActive);
  const [overrides, setOverrides] = useState(() => overrideMap(member.overrides));
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const role = roles.find((r) => r.key === roleKey);

  function reset(next: boolean) {
    setOpen(next);
    if (next) {
      setRoleKey(member.role.key);
      setIsActive(member.isActive);
      setOverrides(overrideMap(member.overrides));
      setMessage(null);
    }
  }

  function setOverride(permission: Permission, value: string) {
    setOverrides((current) => {
      const next = new Map(current);
      if (value === "GRANT" || value === "DENY") next.set(permission, value);
      else next.delete(permission);
      return next;
    });
  }

  async function save() {
    setBusy("save");
    const result = await send("PATCH", `/api/v1/admin/staff/${member.id}`, {
      ...(roleKey !== member.role.key ? { roleKey } : {}),
      ...(isActive !== member.isActive ? { isActive } : {}),
      overrides: [...overrides].map(([permission, effect]) => ({ permission, effect })),
    });
    setBusy(null);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    setOpen(false);
    toast({ title: `${member.fullName} updated`, variant: "success" });
    router.refresh();
  }

  async function action(kind: "sessions" | "link") {
    setBusy(kind);
    const result =
      kind === "sessions"
        ? await send<{ revoked: number }>("DELETE", `/api/v1/admin/staff/${member.id}/sessions`)
        : await send<{ delivered: boolean }>("POST", `/api/v1/admin/staff/${member.id}/password-link`);
    setBusy(null);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    if (kind === "sessions") {
      const { revoked } = result.data as { revoked: number };
      toast({ title: revoked ? `Signed out of ${revoked} session${revoked === 1 ? "" : "s"}` : "No active sessions", variant: "success" });
    } else {
      const { delivered } = result.data as { delivered: boolean };
      toast(delivered ? { title: "Set-password link sent", variant: "success" } : { title: "The email could not be sent", variant: "error" });
    }
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Manage ${member.fullName}`}>
          <Settings2 aria-hidden="true" />
          Manage
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{member.fullName}</DialogTitle>
          <DialogDescription>{member.email}</DialogDescription>
        </DialogHeader>
        {message ? <Alert variant="error">{message}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`role-${member.id}`} label="Role" description={role?.description}>
            {(control) => (
              <Select {...control} value={roleKey} onChange={(event) => setRoleKey(event.target.value)}>
                {roles.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <label className="flex items-start gap-3 self-center rounded-xl border border-slate-200 p-3 text-sm">
            <Checkbox checked={isActive} onChange={(event) => setIsActive(event.target.checked)} className="mt-0.5" />
            <span>
              <span className="font-semibold text-slate-900">Account active</span>
              <span className="block text-slate-600">Turning this off signs them out everywhere.</span>
            </span>
          </label>
        </div>

        <details className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">
            Permission overrides {overrides.size ? `(${overrides.size})` : ""}
          </summary>
          <p className="mt-2 text-sm text-slate-600">Grant or deny single permissions on top of the role. A deny always wins. You cannot grant what you do not have.</p>
          <ul className="mt-3 flex flex-col divide-y divide-slate-100">
            {permissions.map((p) => {
              const fromRole = role?.permissions.includes(p.key) ?? false;
              return (
                <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="block text-slate-900">{p.label}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {p.key} · {fromRole ? "in role" : "not in role"}
                    </span>
                  </span>
                  <Select
                    aria-label={`Override for ${p.label}`}
                    className="w-36"
                    value={overrides.get(p.key) ?? ""}
                    onChange={(event) => setOverride(p.key, event.target.value)}
                  >
                    <option value="">From role</option>
                    <option value="GRANT">Grant</option>
                    <option value="DENY">Deny</option>
                  </Select>
                </li>
              );
            })}
          </ul>
        </details>

        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
          <Button variant="outline" size="sm" loading={busy === "sessions"} onClick={() => void action("sessions")}>
            <LogOut aria-hidden="true" />
            Sign out everywhere
          </Button>
          <Button variant="outline" size="sm" loading={busy === "link"} onClick={() => void action("link")}>
            <KeyRound aria-hidden="true" />
            Send set-password link
          </Button>
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button loading={busy === "save"} onClick={() => void save()}>
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
