import { z } from "@/lib/zod";

/** `page` (1+) and `pageSize` (1–100), shared by every list endpoint. */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1).meta({ description: "Page number, from 1." }),
  pageSize: z.coerce.number().int().min(1).max(100).default(20).meta({ description: "Items per page, 1 to 100." }),
};

export function sortQuery<const F extends readonly [string, ...string[]]>(fields: F, fallback: F[number]) {
  return z
    .string()
    .regex(new RegExp(`^-?(${fields.join("|")})$`), `Sort by one of: ${fields.join(", ")} (prefix - for descending).`)
    .default(`-${fallback}`)
    .meta({ description: `One of ${fields.join(", ")}; prefix with - for descending.` });
}

export function parseSort(sort: string): { field: string; direction: "asc" | "desc" } {
  return sort.startsWith("-") ? { field: sort.slice(1), direction: "desc" } : { field: sort, direction: "asc" };
}

export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number };

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export const pageArgs = (page: number, pageSize: number) => ({ skip: (page - 1) * pageSize, take: pageSize });
