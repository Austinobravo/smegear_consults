import "server-only";

import { getDb } from "@/lib/db/client";
import { getServiceBySlug, SERVICE_SLUGS, type ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";

const isSlug = (slug: string): slug is ServiceSlug => (SERVICE_SLUGS as readonly string[]).includes(slug);

function toService(row: { slug: string; code: string; name: string; summary: string; isActive: boolean; displayOrder: number; currentVersion: number }) {
  const entry = isSlug(row.slug) ? getServiceBySlug(row.slug) : undefined;
  return {
    slug: row.slug as ServiceSlug,
    code: row.code,
    name: row.name,
    agency: entry?.agency ?? null,
    summary: row.summary,
    idealFor: entry ? [...entry.idealFor] : [],
    requirements: entry ? entry.requirements.map((g) => ({ title: g.title, items: [...g.items] })) : [],
    isActive: row.isActive,
    displayOrder: row.displayOrder,
    definitionVersion: row.currentVersion,
  };
}

export type ServiceView = ReturnType<typeof toService>;

const serviceSelect = { slug: true, code: true, name: true, summary: true, isActive: true, displayOrder: true, currentVersion: true } as const;

/** Services in display order; inactive ones only when asked (staff). */
export async function listServices({ includeInactive = false } = {}) {
  const rows = await getDb().registrationService.findMany({
    where: includeInactive ? {} : { isActive: true },
    select: serviceSelect,
    orderBy: { displayOrder: "asc" },
  });
  return rows.map(toService);
}

/** One service with its published form definition (the version new applications are filled in against). */
export async function getService(slug: string, { includeInactive = false } = {}) {
  if (!isSlug(slug)) return null;
  const row = await getDb().registrationService.findFirst({
    where: { slug, ...(includeInactive ? {} : { isActive: true }) },
    select: { ...serviceSelect, id: true },
  });
  if (!row) return null;
  const published = await getDb().serviceDefinitionVersion.findUnique({
    where: { serviceId_version: { serviceId: row.id, version: row.currentVersion } },
    select: { definition: true },
  });
  return { ...toService(row), definition: published?.definition ?? getServiceDefinition(slug) };
}

/** Staff: switch a service on or off, or reorder it. */
export async function updateService(slug: string, input: { isActive?: boolean; displayOrder?: number }) {
  if (!isSlug(slug)) return null;
  const existing = await getDb().registrationService.findUnique({ where: { slug }, select: { id: true } });
  if (!existing) return null;
  const row = await getDb().registrationService.update({ where: { slug }, data: input, select: serviceSelect });
  return toService(row);
}
