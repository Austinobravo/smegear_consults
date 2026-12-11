"use client";

import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

type Props = { requestId: string; reference: string; active: number; drafts: number; closed: number };

/** Complete (erase) or decline one deletion request. */
export function PrivacyRequestActions({ requestId, reference, active, drafts, closed }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<"complete" | "decline" | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openDialog(next: "complete" | "decline" | null) {
    setMode(next);
    setText("");
    setError(null);
  }

  async function submit() {
    if (mode === "decline" && text.trim().length < 10) {
      setError("Explain the reason in a sentence; the customer will read it.");
      return;
    }
    setBusy(true);
    const result =
      mode === "complete"
        ? await send<{ erasedDrafts: number; keptApplications: number }>("POST", `/api/v1/admin/privacy-requests/${requestId}/complete`, text.trim() ? { notes: text.trim() } : {})
        : await send("POST", `/api/v1/admin/privacy-requests/${requestId}/decline`, { reason: text.trim() });
    setBusy(false);
    if (!result.ok) {
      setError(result.errors[0]?.message ?? result.message);
      return;
    }
    toast({ title: mode === "complete" ? `${reference}: account deleted` : `${reference} declined`, description: "The customer has been emailed.", variant: "success" });
    openDialog(null);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        size="sm"
        variant="destructive"
        disabled={active > 0}
        title={active > 0 ? "Finish or cancel the applications in progress first" : undefined}
        onClick={() => openDialog("complete")}
        aria-label={`Delete account for ${reference}`}
      >
        <Check aria-hidden="true" />
        Delete account
      </Button>
      <Button size="sm" variant="outline" onClick={() => openDialog("decline")} aria-label={`Decline ${reference}`}>
        <X aria-hidden="true" />
        Decline
      </Button>
      <Dialog open={mode !== null} onOpenChange={(open) => (open ? undefined : openDialog(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mode === "complete" ? `Delete the account for ${reference}?` : `Decline ${reference}?`}</DialogTitle>
            <DialogDescription>
              {mode === "complete"
                ? `The account is anonymised and signed out, ${drafts} draft${drafts === 1 ? "" : "s"} and their files are erased, and ${closed} closed application${closed === 1 ? " is" : "s are"} kept for the legal retention period. This cannot be undone.`
                : "The customer is emailed your reason (long numbers are removed). They can ask again later."}
            </DialogDescription>
          </DialogHeader>
          {error ? <Alert variant="error">{error}</Alert> : null}
          <Field
            id={`privacy-text-${requestId}`}
            label={mode === "complete" ? "Internal note (optional)" : "Reason for the customer"}
            required={mode === "decline"}
          >
            {(control) => <Textarea {...control} rows={3} maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} />}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button variant={mode === "complete" ? "destructive" : "primary"} loading={busy} onClick={() => void submit()}>
              {mode === "complete" ? "Delete account" : "Decline request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
