"use client";

import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

/** Marks one notice (given its id) or every notice read. */
export function MarkNoticesRead({ id, label }: { id?: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function mark() {
    setBusy(true);
    const result = await send<{ marked: number }>("POST", "/api/v1/admin/notifications/read", id ? { ids: [id] } : {});
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not update", description: result.message, variant: "error" });
      return;
    }
    router.refresh();
  }

  return (
    <Button type="button" variant={id ? "ghost" : "outline"} size="sm" loading={busy} onClick={() => void mark()}>
      {id ? null : <CheckCheck aria-hidden="true" />}
      {label}
    </Button>
  );
}
