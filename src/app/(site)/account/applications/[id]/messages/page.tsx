import { ArrowLeft, Clock, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Container } from "@/components/marketing/section";
import { MessageThread, type ThreadPage } from "@/components/messages/thread";
import { Alert } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/states";
import { requireCustomer } from "@/lib/auth/session";
import { customerThread, markCustomerRead } from "@/modules/conversations/messaging.service";

export const metadata: Metadata = { title: "Messages", robots: { index: false, follow: false } };

async function ThreadContent({ params }: { params: PageProps<"/account/applications/[id]/messages">["params"] }) {
  const { id } = await params;
  const customer = await requireCustomer(`/account/applications/${id}/messages`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const thread = await customerThread({ userId: customer.userId }, id, { limit: 30 });
  if (!thread) notFound();
  await markCustomerRead({ userId: customer.userId }, id);
  const { application } = thread;
  const initial = JSON.parse(JSON.stringify({ messages: thread.messages, nextCursor: thread.nextCursor, latestCursor: thread.latestCursor })) as ThreadPage;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <Link href={`/account/applications/${id}`} className="flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to the application
      </Link>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">{application.serviceName}</p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Messages about <span className="font-mono">{application.reference}</span>
        </h1>
        <StatusBadge status={application.status} className="w-fit" />
      </div>

      {application.status === "DRAFT" ? (
        <Alert variant="info" title="Submit your application first">
          Messages open once you submit, so the team handling it can reply. For questions before then, use our contact page.
        </Alert>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
            <span className="flex items-center gap-1.5">
              <Clock aria-hidden="true" className="size-4 text-slate-400" />
              We reply here and tell you by email.
            </span>
            <span className="flex items-center gap-1.5">
              <Lock aria-hidden="true" className="size-4 text-slate-400" />
              Never send passwords or one-time codes.
            </span>
          </p>
          <MessageThread
            audience="customer"
            initial={initial}
            listUrl={`/api/v1/registrations/${id}/messages`}
            sendUrl={`/api/v1/registrations/${id}/messages`}
            readUrl={`/api/v1/registrations/${id}/messages/read`}
            canReply
            emptyText="No messages yet. Ask us anything about this application below."
          />
        </>
      )}
    </div>
  );
}

export default function ApplicationMessagesPage({ params }: PageProps<"/account/applications/[id]/messages">) {
  return (
    <div className="bg-slate-50">
      <Container className="py-10 sm:py-14">
        <Suspense fallback={<Skeleton className="h-96" />}>
          <ThreadContent params={params} />
        </Suspense>
      </Container>
    </div>
  );
}
