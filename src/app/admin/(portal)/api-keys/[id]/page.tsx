import { Activity, ArrowLeft, FileClock, FolderOpen } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { AdminPageHeader, NoAccess } from "@/components/admin/admin-page";
import { formatDateTime } from "@/components/admin/format";
import { Pagination, type SearchParams, withQuery } from "@/components/admin/pagination";
import { Reveal } from "@/components/motion/reveal";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth/session";
import { apiClientOverview } from "@/modules/administration/admin-api.service";
import { apiActivityQuery } from "@/modules/administration/contracts";
import { listRequestLogs, requestSummary } from "@/modules/api-keys/request-log";
import { APPLICATION_STATUSES, STATUS_META } from "@/registration-engine/status";

export const metadata: Metadata = { title: "API partner activity" };

const time = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "Africa/Lagos",
});

/** What a failure code means, in words staff can pass on to the partner. */
const ERROR_HINTS: Record<string, string> = {
  VALIDATION_FAILED: "Some answers or upload fields were missing or invalid (fields listed).",
  INVALID_FILE: "The file was not an accepted PDF, JPG, PNG or WebP, or was damaged.",
  INVALID_UPLOADS: "An upload id in the answers is unknown, expired, already used, or the wrong type.",
  IDEMPOTENCY_KEY_REQUIRED: "Creating a registration needs an Idempotency-Key header.",
  INVALID_IDEMPOTENCY_KEY: "The Idempotency-Key header is not 8 to 255 letters, digits, - _ : or .",
  IDEMPOTENCY_KEY_REUSED: "The same Idempotency-Key was sent with a different body.",
  IDEMPOTENCY_IN_PROGRESS: "A retry arrived while the first attempt was still running.",
  DUPLICATE_EXTERNAL_REFERENCE: "Their externalReference was already used on another registration.",
  VERSION_CONFLICT: "They sent an old version number; re-read the registration and retry.",
  INSUFFICIENT_SCOPE: "The key is missing a scope this endpoint needs.",
  IP_NOT_ALLOWED: "The call came from an address outside the key's IP allowlist.",
  API_KEY_EXPIRED: "The key has expired.",
  API_KEY_REVOKED: "The key was revoked.",
  API_KEY_IN_QUERY: "The key was put in the URL instead of the Authorization header.",
  API_KEY_NOT_ALLOWED: "That endpoint is for staff only.",
  RATE_LIMITED: "Too many requests per minute for this key.",
  PAYLOAD_TOO_LARGE: "The body or file was too large.",
  UNSUPPORTED_MEDIA_TYPE: "Wrong Content-Type (JSON or multipart/form-data expected).",
  MALFORMED_JSON: "The body was not valid JSON.",
  EMPTY_BODY: "The request had no body.",
  NOT_FOUND: "That id does not exist or does not belong to them.",
  STORAGE_UNAVAILABLE: "Our document storage was unavailable.",
  INTERNAL_ERROR: "An error on our side; quote the request id when investigating.",
};

function StatusCode({ status }: { status: number }) {
  return (
    <Badge tone={status >= 500 ? "danger" : status >= 400 ? "warning" : "success"} className="font-mono">
      {status}
    </Badge>
  );
}

const kb = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

async function Partner({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id }, query, admin] = await Promise.all([params, searchParams, requireAdmin()]);
  if (!admin.permissions.has("api_keys.manage")) return <NoAccess what="API partners" />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const parsed = apiActivityQuery.safeParse(query);
  const filters = parsed.success ? parsed.data : apiActivityQuery.parse({});

  const client = await apiClientOverview(id, { withFileNames: admin.permissions.has("documents.read") });
  if (!client) notFound();
  const [summary, activity] = await Promise.all([requestSummary(id), listRequestLogs(id, filters)]);
  const canSeeApplications = admin.permissions.has("registrations.read");
  const path = `/admin/api-keys/${id}`;
  const outcomeLinks = [
    [undefined, "All requests"],
    ["errors", "Failed only"],
    ["success", "Successful only"],
  ] as const;

  return (
    <>
      <Link href="/admin/api-keys" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:text-brand-800">
        <ArrowLeft aria-hidden="true" className="size-4" />
        All API partners
      </Link>
      <AdminPageHeader
        title={client.name}
        description={`${client.contactEmail} · what this partner has called, created and uploaded. Request details are kept for 30 days; request bodies are never stored.`}
        actions={
          canSeeApplications ? (
            <Button asChild variant="outline">
              <Link href={`/admin/applications?partner=${client.id}`}>
                <FolderOpen aria-hidden="true" />
                Their applications
              </Link>
            </Button>
          ) : null
        }
      />

      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Reveal>
          <Card>
            <CardContent className="flex flex-col gap-1">
              <p className="text-sm font-medium text-slate-600">Requests, last {summary.days} days</p>
              <p className="text-3xl font-semibold text-slate-900">{summary.total.toLocaleString("en-GB")}</p>
              <p className="text-sm text-slate-600">
                {summary.failed === 0 ? "None failed" : `${summary.failed.toLocaleString("en-GB")} failed`}
              </p>
            </CardContent>
          </Card>
        </Reveal>
        <Reveal>
          <Card>
            <CardContent className="flex flex-col gap-2">
              <p className="text-sm font-medium text-slate-600">Most common failures</p>
              {summary.topErrors.length === 0 ? (
                <p className="text-sm text-slate-600">No failures recorded.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {summary.topErrors.map((e) => (
                    <li key={e.code} className="flex justify-between gap-3">
                      <span className="font-mono text-xs text-slate-800">{e.code}</span>
                      <span className="text-slate-600">× {e.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </Reveal>
        <Reveal>
          <Card>
            <CardContent className="flex flex-col gap-2">
              <p className="text-sm font-medium text-slate-600">Applications created ({client.applicationTotal})</p>
              {client.applicationTotal === 0 ? (
                <p className="text-sm text-slate-600">None yet. Failed attempts are listed below.</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {APPLICATION_STATUSES.filter((s) => client.applications[s] > 0).map((s) =>
                    canSeeApplications ? (
                      <li key={s}>
                        <Link href={`/admin/applications?partner=${client.id}&status=${s}`} aria-label={`${STATUS_META[s].label}: ${client.applications[s]}`}>
                          <StatusBadge status={s} className="cursor-pointer" />
                          <span className="ml-1 text-sm text-slate-700">{client.applications[s]}</span>
                        </Link>
                      </li>
                    ) : (
                      <li key={s}>
                        <StatusBadge status={s} />
                        <span className="ml-1 text-sm text-slate-700">{client.applications[s]}</span>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </CardContent>
          </Card>
        </Reveal>
      </div>

      <section aria-labelledby="files-heading" className="mb-8">
        <h2 id="files-heading" className="mb-1 text-lg font-semibold text-slate-900">
          Files waiting to be used ({client.stagedTotal})
        </h2>
        <p className="mb-3 text-sm text-slate-600">
          Uploaded by this partner but not yet part of a submitted application. They are deleted automatically when they expire.
        </p>
        {client.stagedFiles.length === 0 ? (
          <EmptyState icon={FileClock} title="No waiting files" description="Every file this partner uploaded is attached to an application, or has expired." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document type</TableHead>
                <TableHead>File</TableHead>
                <TableHead>For application</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead>Expires</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {client.stagedFiles.map((file) => (
                <TableRow key={file.id}>
                  <TableCell className="font-mono text-xs">{file.documentType ?? "—"}</TableCell>
                  <TableCell>
                    {file.filename ? <span className="block max-w-56 truncate text-slate-900">{file.filename}</span> : null}
                    <span className="text-xs text-slate-500">
                      {file.mime.replace("application/", "").replace("image/", "").toUpperCase()} · {kb(file.bytes)}
                    </span>
                  </TableCell>
                  <TableCell>
                    {file.applicationId && file.applicationReference ? (
                      canSeeApplications ? (
                        <Link href={`/admin/applications/${file.applicationId}`} className="font-medium text-brand-700 hover:text-brand-800">
                          {file.applicationReference}
                        </Link>
                      ) : (
                        file.applicationReference
                      )
                    ) : (
                      <span className="text-slate-500">Not linked yet</span>
                    )}
                  </TableCell>
                  <TableCell>{formatDateTime(file.createdAt)}</TableCell>
                  <TableCell>{formatDateTime(file.expiresAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {client.stagedTotal > client.stagedFiles.length ? (
          <p className="mt-2 text-sm text-slate-600">Showing the newest {client.stagedFiles.length}.</p>
        ) : null}
      </section>

      <section aria-labelledby="activity-heading">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="activity-heading" className="text-lg font-semibold text-slate-900">
              Requests
            </h2>
            <p className="text-sm text-slate-600">Newest first, in Lagos time. Quote the request id to the partner when following up.</p>
          </div>
          <nav aria-label="Filter requests" className="flex flex-wrap gap-2">
            {outcomeLinks.map(([value, label]) => (
              <Button key={label} asChild size="sm" variant={filters.outcome === value ? "primary" : "outline"}>
                <Link href={withQuery(path, query, { outcome: value, page: undefined })} aria-current={filters.outcome === value ? "page" : undefined}>
                  {label}
                </Link>
              </Button>
            ))}
          </nav>
        </div>
        {activity.items.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={filters.outcome ? "No matching requests" : "No requests recorded"}
            description="Requests appear here as soon as the partner calls the API with one of its keys."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Request</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>What went wrong</TableHead>
                <TableHead>Request id</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {activity.items.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap text-sm">{time.format(new Date(entry.createdAt))}</TableCell>
                  <TableCell>
                    <span className="font-mono text-xs text-slate-900">
                      <span className="font-semibold">{entry.method}</span> {entry.path}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {entry.keyName ?? "Deleted key"} · {entry.durationMs} ms
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusCode status={entry.status} />
                  </TableCell>
                  <TableCell className="max-w-sm">
                    {entry.errorCode ? (
                      <>
                        <span className="block font-mono text-xs font-semibold text-slate-900">{entry.errorCode}</span>
                        {ERROR_HINTS[entry.errorCode] ? <span className="block text-xs text-slate-600">{ERROR_HINTS[entry.errorCode]}</span> : null}
                        {entry.errorFields.length ? (
                          <span className="mt-1 block break-all font-mono text-xs text-red-700">{entry.errorFields.join(", ")}</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-slate-600">{entry.requestId}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <Pagination meta={activity.meta} path={path} query={query} noun="requests" />
      </section>
    </>
  );
}

export default function ApiPartnerPage(props: PageProps<"/admin/api-keys/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Partner params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
