"use client";

import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

/** Marks all of the customer's notices read. */
export function MarkAllNoticesRead() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function mark() {
    setBusy(true);
    const result = await send("POST", "/api/v1/me/notifications/read", {});
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not update", description: result.message, variant: "error" });
      return;
    }
    router.refresh();
  }
  return (
    <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void mark()}>
      <CheckCheck aria-hidden="true" />
      Mark all read
    </Button>
  );
}
