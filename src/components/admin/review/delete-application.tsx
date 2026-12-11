"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

/** Soft-deletes the application after confirmation (registrations.delete). */
export function DeleteApplication({ applicationId, reference }: { applicationId: string; reference: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    const result = await send("DELETE", `/api/v1/registrations/${applicationId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast({ title: `${reference} deleted`, variant: "success" });
    router.push("/admin/applications");
    router.refresh();
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" className="text-red-700 hover:bg-red-50 hover:text-red-800">
          <Trash2 aria-hidden="true" />
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {reference}?</DialogTitle>
          <DialogDescription>
            It disappears for the applicant and from every list. Its records and files are kept for audit and retention, and the deletion is logged.
          </DialogDescription>
        </DialogHeader>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep it</Button>
          </DialogClose>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            Delete application
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
