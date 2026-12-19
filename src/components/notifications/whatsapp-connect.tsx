"use client";

import { Check, Copy, ExternalLink, MessageCircle, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { send } from "@/components/registration/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

type LinkCode = { code: string; message: string; url: string; expiresAt: string };

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * Connects the customer's WhatsApp: we give a one-time code, they send it from the number
 * they want to use. Knowing a number is never enough: only the phone that sends the code
 * is connected, and only to the account that asked for it.
 */
export function WhatsAppConnect({ connected, phone }: { connected: boolean; phone: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<LinkCode | null>(null);
  const [copied, setCopied] = useState(false);

  async function getCode() {
    setBusy(true);
    const result = await send<LinkCode>("POST", "/api/v1/me/whatsapp/link", {});
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not create a code", description: result.message, variant: "error" });
      return;
    }
    setLink(result.data);
    setCopied(false);
  }

  async function disconnect() {
    setBusy(true);
    const result = await send("DELETE", "/api/v1/me/whatsapp");
    setBusy(false);
    if (!result.ok) {
      toast({ title: "Could not disconnect", description: result.message, variant: "error" });
      return;
    }
    toast({ title: "WhatsApp disconnected", description: "We will not message that number again." });
    router.refresh();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (connected) {
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-center gap-2 text-sm text-slate-800">
          <Check aria-hidden="true" className="size-4 text-emerald-700" />
          Connected to <span className="font-semibold">{phone}</span>
        </p>
        <p className="text-sm text-slate-600">Reply STOP on WhatsApp at any time to pause messages, and START to resume.</p>
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="w-fit">
              Disconnect WhatsApp
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Disconnect WhatsApp?</DialogTitle>
              <DialogDescription>We will stop sending updates to {phone}. Your messages stay in your account, and email updates continue.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Keep it
                </Button>
              </DialogClose>
              <Button type="button" variant="destructive" loading={busy} onClick={() => void disconnect()}>
                Disconnect
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  if (!link) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-slate-600">Get updates and reply to our team on WhatsApp. Messages also stay here in your account.</p>
        <Button type="button" size="sm" className="w-fit" loading={busy} onClick={() => void getCode()}>
          <MessageCircle aria-hidden="true" />
          Connect WhatsApp
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <p className="text-sm text-slate-700">Send this message from the WhatsApp number you want to use, before {clock.format(new Date(link.expiresAt))}:</p>
      <p className="rounded-xl bg-slate-100 px-4 py-3 font-mono text-sm text-slate-900">{link.message}</p>
      <div className="flex flex-wrap gap-2">
        <a href={link.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ size: "sm" }), "bg-emerald-700 hover:bg-emerald-800")}>
          <ExternalLink aria-hidden="true" />
          Open WhatsApp
        </a>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy(link.message)}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? "Copied" : "Copy message"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => router.refresh()}>
          <RefreshCw aria-hidden="true" />
          I have sent it
        </Button>
        <Button type="button" variant="ghost" size="sm" loading={busy} onClick={() => void getCode()}>
          New code
        </Button>
      </div>
      <p className="text-xs text-slate-500">We reply on WhatsApp to confirm. Never share this code with anyone.</p>
    </div>
  );
}
