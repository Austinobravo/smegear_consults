import { ShieldOff } from "lucide-react";
import type { ReactNode } from "react";

import { Reveal } from "@/components/motion/reveal";
import { Card, CardContent } from "@/components/ui/card";

/** Title row of a staff page: heading, a line of context, and actions on the right. */
export function AdminPageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <Reveal y={16} className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {description ? <div className="mt-1 text-slate-600">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </Reveal>
  );
}

/** Shown in place of a page the staff member's role does not allow. */
export function NoAccess({ what }: { what: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <ShieldOff aria-hidden="true" className="size-10 text-slate-400" />
        <h1 className="text-xl font-bold">You do not have access to {what}</h1>
        <p className="max-w-md text-slate-600">Your role does not include this. If you need it, ask an administrator to change your permissions.</p>
      </CardContent>
    </Card>
  );
}
