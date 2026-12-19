"use client";

import { PlugZap, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

/** Queues a failed email or event again. */
export function RetryButton({ url, label }: { url: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    const result = await send("POST", url);
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not retry", description: result.message, variant: "error" });
      return;
    }
    toast({ title: "Queued again", variant: "success" });
    router.refresh();
  }
  return (
    <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void retry()}>
      <RotateCcw aria-hidden="true" />
      Retry<span className="sr-only"> {label}</span>
    </Button>
  );
}

/** Tests the connection and login to the mail server on demand (it takes a few seconds). */
export function MailServerCheck() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  async function check() {
    setBusy(true);
    const response = await send<{ transport: { ok: boolean; mode: "smtp" | "file" | null; error: string | null } }>("GET", "/api/v1/admin/emails/status");
    setBusy(false);
    if (!response.ok) setResult(`Could not check: ${response.message}`);
    else if (response.data.transport.ok)
      setResult(response.data.transport.mode === "file" ? "Not configured: emails are written to files (development only)." : "Connected: the mail server accepted our login.");
    else setResult(`Not connected (${response.data.transport.error ?? "unknown error"}). Emails wait in the queue and are retried.`);
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" loading={busy} onClick={() => void check()}>
        <PlugZap aria-hidden="true" />
        Check the mail server
      </Button>
      <p role="status" className="text-sm text-slate-700">
        {result}
      </p>
    </div>
  );
}
