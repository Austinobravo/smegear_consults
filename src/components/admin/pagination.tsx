import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import type { PageMeta } from "@/lib/api/pagination";

export type SearchParams = Record<string, string | string[] | undefined>;

/** The current query string with some values replaced (undefined removes them). */
export function withQuery(path: string, current: SearchParams, changes: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (key in changes) continue;
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, v);
  }
  for (const [key, value] of Object.entries(changes)) if (value !== undefined && value !== "") params.set(key, value);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function Pagination({ meta, path, query, noun }: { meta: PageMeta; path: string; query: SearchParams; noun: string }) {
  const first = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const last = Math.min(meta.total, meta.page * meta.pageSize);
  const link = "flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-white";
  const disabled = "flex items-center gap-1 rounded-lg px-3 py-1.5 text-slate-400 ring-1 ring-slate-200";
  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <p>
        {meta.total === 0 ? `No ${noun}` : `${first.toLocaleString("en-GB")}–${last.toLocaleString("en-GB")} of ${meta.total.toLocaleString("en-GB")} ${noun}`}
      </p>
      <div className="flex gap-2">
        {meta.page > 1 ? (
          <Link className={link} href={withQuery(path, query, { page: String(meta.page - 1) })}>
            <ChevronLeft aria-hidden="true" className="size-4" /> Previous
          </Link>
        ) : (
          <span className={disabled} aria-disabled="true">
            <ChevronLeft aria-hidden="true" className="size-4" /> Previous
          </span>
        )}
        {meta.page < meta.totalPages ? (
          <Link className={link} href={withQuery(path, query, { page: String(meta.page + 1) })}>
            Next <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        ) : (
          <span className={disabled} aria-disabled="true">
            Next <ChevronRight aria-hidden="true" className="size-4" />
          </span>
        )}
      </div>
    </nav>
  );
}
