"use client";

import { MessageSquarePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

/** Adds an internal note; the list itself is rendered on the server. */
export function AddNote({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim()) {
      setError("Write a note first.");
      return;
    }
    setBusy(true);
    const result = await send("POST", `/api/v1/admin/registrations/${applicationId}/notes`, { body: body.trim() });
    setBusy(false);
    if (!result.ok) {
      setError(result.errors[0]?.message ?? result.message);
      return;
    }
    setBody("");
    setError(undefined);
    toast({ title: "Note added", variant: "success" });
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3" noValidate>
      <Field id="new-note" label="New internal note" description="Visible to staff only." error={error}>
        {(control) => <Textarea {...control} rows={3} maxLength={4000} value={body} onChange={(event) => setBody(event.target.value)} />}
      </Field>
      <Button type="submit" variant="outline" loading={busy} className="w-fit">
        <MessageSquarePlus aria-hidden="true" />
        Add note
      </Button>
    </form>
  );
}
