import { MessageCircleQuestion, Paperclip } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { UnmatchedActions } from "@/components/admin/whatsapp-admin";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { listUnmatched } from "@/modules/whatsapp/admin.service";
import { unmatchedQuery } from "@/modules/whatsapp/contracts";

export const metadata: Metadata = { title: "WhatsApp messages to file" };

async function Unmatched({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("conversations.read_all")) return <NoAccess what="unmatched WhatsApp messages" />;
  const parsed = unmatchedQuery.safeParse({ ...query, pageSize: "25" });
  const filters = parsed.success ? parsed.data : unmatchedQuery.parse({ pageSize: "25" });
  const result = await listUnmatched(filters);
  const canAct = admin.permissions.has("conversations.reply");

  return (
    <>
      <AdminPageHeader
        title="WhatsApp messages to file"
        description={
          <>
            Messages from numbers not connected to an SME GEAR account, or from customers with no submitted application. A number is never proof of who is writing: file a
            message only when its content shows which application it is about.{" "}
            <Link href="/admin/communications" className="font-semibold text-brand-700 underline-offset-2 hover:underline">
              Back to Communications
            </Link>
          </>
        }
      />
      {result.items.length === 0 ? (
        <EmptyState icon={MessageCircleQuestion} title="Nothing to file" description="Every WhatsApp message is filed under an application." />
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((message) => (
            <li key={message.id} className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <span className="font-semibold text-slate-900">{message.profileName ?? "Unknown sender"}</span>
                  <span>{message.from}</span>
                  {message.knownCustomer ? <Badge tone="progress">Connected customer, no submitted application</Badge> : null}
                  <span>{formatDateTime(message.receivedAt.toISOString())}</span>
                </p>
                <p className="mt-2 whitespace-pre-wrap text-slate-900">{message.text || "(No text)"}</p>
                {message.hasFile ? (
                  <p className="mt-1 flex items-center gap-1 text-sm text-slate-600">
                    <Paperclip aria-hidden="true" className="size-4" />
                    With a file (you can open it once filed)
                  </p>
                ) : null}
              </div>
              {canAct ? <UnmatchedActions id={message.id} from={message.from} /> : null}
            </li>
          ))}
        </ul>
      )}
      <Pagination meta={result.meta} path="/admin/communications/whatsapp" query={query} noun="messages" />
    </>
  );
}

export default function UnmatchedWhatsAppPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Unmatched searchParams={searchParams} />
    </Suspense>
  );
}
