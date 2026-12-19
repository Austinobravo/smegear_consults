import { ArrowLeft, MessagesSquare } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { Reveal } from "@/components/motion/reveal";
import { PortalHeader } from "@/components/portal/portal-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { imagery } from "@/config/imagery";
import { requireCustomer } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { customerConversations } from "@/modules/conversations/messaging.service";

export const metadata: Metadata = { title: "Messages", robots: { index: false, follow: false } };

const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function MessagesContent() {
  const customer = await requireCustomer("/account/messages");
  const conversations = await customerConversations({ userId: customer.userId });

  return (
    <div className="flex flex-col gap-8">
      <Link href="/account" className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Your account
      </Link>
      <PortalHeader
        eyebrow="Your account"
        title="Messages"
        description={<p>Your conversations with our team, one for each application. We reply here and let you know by email.</p>}
        photo={imagery.account}
      />
      {conversations.length === 0 ? (
        <EmptyState
          icon={MessagesSquare}
          title="No messages yet"
          description="Open one of your applications and choose “Message our team” to ask a question."
          action={
            <Button asChild variant="outline">
              <Link href="/account">See your applications</Link>
            </Button>
          }
        />
      ) : (
        <Reveal as="ul" stagger y={16} className="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
          {conversations.map((c) => (
            <li key={c.applicationId} className={cn("transition-colors hover:bg-slate-50", c.unread > 0 && "bg-brand-50/50")}>
              <Link href={`/account/applications/${c.applicationId}/messages`} className="flex flex-col gap-1.5 p-4 sm:p-5">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cn("text-slate-900", c.unread > 0 ? "font-bold" : "font-semibold")}>{c.serviceName}</span>
                    <span className="font-mono text-xs text-slate-500">{c.reference}</span>
                    {c.unread > 0 ? (
                      <span className="rounded-full bg-accent-500 px-2 py-0.5 text-xs font-bold text-brand-900">
                        {c.unread} new<span className="sr-only"> messages</span>
                      </span>
                    ) : null}
                  </span>
                  <time className="text-xs text-slate-500" dateTime={c.lastMessageAt.toISOString()}>
                    {dateTime.format(c.lastMessageAt)}
                  </time>
                </span>
                <span className="line-clamp-2 text-sm text-slate-700">
                  {c.preview.fromYou ? "You: " : "SME GEAR: "}
                  {c.preview.text}
                </span>
                <StatusBadge status={c.status} className="w-fit" />
              </Link>
            </li>
          ))}
        </Reveal>
      )}
    </div>
  );
}

export default function MessagesPage() {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <MessagesContent />
        </Suspense>
      </Container>
    </div>
  );
}
