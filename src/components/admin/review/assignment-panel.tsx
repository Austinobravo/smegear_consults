"use client";

import { UserCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

type Staff = { id: string; fullName: string; roleName: string };
type Assigned = { assignee: { id: string; fullName: string } | null; changed: boolean };

const UNASSIGNED = "unassigned";

/** Assigns the application to a staff member or returns it to the unassigned queue (registrations.assign). */
export function AssignmentPanel({
  applicationId,
  assigneeId,
  staff,
  viewerId,
}: {
  applicationId: string;
  assigneeId: string | null;
  staff: readonly Staff[];
  viewerId: string;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(assigneeId ?? UNASSIGNED);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"save" | "me" | null>(null);
  const [error, setError] = useState<string | undefined>();
  const viewerEligible = staff.some((member) => member.id === viewerId);

  async function assign(adminId: string | null, which: "save" | "me") {
    setBusy(which);
    const result = await send<Assigned>("PUT", `/api/v1/admin/registrations/${applicationId}/assignee`, {
      adminId,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.errors[0]?.message ?? result.message);
      return;
    }
    setError(undefined);
    setNote("");
    const who = result.data.assignee;
    toast({
      title: !result.data.changed ? "No change" : who ? (who.id === viewerId ? "Assigned to you" : `Assigned to ${who.fullName}`) : "Moved to the unassigned queue",
      variant: "success",
    });
    router.refresh();
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void assign(choice === UNASSIGNED ? null : choice, "save");
      }}
    >
      <Field id="assign-to" label="Assign to" required error={error}>
        {(control) => (
          <Select {...control} value={choice} onChange={(event) => setChoice(event.target.value)}>
            <option value={UNASSIGNED}>Nobody (unassigned queue)</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.id === viewerId ? `${member.fullName} (you)` : member.fullName} · {member.roleName}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="assign-note" label="Note" description="Optional. Staff only, kept in the assignment history.">
        {(control) => <Input {...control} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" loading={busy === "save"} disabled={busy !== null}>
          Save assignment
        </Button>
        {viewerEligible && assigneeId !== viewerId ? (
          <Button type="button" variant="ghost" loading={busy === "me"} disabled={busy !== null} onClick={() => void assign(viewerId, "me")}>
            <UserCheck aria-hidden="true" />
            Assign to me
          </Button>
        ) : null}
      </div>
    </form>
  );
}
