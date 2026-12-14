import { Activity, KeyRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { IssueKeyDialog, RevokeKeyButton } from "@/components/admin/api-key-actions";
import { formatDate, formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams } from "@/components/admin/pagination";
import { Reveal } from "@/components/motion/reveal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { listApiClients } from "@/modules/administration/admin-api.service";
import { apiClientsQuery } from "@/modules/administration/contracts";

export const metadata: Metadata = { title: "API keys" };

function keyState(key: { revokedAt: string | null; expiresAt: string | null }) {
  if (key.revokedAt) return <Badge tone="danger">Revoked</Badge>;
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) return <Badge tone="warning">Expired</Badge>;
  return <Badge tone="success">Active</Badge>;
}

async function ApiKeys({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [admin, query] = await Promise.all([requireAdmin(), searchParams]);
  if (!admin.permissions.has("api_keys.manage")) return <NoAccess what="API keys" />;
  const parsed = apiClientsQuery.safeParse(query);
  const result = await listApiClients(parsed.success ? parsed.data : apiClientsQuery.parse({}));

  return (
    <>
      <AdminPageHeader
        title="API keys"
        description="Partners who submit applications through the API. Full keys are shown once when issued; only their first characters are kept for recognition."
        actions={<IssueKeyDialog clients={result.items.map((c) => ({ id: c.id, name: c.name }))} />}
      />
      {result.items.length === 0 ? (
        <EmptyState icon={KeyRound} title="No API partners yet" description="Issue a key to give a partner access to the registration API." />
      ) : (
        <div className="flex flex-col gap-5">
          {result.items.map((client) => (
            <Reveal key={client.id}>
              <Card>
                <CardContent className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900">{client.name}</h2>
                      <p className="text-sm text-slate-600">
                        {client.contactEmail} · since {formatDate(client.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {client.isActive ? null : <Badge tone="danger">Partner disabled</Badge>}
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/admin/api-keys/${client.id}`}>
                          <Activity aria-hidden="true" />
                          Activity, files and applications
                        </Link>
                      </Button>
                    </div>
                  </div>
                  {client.keys.length === 0 ? (
                    <p className="text-sm text-slate-600">No keys issued.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Key</TableHead>
                          <TableHead>Scopes</TableHead>
                          <TableHead>State</TableHead>
                          <TableHead>Last used</TableHead>
                          <TableHead>Requests</TableHead>
                          <TableHead>Expires</TableHead>
                          <TableHead>
                            <span className="sr-only">Actions</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {client.keys.map((key) => (
                          <TableRow key={key.id}>
                            <TableCell>
                              <span className="block font-medium text-slate-900">{key.name}</span>
                              <span className="font-mono text-xs text-slate-500">{key.display}</span>
                            </TableCell>
                            <TableCell>
                              <span className="flex flex-wrap gap-1">
                                {key.scopes.map((scope) => (
                                  <Badge key={scope} tone="info">
                                    {scope.toLowerCase().replace("_", ".")}
                                  </Badge>
                                ))}
                              </span>
                              {key.ipAllowlist.length ? <span className="mt-1 block text-xs text-slate-500">IPs: {key.ipAllowlist.join(", ")}</span> : null}
                            </TableCell>
                            <TableCell>{keyState(key)}</TableCell>
                            <TableCell>{formatDateTime(key.lastUsedAt)}</TableCell>
                            <TableCell>{key.usageCount.toLocaleString("en-GB")}</TableCell>
                            <TableCell>{key.expiresAt ? formatDate(key.expiresAt) : "Never"}</TableCell>
                            <TableCell className="text-right">{key.revokedAt ? null : <RevokeKeyButton keyId={key.id} label={key.name} />}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </Reveal>
          ))}
        </div>
      )}
      <Pagination meta={result.meta} path="/admin/api-keys" query={query} noun="partners" />
    </>
  );
}

export default function ApiKeysPage(props: PageProps<"/admin/api-keys">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ApiKeys searchParams={props.searchParams} />
    </Suspense>
  );
}
