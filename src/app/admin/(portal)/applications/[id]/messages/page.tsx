import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { NoAccess } from "@/components/admin/admin-page";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { openConversation } from "@/modules/conversations/messaging.service";

export const metadata: Metadata = { title: "Messages" };

/** Opens the application's conversation (creating it on first use) for the assignee or staff who see every conversation. */
async function Open({ params }: { params: PageProps<"/admin/applications/[id]/messages">["params"] }) {
  const [{ id }, admin] = await Promise.all([params, requireAdmin()]);
  if (!admin.permissions.has("registrations.read")) return <NoAccess what="communications" />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const result = await openConversation({ adminId: admin.adminId, permissions: admin.permissions }, id);
  if (!result.ok && result.reason === "not_found") notFound();
  if (!result.ok) return <NoAccess what="this conversation (it is assigned to someone else)" />;
  redirect(`/admin/communications/${result.conversationId}`);
}

export default function OpenConversationPage({ params }: PageProps<"/admin/applications/[id]/messages">) {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <Open params={params} />
    </Suspense>
  );
}
