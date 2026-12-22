import { ArrowLeft, ExternalLink, Mail, MessageCircle, Phone, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { NoAccess } from "@/components/admin/admin-page";
import { ConversationControls } from "@/components/admin/conversation-controls";
import { formatDateTime } from "@/components/admin/format";
import { AssignmentPanel } from "@/components/admin/review/assignment-panel";
import { MessageThread, type ThreadPage, type ThreadWhatsApp } from "@/components/messages/thread";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { listAssignableStaff } from "@/modules/assignments/assignment.service";
import { markStaffRead, staffConversation, staffThread } from "@/modules/conversations/messaging.service";
import { WAITING_ON_LABELS } from "@/modules/events/waiting-on";
import type { ApplicationStatus } from "@/registration-engine/status";

export const metadata: Metadata = { title: "Conversation" };

const TERMINAL = new Set(["COMPLETED", "REJECTED", "CANCELLED"]);

async function Conversation({ params }: { params: PageProps<"/admin/communications/[id]">["params"] }) {
  const [{ id }, admin] = await Promise.all([params, requireAdmin()]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="communications" />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const actor = { adminId: admin.adminId, permissions: admin.permissions };
  const [conversation, thread] = await Promise.all([staffConversation(actor, id), staffThread(actor, id, { limit: 30 })]);
  if (!conversation || !thread) notFound();
  await markStaffRead(actor, id);
  const canAssign = admin.permissions.has("registrations.assign");
  const staff = canAssign && !TERMINAL.has(conversation.application.status) ? await listAssignableStaff() : null;
  const canReply = admin.permissions.has("conversations.reply");
  const canNote = admin.permissions.has("notes.write");
  const initial = JSON.parse(JSON.stringify(thread)) as ThreadPage;
  const app = conversation.application;
  const wa = conversation.whatsapp;
  const whatsapp: ThreadWhatsApp | null = wa ? { ...wa, windowOpenUntil: wa.windowOpenUntil?.toISOString() ?? null } : null;

  return (
    <div className="flex flex-col gap-5">
      <Link href="/admin/communications" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        All conversations
      </Link>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="thread-title" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 id="thread-title" className="truncate text-2xl font-bold tracking-tight">
                {app.applicant.name}
              </h1>
              <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                <span className="font-mono">{app.reference}</span>
                <span>· {app.serviceName}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {conversation.status === "RESOLVED" ? <Badge tone="success">Resolved</Badge> : null}
              {conversation.status === "OPEN" && conversation.awaiting === "STAFF" ? <Badge tone="warning">Needs reply</Badge> : null}
              {conversation.status === "OPEN" && conversation.awaiting === "CUSTOMER" ? <Badge tone="info">Waiting on applicant</Badge> : null}
            </div>
          </div>
          <MessageThread
            audience="staff"
            initial={initial}
            listUrl={`/api/v1/admin/conversations/${id}/messages`}
            sendUrl={`/api/v1/admin/conversations/${id}/messages`}
            readUrl={`/api/v1/admin/conversations/${id}/read`}
            canReply={canReply && (conversation.canMessageCustomer || canNote)}
            canNote={canNote}
            replyBlockedReason={conversation.channelNote}
            whatsapp={whatsapp}
            canOpenFiles={admin.permissions.has("documents.read")}
            emptyText={conversation.canMessageCustomer ? "No messages yet. Write to the applicant below." : "No notes yet."}
          />
          {!canReply ? <p className="text-sm text-slate-600">You can read this conversation. Replying needs permission to message applicants.</p> : null}
        </section>

        <aside aria-label="Details" className="flex flex-col gap-4">
          <Card>
            <CardContent className="flex flex-col gap-3 text-sm">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <UserRound aria-hidden="true" className="size-4 text-brand-600" />
                Applicant
              </h2>
              <p className="font-medium text-slate-900">{app.applicant.name}</p>
              {app.applicant.email ? (
                <p className="flex items-center gap-2 break-all text-slate-700">
                  <Mail aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
                  {app.applicant.email}
                </p>
              ) : null}
              {app.applicant.phone ? (
                <p className="flex items-center gap-2 text-slate-700">
                  <Phone aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
                  {app.applicant.phone}
                </p>
              ) : null}
              {wa ? (
                <p className="flex items-center gap-2 text-slate-700">
                  <MessageCircle aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
                  {!wa.connected ? "WhatsApp not connected" : wa.optedOut ? `WhatsApp ${wa.phone ?? ""} · turned off` : `WhatsApp ${wa.phone ?? ""}`}
                </p>
              ) : null}
              {!app.applicant.hasAccount ? <p className="text-xs text-slate-500">No SME GEAR account: they cannot read messages here.</p> : null}
              <dl className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
                <div className="col-span-2">
                  <dt className="text-slate-500">Application</dt>
                  <dd className="mt-1 flex flex-wrap items-center gap-2">
                    <StatusBadge status={app.status as ApplicationStatus} />
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-500">Waiting on</dt>
                  <dd className="font-medium text-slate-900">{WAITING_ON_LABELS[app.waitingOn as keyof typeof WAITING_ON_LABELS]}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-500">Last message</dt>
                  <dd className="font-medium text-slate-900">{formatDateTime(conversation.lastMessageAt?.toISOString())}</dd>
                </div>
              </dl>
              <Link href={`/admin/applications/${app.id}`} className="flex w-fit items-center gap-1.5 font-medium text-brand-700 hover:underline">
                <ExternalLink aria-hidden="true" className="size-4" />
                Open the application
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3 text-sm">
              <h2 className="text-base font-bold">Responsibility</h2>
              <p>
                <span className="text-slate-500">Assigned to </span>
                <span className="font-medium text-slate-900">
                  {conversation.assignee ? (conversation.assignee.id === admin.adminId ? "you" : conversation.assignee.fullName) : "nobody"}
                </span>
              </p>
              {staff ? (
                <AssignmentPanel key={conversation.assignee?.id ?? "unassigned"} applicationId={app.id} assigneeId={conversation.assignee?.id ?? null} staff={staff} viewerId={admin.adminId} />
              ) : null}
            </CardContent>
          </Card>

          {canReply ? (
            <Card>
              <CardContent className="flex flex-col gap-3 text-sm">
                <h2 className="text-base font-bold">Conversation</h2>
                <ConversationControls key={`${conversation.status}-${conversation.priority}`} conversationId={id} status={conversation.status} priority={conversation.priority} />
                {conversation.resolvedAt ? <p className="text-xs text-slate-500">Resolved {formatDateTime(conversation.resolvedAt.toISOString())}. A new message from the applicant reopens it.</p> : null}
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

export default function ConversationPage({ params }: PageProps<"/admin/communications/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[36rem]" />}>
      <Conversation params={params} />
    </Suspense>
  );
}
