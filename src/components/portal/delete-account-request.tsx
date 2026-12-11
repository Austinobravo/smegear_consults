"use client";

import { UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

/** Asks us to delete the account, after a confirmation that says what will and will not happen. */
export function DeleteAccountRequest() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    const result = await send<{ reference: string }>("POST", "/api/v1/me/deletion-request");
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast({ title: `Request ${result.data.reference} received`, description: "We have emailed you a confirmation.", variant: "success" });
    router.refresh();
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-fit text-red-700 hover:bg-red-50 hover:text-red-800">
          <UserX aria-hidden="true" />
          Ask us to delete my account
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>Our team handles deletion requests within 30 days and emails you the outcome.</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
          <li>Your sign-in, contact details, drafts and notifications are deleted.</li>
          <li>Applications still in progress must be finished or cancelled first.</li>
          <li>Applications already filed with a government agency are kept only for as long as the law requires.</li>
        </ul>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep my account</Button>
          </DialogClose>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            Send deletion request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
