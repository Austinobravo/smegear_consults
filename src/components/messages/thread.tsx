"use client";

import { AlertCircle, Download, FileText, Lock, MessageCircle, Paperclip, RotateCcw, Send, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { send } from "@/components/registration/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { cn, formatBytes } from "@/lib/utils";

/**
 * One conversation, for the applicant or for staff. Shows the history oldest to newest,
 * checks for new messages every few seconds while the tab is visible, and sends with a
 * client key, so a retry after a network failure never sends twice.
 */

export type ThreadMessage = {
  id: string;
  channel: string;
  authorType: "CUSTOMER" | "STAFF" | "SYSTEM";
  authorName: string | null;
  internal: boolean;
  body: string;
  deliveryStatus: string | null;
  attachments: { id: string; filename: string; bytes: number; mime: string }[];
  createdAt: string;
};

export type ThreadPage = { messages: ThreadMessage[]; nextCursor: string | null; latestCursor: string | null };

/** Staff only: the applicant's WhatsApp, from the conversation detail. */
export type ThreadWhatsApp = { connected: boolean; optedOut: boolean; phone: string | null; windowOpenUntil: string | null };

type Pending = { key: string; body: string; file: File | null; internal: boolean; whatsapp: boolean; state: "sending" | "failed"; error?: string };

const WA_STATUS: Record<string, string> = {
  QUEUED: "Queued for WhatsApp",
  PROCESSING: "Sending on WhatsApp",
  ACCEPTED: "Sent to WhatsApp",
  SENT: "Sent on WhatsApp",
  DELIVERED: "Delivered on WhatsApp",
  READ: "Read on WhatsApp",
  FAILED: "WhatsApp failed: seen in the portal only",
  REJECTED: "WhatsApp refused: seen in the portal only",
  CANCELLED: "Not sent on WhatsApp",
};

/** Why staff cannot reply on WhatsApp now, or null when they can. */
function whatsappBlocked(wa: ThreadWhatsApp, now: number): string | null {
  if (!wa.connected) return "The applicant has not connected WhatsApp.";
  if (wa.optedOut) return "The applicant turned WhatsApp messages off.";
  if (!wa.windowOpenUntil || Date.parse(wa.windowOpenUntil) <= now)
    return "No WhatsApp message from the applicant in the last 24 hours, so reply here: they get a WhatsApp alert to read it.";
  return null;
}

const POLL_MS = 10_000;
const MAX_LENGTH = 4000;
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

const time = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Oldest first, without duplicates. */
function merge(current: ThreadMessage[], incoming: ThreadMessage[]): ThreadMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt)));
}

export function MessageThread({
  audience,
  initial,
  listUrl,
  sendUrl,
  readUrl,
  canReply,
  canNote = false,
  replyBlockedReason,
  whatsapp = null,
  canOpenFiles = true,
  emptyText,
}: {
  audience: "customer" | "staff";
  initial: ThreadPage;
  listUrl: string;
  sendUrl: string;
  readUrl: string;
  /** False hides the reply box (e.g. staff without conversations.reply). */
  canReply: boolean;
  /** Staff only: may add internal notes. */
  canNote?: boolean;
  /** Staff only: why replies cannot reach the applicant (notes only). */
  replyBlockedReason?: string | null;
  /** Staff only: the applicant's WhatsApp; null hides the option. */
  whatsapp?: ThreadWhatsApp | null;
  /** Staff only: false (no documents.read) lists files without links. */
  canOpenFiles?: boolean;
  emptyText: string;
}) {
  const [messages, setMessages] = useState(() => merge([], initial.messages));
  const [olderCursor, setOlderCursor] = useState(initial.nextCursor);
  const [latestCursor, setLatestCursor] = useState(initial.latestCursor);
  const [pending, setPending] = useState<Pending[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [internal, setInternal] = useState(Boolean(replyBlockedReason) && canNote);
  const [formError, setFormError] = useState<string | null>(null);
  const [viaWhatsApp, setViaWhatsApp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const listRef = useRef<HTMLOListElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const latestRef = useRef(latestCursor);
  useEffect(() => {
    latestRef.current = latestCursor;
  }, [latestCursor]);
  const ids = useId();
  const notesOnly = Boolean(replyBlockedReason);
  const waBlocked = whatsapp ? whatsappBlocked(whatsapp, now) : null;
  const waOffered = audience === "staff" && whatsapp !== null && !notesOnly;

  // The 24-hour window closes on its own: recheck each minute so the option does not stay on.
  useEffect(() => {
    if (!whatsapp?.windowOpenUntil) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [whatsapp?.windowOpenUntil]);

  const scrollToEnd = useCallback(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, []);

  useEffect(scrollToEnd, [scrollToEnd]);

  const markRead = useCallback(() => {
    if (document.visibilityState === "visible") void send("POST", readUrl);
  }, [readUrl]);

  useEffect(markRead, [markRead]);

  // New messages: poll from the latest cursor while the page is visible, and at once when it becomes visible again.
  useEffect(() => {
    let stopped = false;
    async function poll() {
      if (document.visibilityState !== "visible") return;
      const cursor = latestRef.current;
      const result = await send<ThreadPage>("GET", `${listUrl}?limit=50${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`);
      if (stopped) return;
      if (!result.ok) {
        setPollError(true);
        return;
      }
      setPollError(false);
      if (result.data.latestCursor) setLatestCursor(result.data.latestCursor);
      if (result.data.messages.length > 0) {
        const list = listRef.current;
        const atEnd = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
        setMessages((current) => merge(current, result.data.messages));
        markRead();
        if (atEnd) requestAnimationFrame(scrollToEnd);
      }
    }
    const timer = window.setInterval(() => void poll(), POLL_MS);
    const onVisible = () => void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [listUrl, markRead, scrollToEnd]);

  async function loadOlder() {
    if (!olderCursor) return;
    setLoadingOlder(true);
    const result = await send<ThreadPage>("GET", `${listUrl}?limit=30&before=${encodeURIComponent(olderCursor)}`);
    setLoadingOlder(false);
    if (!result.ok) return;
    setMessages((current) => merge(current, result.data.messages));
    setOlderCursor(result.data.nextCursor);
  }

  async function deliver(item: Pending) {
    setPending((list) => list.map((p) => (p.key === item.key ? { ...p, state: "sending", error: undefined } : p)));
    let payload: FormData | Record<string, unknown>;
    if (item.file) {
      const form = new FormData();
      form.set("body", item.body);
      form.set("clientKey", item.key);
      if (audience === "staff") form.set("internal", String(item.internal));
      if (item.whatsapp) form.set("whatsapp", "true");
      form.set("file", item.file);
      payload = form;
    } else {
      payload = {
        body: item.body,
        clientKey: item.key,
        ...(audience === "staff" ? { internal: item.internal } : {}),
        ...(item.whatsapp ? { whatsapp: true } : {}),
      };
    }
    const result = await send<ThreadMessage>("POST", sendUrl, payload);
    if (!result.ok) {
      const error = result.errors[0]?.message ?? result.message;
      setPending((list) => list.map((p) => (p.key === item.key ? { ...p, state: "failed", error } : p)));
      return;
    }
    setPending((list) => list.filter((p) => p.key !== item.key));
    setMessages((current) => merge(current, [result.data]));
    requestAnimationFrame(scrollToEnd);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body && !file) {
      setFormError("Write a message or attach a file.");
      return;
    }
    if (body.length > MAX_LENGTH) {
      setFormError(`Keep messages under ${MAX_LENGTH} characters.`);
      return;
    }
    const asNote = notesOnly ? true : internal;
    const toWhatsApp = waOffered && !asNote && viaWhatsApp && !waBlocked;
    if (toWhatsApp && file && body.length > 1024) {
      setFormError("WhatsApp allows 1024 characters with a file. Shorten the message, or send the file separately.");
      return;
    }
    setFormError(null);
    const item: Pending = { key: newKey(), body, file, internal: asNote, whatsapp: toWhatsApp, state: "sending" };
    setPending((list) => [...list, item]);
    setText("");
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
    requestAnimationFrame(scrollToEnd);
    void deliver(item);
  }

  const mine = (m: ThreadMessage) => (audience === "customer" ? m.authorType === "CUSTOMER" : m.authorType === "STAFF");

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {pollError ? (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-accent-50 px-3 py-2 text-sm text-accent-900">
          <AlertCircle aria-hidden="true" className="size-4" />
          We could not check for new messages. We will keep trying.
        </p>
      ) : null}
      <ol
        ref={listRef}
        aria-label="Messages"
        aria-live="polite"
        className="flex max-h-[60vh] min-h-48 flex-col gap-3 overflow-y-auto rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200 sm:p-4"
      >
        {olderCursor ? (
          <li className="self-center">
            <Button type="button" variant="ghost" size="sm" loading={loadingOlder} onClick={() => void loadOlder()}>
              Show earlier messages
            </Button>
          </li>
        ) : null}
        {messages.length === 0 && pending.length === 0 ? <li className="m-auto max-w-sm text-center text-sm text-slate-600">{emptyText}</li> : null}
        {messages.map((m) => (
          <li key={m.id} className={cn("flex max-w-[85%] flex-col gap-1", mine(m) ? "self-end items-end" : "self-start items-start")}>
            <div
              className={cn(
                "rounded-2xl px-4 py-2.5 text-sm shadow-sm",
                m.internal
                  ? "bg-accent-50 text-accent-950 ring-1 ring-accent-300"
                  : mine(m)
                    ? "bg-brand-700 text-white"
                    : "bg-white text-slate-900 ring-1 ring-slate-200",
              )}
            >
              {m.internal ? (
                <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-accent-800">
                  <Lock aria-hidden="true" className="size-3" />
                  Internal note · not shown to the applicant
                </p>
              ) : null}
              {m.body ? <p className="whitespace-pre-wrap break-words">{m.body}</p> : null}
              {m.attachments.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {m.attachments.map((a) => (
                    <li key={a.id}>
                      {canOpenFiles ? (
                        <a
                          href={`/api/v1/message-attachments/${a.id}/download`}
                          rel="noopener"
                          className={cn(
                            "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium underline-offset-2 hover:underline",
                            mine(m) && !m.internal ? "bg-white/15 text-white" : "bg-slate-100 text-brand-800",
                          )}
                        >
                          <FileText aria-hidden="true" className="size-4 shrink-0" />
                          <span className="truncate">{a.filename}</span>
                          <span className="shrink-0 opacity-80">{formatBytes(a.bytes)}</span>
                          <Download aria-hidden="true" className="size-3.5 shrink-0" />
                        </a>
                      ) : (
                        <span className={cn("flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs", mine(m) && !m.internal ? "bg-white/15 text-white" : "bg-slate-100 text-slate-700")}>
                          <FileText aria-hidden="true" className="size-4 shrink-0" />
                          <span className="truncate">{a.filename}</span>
                          <span className="shrink-0 opacity-80">Opening files needs document access</span>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <p className="px-1 text-xs text-slate-500">
              {mine(m) && audience === "customer" ? "You" : (m.authorName ?? (m.authorType === "SYSTEM" ? "SME GEAR" : "Applicant"))}
              {" · "}
              <time dateTime={m.createdAt}>{time.format(new Date(m.createdAt))}</time>
              {m.channel === "WHATSAPP" ? (
                <>
                  {" · "}
                  <span className={cn("inline-flex items-center gap-1", m.deliveryStatus && ["FAILED", "REJECTED", "CANCELLED"].includes(m.deliveryStatus) ? "text-red-700" : "text-emerald-800")}>
                    <MessageCircle aria-hidden="true" className="size-3" />
                    {m.deliveryStatus && audience === "staff" ? (WA_STATUS[m.deliveryStatus] ?? "WhatsApp") : "via WhatsApp"}
                  </span>
                </>
              ) : null}
            </p>
          </li>
        ))}
        {pending.map((p) => (
          <li key={p.key} className="flex max-w-[85%] flex-col items-end gap-1 self-end">
            <div className={cn("rounded-2xl px-4 py-2.5 text-sm", p.internal ? "bg-accent-50 ring-1 ring-accent-300" : "bg-brand-700/70 text-white", p.state === "failed" && "ring-2 ring-red-400")}>
              {p.body ? <p className="whitespace-pre-wrap break-words">{p.body}</p> : null}
              {p.file ? (
                <p className="mt-1 flex items-center gap-1 text-xs">
                  <Paperclip aria-hidden="true" className="size-3" />
                  {p.file.name}
                </p>
              ) : null}
            </div>
            {p.state === "sending" ? (
              <p className="px-1 text-xs text-slate-500">{p.whatsapp ? "Sending… (and on WhatsApp)" : "Sending…"}</p>
            ) : (
              <div className="flex items-center gap-2 px-1 text-xs text-red-700">
                <span role="alert">Not sent: {p.error}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => void deliver(p)}>
                  <RotateCcw aria-hidden="true" />
                  Retry
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPending((list) => list.filter((x) => x.key !== p.key))}>
                  Discard
                </Button>
              </div>
            )}
          </li>
        ))}
      </ol>

      {canReply ? (
        <form onSubmit={submit} className="flex flex-col gap-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200" aria-label={audience === "staff" ? "Reply or add a note" : "Send a message"}>
          {notesOnly ? <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{replyBlockedReason}</p> : null}
          <label htmlFor={`${ids}-text`} className="sr-only">
            {internal || notesOnly ? "Internal note" : "Message"}
          </label>
          <Textarea
            id={`${ids}-text`}
            rows={3}
            value={text}
            maxLength={MAX_LENGTH}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
            }}
            placeholder={internal || notesOnly ? "Write a note for your colleagues…" : audience === "staff" ? "Write to the applicant…" : "Write your message…"}
            aria-invalid={formError ? true : undefined}
            aria-describedby={formError ? `${ids}-error` : undefined}
            className={cn(internal || notesOnly ? "bg-accent-50" : undefined)}
          />
          {formError ? (
            <p id={`${ids}-error`} className="text-sm text-red-700">
              {formError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileRef}
                id={`${ids}-file`}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <label htmlFor={`${ids}-file`} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-within:outline-2">
                <Paperclip aria-hidden="true" className="size-4" />
                Attach a file
              </label>
              {file ? (
                <span className="flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pr-1 pl-2.5 text-xs text-slate-700">
                  {file.name}
                  <button
                    type="button"
                    className="rounded-full p-1 hover:bg-slate-200"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => {
                      setFile(null);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                </span>
              ) : null}
              {audience === "staff" && canNote && !notesOnly ? (
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="size-4 accent-amber-600" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                  Internal note
                </label>
              ) : null}
              {waOffered && !internal ? (
                <label className="flex items-center gap-2 text-sm text-slate-700" title={waBlocked ?? undefined}>
                  <input
                    type="checkbox"
                    className="size-4 accent-emerald-600"
                    checked={viaWhatsApp && !waBlocked}
                    disabled={Boolean(waBlocked)}
                    aria-describedby={`${ids}-wa`}
                    onChange={(e) => setViaWhatsApp(e.target.checked)}
                  />
                  <MessageCircle aria-hidden="true" className="size-4 text-emerald-700" />
                  Also send on WhatsApp
                </label>
              ) : null}
            </div>
            <Button type="submit" size="sm" variant={internal || notesOnly ? "accent" : "primary"}>
              <Send aria-hidden="true" />
              {internal || notesOnly ? "Add note" : "Send"}
            </Button>
          </div>
          {waOffered && !internal && whatsapp ? (
            <p id={`${ids}-wa`} className="text-xs text-slate-600">
              {waBlocked ?? `WhatsApp ${whatsapp.phone ?? ""} is open until ${time.format(new Date(whatsapp.windowOpenUntil ?? now))}. The reply also stays here in the portal.`}
            </p>
          ) : null}
          <p className="text-xs text-slate-500">PDF, JPEG, PNG or WebP. Press Ctrl+Enter to send.</p>
        </form>
      ) : null}
    </div>
  );
}
