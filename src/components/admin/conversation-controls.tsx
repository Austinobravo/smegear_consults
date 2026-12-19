"use client";

import { CheckCircle2, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

const PRIORITIES = [
  ["LOW", "Low"],
  ["NORMAL", "Normal"],
  ["HIGH", "High"],
  ["URGENT", "Urgent"],
] as const;

type Priority = (typeof PRIORITIES)[number][0];

/** Resolve or reopen a conversation, and set its priority. */
export function ConversationControls({ conversationId, status, priority }: { conversationId: string; status: "OPEN" | "RESOLVED"; priority: Priority }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function update(change: { status?: "OPEN" | "RESOLVED"; priority?: Priority }) {
    setBusy(true);
    const result = await send("PATCH", `/api/v1/admin/conversations/${conversationId}`, change);
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not update", description: result.message, variant: "error" });
      return;
    }
    if (change.status) toast({ title: change.status === "RESOLVED" ? "Marked resolved" : "Reopened", variant: "success" });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-priority`} className="text-sm font-medium text-slate-700">
          Priority
        </label>
        <Select id={`${id}-priority`} value={priority} disabled={busy} onChange={(e) => void update({ priority: e.target.value as Priority })}>
          {PRIORITIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      {status === "OPEN" ? (
        <Button type="button" variant="outline" loading={busy} onClick={() => void update({ status: "RESOLVED" })}>
          <CheckCircle2 aria-hidden="true" />
          Mark resolved
        </Button>
      ) : (
        <Button type="button" variant="outline" loading={busy} onClick={() => void update({ status: "OPEN" })}>
          <RotateCcw aria-hidden="true" />
          Reopen
        </Button>
      )}
    </div>
  );
}
