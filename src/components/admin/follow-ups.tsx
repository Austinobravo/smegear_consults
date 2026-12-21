"use client";

import { Building2, CalendarPlus, Check, Hand, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

/** Staff screens for follow-ups: acting on one, adding one, the agency wait, and settings. */

type Result = { ok: true } | { ok: false; message: string };

async function call(method: string, url: string, body?: unknown): Promise<Result> {
  const result = await send(method, url, body);
  return result.ok ? { ok: true } : { ok: false, message: result.errors[0]?.message ?? result.message };
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, method: string, url: string, body: unknown, success: string): Promise<boolean> {
    setBusy(key);
    const result = await call(method, url, body);
    setBusy(null);
    if (!result.ok) {
      toast({ title: "Not done", description: result.message, variant: "error" });
      return false;
    }
    toast({ title: success, variant: "success" });
    router.refresh();
    return true;
  }
  return { busy, run };
}

/** Acknowledge ("I'm on it") and mark done, for the owner or a manager. */
export function FollowUpActions({ id, label, acknowledged }: { id: string; label: string; acknowledged: boolean }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const ids = useId();
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {!acknowledged ? (
        <Button type="button" size="sm" variant="outline" loading={busy === "ack"} onClick={() => void run("ack", "POST", `/api/v1/admin/follow-ups/${id}/acknowledge`, undefined, "Acknowledged")}>
          <Hand aria-hidden="true" />
          On it<span className="sr-only">: {label}</span>
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" size="sm">
            <Check aria-hidden="true" />
            Done<span className="sr-only">: {label}</span>
          </Button>
        </DialogTrigger>
        <DialogContent>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run("done", "POST", `/api/v1/admin/follow-ups/${id}/complete`, note.trim() ? { note: note.trim() } : {}, "Marked done")) setOpen(false);
            }}
            className="flex flex-col gap-4"
          >
            <DialogHeader>
              <DialogTitle>Mark done</DialogTitle>
              <DialogDescription>{label}. Automatic follow-ups also close by themselves once the situation is resolved.</DialogDescription>
            </DialogHeader>
            <Field id={`${ids}-note`} label="Note (optional)" description="For colleagues: what was done. Keep identity numbers out.">
              {(control) => <Textarea {...control} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={busy === "done"}>
                Mark done
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Acknowledges an escalation (managers). */
export function AcknowledgeEscalation({ id, label }: { id: string; label: string }) {
  const { busy, run } = useAction();
  return (
    <Button type="button" size="sm" variant="outline" loading={busy === "ack"} onClick={() => void run("ack", "POST", `/api/v1/admin/escalations/${id}/acknowledge`, undefined, "Acknowledged")}>
      <Hand aria-hidden="true" />
      Acknowledge<span className="sr-only">: {label}</span>
    </Button>
  );
}

/** Tomorrow at 10:00 local time, as a datetime-local value. */
function tomorrowAtTen(): string {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}

/** A follow-up staff add themselves, with their own due date. */
export function AddFollowUp({ applicationId, staff, viewerId }: { applicationId: string; staff: readonly { id: string; fullName: string }[] | null; viewerId: string }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="w-fit">
          <CalendarPlus aria-hidden="true" />
          Add a follow-up
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const reason = String(form.get("reason") ?? "").trim();
            const due = String(form.get("dueAt") ?? "");
            if (reason.length < 3) return setError("Say what needs doing.");
            if (!due || new Date(due).getTime() <= Date.now()) return setError("Choose a time in the future.");
            setError(null);
            const assigneeId = String(form.get("assigneeId") ?? "");
            const body = { applicationId, reason, dueAt: new Date(due).toISOString(), priority: String(form.get("priority")), ...(assigneeId && assigneeId !== viewerId ? { assigneeId } : {}) };
            if (await run("add", "POST", "/api/v1/admin/follow-ups", body, "Follow-up added")) setOpen(false);
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Add a follow-up</DialogTitle>
            <DialogDescription>You are reminded when it is due; if it is missed, it goes to admins like any other.</DialogDescription>
          </DialogHeader>
          <Field id={`${ids}-reason`} label="What needs doing" required error={error ?? undefined}>
            {(control) => <Textarea {...control} name="reason" rows={3} maxLength={500} placeholder="Call CAC about the name reservation" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${ids}-due`} label="Due" required>
              {(control) => <Input {...control} name="dueAt" type="datetime-local" defaultValue={tomorrowAtTen()} />}
            </Field>
            <Field id={`${ids}-priority`} label="Priority">
              {(control) => (
                <Select {...control} name="priority" defaultValue="NORMAL">
                  <option value="LOW">Low</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </Select>
              )}
            </Field>
          </div>
          {staff ? (
            <Field id={`${ids}-owner`} label="For">
              {(control) => (
                <Select {...control} name="assigneeId" defaultValue={viewerId}>
                  {staff.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.id === viewerId ? "Me" : member.fullName}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" loading={busy === "add"}>
              <Plus aria-hidden="true" />
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Filed with an agency, or back from one: the wait then counts on the agency's clock. */
export function AuthorityPanel({
  applicationId,
  waiting,
  authorityName,
  expectedAt,
}: {
  applicationId: string;
  waiting: boolean;
  authorityName: string | null;
  expectedAt: string | null;
}) {
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false);
  const ids = useId();
  const url = `/api/v1/admin/registrations/${applicationId}/authority`;

  if (waiting && !editing) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" loading={busy === "back"} onClick={() => void run("back", "DELETE", url, undefined, "Back with our team")}>
          <RotateCcw aria-hidden="true" />
          Agency responded
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          Change agency or date
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const date = String(form.get("expectedAt") ?? "");
        const body = { authority: String(form.get("authority") ?? "").trim(), expectedAt: date ? new Date(`${date}T09:00:00+01:00`).toISOString() : null };
        if (await run("mark", "PUT", url, body, `Marked as with ${body.authority || "the agency"}`)) setEditing(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        <Field id={`${ids}-authority`} label="Filed with" required>
          {(control) => <Input {...control} name="authority" required minLength={2} maxLength={80} defaultValue={authorityName ?? "CAC"} />}
        </Field>
        <Field id={`${ids}-expected`} label="Expect to hear by" description="Optional. We remind you to check then.">
          {(control) => <Input {...control} name="expectedAt" type="date" defaultValue={expectedAt?.slice(0, 10) ?? ""} />}
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="outline" loading={busy === "mark"}>
          <Building2 aria-hidden="true" />
          {waiting ? "Save" : "Mark as with the agency"}
        </Button>
        {editing ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

// ─── Settings ────────────────────────────────────────────────────────────────

export type PolicyRow = {
  kind: string;
  label: string;
  description: string;
  party: "staff" | "customer";
  clock: "business" | "calendar";
  enabled: boolean;
  firstAfterMinutes: number;
  repeatAfterMinutes: number | null;
  maxReminders: number;
  escalateAfterMinutes: number | null;
  source: "default" | "all_services" | "service";
};

const toHours = (minutes: number | null) => (minutes === null ? "" : String(Math.round((minutes / 60) * 100) / 100));
const toMinutes = (hours: string) => (hours.trim() === "" ? null : Math.round(Number(hours) * 60));

/** Timings per kind, in hours, for all services or one. */
export function PolicyForm({ rows, serviceId }: { rows: readonly PolicyRow[]; serviceId: string | null }) {
  const { busy, run } = useAction();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const changes = [];
        for (const row of rows) {
          const first = toMinutes(String(form.get(`${row.kind}.first`) ?? ""));
          const repeat = toMinutes(String(form.get(`${row.kind}.repeat`) ?? ""));
          const escalate = toMinutes(String(form.get(`${row.kind}.escalate`) ?? ""));
          const reminders = Number(form.get(`${row.kind}.reminders`) ?? row.maxReminders);
          if (!first || first < 5 || [repeat, escalate].some((v) => v !== null && (Number.isNaN(v) || v < 5))) {
            return setError(`${row.label}: use at least 0.1 hours (6 minutes), or leave optional boxes empty.`);
          }
          changes.push({
            kind: row.kind,
            enabled: form.get(`${row.kind}.enabled`) === "on",
            firstAfterMinutes: first,
            repeatAfterMinutes: row.party === "customer" ? repeat : null,
            maxReminders: row.party === "customer" ? reminders : 0,
            escalateAfterMinutes: escalate,
          });
        }
        setError(null);
        await run("save", "PUT", "/api/v1/admin/follow-up-settings", { serviceId, changes }, "Timings saved");
      }}
    >
      <div className="relative overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
        <table className="w-full min-w-[56rem] text-sm">
          <caption className="sr-only">Follow-up timings</caption>
          <thead className="bg-slate-50 text-left text-xs font-semibold tracking-wide text-slate-600 uppercase">
            <tr>
              <th scope="col" className="p-3">Follow-up</th>
              <th scope="col" className="p-3">On</th>
              <th scope="col" className="p-3">First after (hours)</th>
              <th scope="col" className="p-3">Reminders to applicant</th>
              <th scope="col" className="p-3">Then every (hours)</th>
              <th scope="col" className="p-3">Escalate after (hours)</th>
              <th scope="col" className="p-3"><span className="sr-only">Reset</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.kind} className="align-top">
                <th scope="row" className="p-3 text-left font-normal">
                  <span className="font-semibold text-slate-900">{row.label}</span>
                  <span className="block max-w-sm text-xs text-slate-600">{row.description}</span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {row.clock === "business" ? "Working hours" : "Clock hours"} ·{" "}
                    {row.source === "default" ? "Default" : row.source === "all_services" ? "Set for all services" : "Set for this service"}
                  </span>
                </th>
                <td className="p-3">
                  <input type="checkbox" name={`${row.kind}.enabled`} defaultChecked={row.enabled} aria-label={`${row.label}: on`} className="size-4 accent-brand-700" />
                </td>
                <td className="p-3">
                  <Input name={`${row.kind}.first`} inputMode="decimal" defaultValue={toHours(row.firstAfterMinutes)} aria-label={`${row.label}: first after, hours`} className="w-24" />
                </td>
                <td className="p-3">
                  {row.party === "customer" ? (
                    <Select name={`${row.kind}.reminders`} defaultValue={String(row.maxReminders)} aria-label={`${row.label}: reminders to the applicant`} className="w-20">
                      {[0, 1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="p-3">
                  {row.party === "customer" ? (
                    <Input name={`${row.kind}.repeat`} inputMode="decimal" defaultValue={toHours(row.repeatAfterMinutes)} aria-label={`${row.label}: between reminders, hours`} className="w-24" />
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="p-3">
                  <Input
                    name={`${row.kind}.escalate`}
                    inputMode="decimal"
                    defaultValue={toHours(row.escalateAfterMinutes)}
                    placeholder="Off"
                    aria-label={`${row.label}: escalate after, hours (empty: no escalation)`}
                    className="w-24"
                  />
                </td>
                <td className="p-3 text-right">
                  {row.source === (serviceId ? "service" : "all_services") ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      loading={busy === `reset-${row.kind}`}
                      onClick={() => void run(`reset-${row.kind}`, "PUT", "/api/v1/admin/follow-up-settings", { serviceId, changes: [{ kind: row.kind, reset: true }] }, "Back to the default")}
                    >
                      Reset<span className="sr-only"> {row.label}</span>
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy === "save"}>
          Save timings
        </Button>
      </div>
    </form>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const hhmm = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const fromHhmm = (value: string, end = false) => {
  const [h, m] = value.split(":").map(Number);
  const minute = (h ?? 0) * 60 + (m ?? 0);
  return end && minute === 0 ? 1440 : minute;
};

export type CalendarValues = { workDays: number[]; openMinute: number; closeMinute: number; quietStartMinute: number; quietEndMinute: number };

/** Working days and hours, and quiet hours for customer reminders (Lagos time). */
export function CalendarForm({ values }: { values: CalendarValues }) {
  const { busy, run } = useAction();
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const workDays = WEEKDAYS.map((_, i) => i + 1).filter((d) => form.get(`day${d}`) === "on");
        const body = {
          workDays,
          openMinute: fromHhmm(String(form.get("open"))),
          closeMinute: fromHhmm(String(form.get("close")), true),
          quietStartMinute: fromHhmm(String(form.get("quietStart"))),
          quietEndMinute: fromHhmm(String(form.get("quietEnd"))),
        };
        if (workDays.length === 0) return setError("Choose at least one working day.");
        if (body.openMinute >= body.closeMinute) return setError("Closing time must be after opening time.");
        setError(null);
        await run("save", "PUT", "/api/v1/admin/business-calendar", body, "Calendar saved");
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-slate-900">Working days</legend>
        <div className="flex flex-wrap gap-3">
          {WEEKDAYS.map((day, i) => (
            <label key={day} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name={`day${i + 1}`} defaultChecked={values.workDays.includes(i + 1)} className="size-4 accent-brand-700" />
              {day}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field id={`${ids}-open`} label="Opens">
          {(control) => <Input {...control} name="open" type="time" defaultValue={hhmm(values.openMinute)} />}
        </Field>
        <Field id={`${ids}-close`} label="Closes">
          {(control) => <Input {...control} name="close" type="time" defaultValue={hhmm(values.closeMinute)} />}
        </Field>
        <Field id={`${ids}-quiet-start`} label="No reminders from" description="Applicants are not messaged at night.">
          {(control) => <Input {...control} name="quietStart" type="time" defaultValue={hhmm(values.quietStartMinute)} />}
        </Field>
        <Field id={`${ids}-quiet-end`} label="Until">
          {(control) => <Input {...control} name="quietEnd" type="time" defaultValue={hhmm(values.quietEndMinute)} />}
        </Field>
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy === "save"}>
          Save calendar
        </Button>
      </div>
    </form>
  );
}

/** Adds a holiday, for example Eid once the government declares the date. */
export function AddHoliday() {
  const { busy, run } = useAction();
  const ids = useId();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const formElement = e.currentTarget;
        const form = new FormData(formElement);
        const ok = await run("add", "POST", "/api/v1/admin/business-calendar/holidays", { date: form.get("date"), name: String(form.get("name") ?? "").trim(), recurring: form.get("recurring") === "on" }, "Holiday added");
        if (ok) formElement.reset();
      }}
    >
      <Field id={`${ids}-date`} label="Date" required>
        {(control) => <Input {...control} name="date" type="date" required className="w-44" />}
      </Field>
      <Field id={`${ids}-name`} label="Name" required>
        {(control) => <Input {...control} name="name" required minLength={2} maxLength={80} placeholder="Eid-el-Fitr" className="w-56" />}
      </Field>
      <label className="flex h-11 items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="recurring" className="size-4 accent-brand-700" />
        Every year
      </label>
      <Button type="submit" variant="outline" loading={busy === "add"}>
        <Plus aria-hidden="true" />
        Add holiday
      </Button>
    </form>
  );
}

export function RemoveHoliday({ id, name }: { id: string; name: string }) {
  const { busy, run } = useAction();
  return (
    <Button type="button" size="sm" variant="ghost" loading={busy === "rm"} onClick={() => void run("rm", "DELETE", `/api/v1/admin/business-calendar/holidays/${id}`, undefined, "Holiday removed")}>
      <Trash2 aria-hidden="true" />
      Remove<span className="sr-only"> {name}</span>
    </Button>
  );
}
