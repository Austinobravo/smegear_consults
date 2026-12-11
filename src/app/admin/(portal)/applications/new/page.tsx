import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { NewApplicationForm } from "@/components/admin/new-application-form";
import { Reveal } from "@/components/motion/reveal";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth/session";
import { listServices } from "@/modules/services/services.service";

export const metadata: Metadata = { title: "New application" };

async function NewApplication() {
  const admin = await requireAdmin();
  if (!admin.permissions.has("registrations.create_on_behalf")) return <NoAccess what="creating applications" />;
  const services = (await listServices()).map((s) => ({ slug: s.slug, name: s.name }));
  return (
    <>
      <AdminPageHeader
        title="New application"
        description="Apply on someone's behalf. You fill in the same form as applicants, with the same checks; it is recorded that you created it."
      />
      <Reveal>
        <Card className="max-w-3xl">
          <CardContent>
            <NewApplicationForm services={services} />
          </CardContent>
        </Card>
      </Reveal>
    </>
  );
}

export default function NewApplicationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <NewApplication />
    </Suspense>
  );
}
