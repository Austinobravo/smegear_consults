"use client";

import { Check, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

type ReviewStatus = "PENDING" | "ACCEPTED" | "REJECTED";

/** Accept or reject one document, with an optional staff-only note. */
export function DocumentReview({ documentId, status, label }: { documentId: string; status: ReviewStatus; label: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<ReviewStatus | null>(null);

  async function review(next: ReviewStatus) {
    setBusy(next);
    const result = await send("PATCH", `/api/v1/admin/documents/${documentId}`, { status: next, ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(null);
    if (!result.ok) {
      toast({ title: "Review not saved", description: result.message, variant: "error" });
      return;
    }
    setNote("");
    toast({ title: next === "PENDING" ? "Review cleared" : `Document ${next === "ACCEPTED" ? "accepted" : "rejected"}`, variant: "success" });
    router.refresh();
  }

  if (status !== "PENDING") {
    return (
      <Button variant="ghost" size="sm" loading={busy === "PENDING"} onClick={() => void review("PENDING")}>
        <RotateCcw aria-hidden="true" />
        Undo review<span className="sr-only"> of {label}</span>
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input aria-label={`Review note for ${label}`} placeholder="Note (staff only)" maxLength={1000} className="h-9 w-44" value={note} onChange={(event) => setNote(event.target.value)} />
      <Button variant="outline" size="sm" loading={busy === "ACCEPTED"} disabled={busy !== null} onClick={() => void review("ACCEPTED")}>
        <Check aria-hidden="true" />
        Accept<span className="sr-only"> {label}</span>
      </Button>
      <Button variant="outline" size="sm" loading={busy === "REJECTED"} disabled={busy !== null} onClick={() => void review("REJECTED")}>
        <X aria-hidden="true" />
        Reject<span className="sr-only"> {label}</span>
      </Button>
    </div>
  );
}
