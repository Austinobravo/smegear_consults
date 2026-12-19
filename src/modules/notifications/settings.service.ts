import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";

import {
  CUSTOMER_TOPICS,
  type CustomerTopic,
  findRule,
  NOTIFICATION_RULES,
  type RuleAudience,
  type RuleChannel,
  ruleKey,
  STAFF_TOPICS,
  type StaffTopic,
} from "./rules";

/**
 * Notification settings: the organisation's rules (which events email whom) and each
 * person's optional preferences. Senders ask `ruleAllows` and `wantsEmail`; nothing here
 * sends anything.
 */

type Client = Prisma.TransactionClient | ReturnType<typeof getDb>;

// ─── Rules ───────────────────────────────────────────────────────────────────

export type RuleSet = { allows(event: string, audience: RuleAudience, channel?: RuleChannel): boolean };

/** The rules as they stand, read once per use (a handful of rows). */
export async function loadRules(db: Client = getDb()): Promise<RuleSet> {
  const stored = new Map((await db.notificationRule.findMany({ select: { event: true, audience: true, channel: true, enabled: true } })).map((r) => [ruleKey(r), r.enabled]));
  return {
    allows(event, audience, channel = "EMAIL") {
      const rule = findRule(event, audience, channel);
      // A channel with no rule for the event does not carry it.
      if (!rule && channel !== "EMAIL") return false;
      // Not in the catalogue: an email the rules do not cover is sent as before.
      if (!rule) return true;
      if (rule.locked) return true;
      return stored.get(ruleKey(rule)) ?? rule.defaultEnabled;
    },
  };
}

export async function listRules() {
  const rows = await getDb().notificationRule.findMany({
    select: { event: true, audience: true, channel: true, enabled: true, updatedAt: true, updatedBy: { select: { fullName: true } } },
  });
  const stored = new Map(rows.map((r) => [ruleKey(r), r]));
  return NOTIFICATION_RULES.map((rule) => {
    const row = stored.get(ruleKey(rule));
    return {
      event: rule.event,
      audience: rule.audience,
      channel: rule.channel,
      label: rule.label,
      description: rule.description,
      locked: Boolean(rule.locked),
      defaultEnabled: rule.defaultEnabled,
      enabled: rule.locked ? true : (row?.enabled ?? rule.defaultEnabled),
      changedAt: row && !rule.locked ? row.updatedAt : null,
      changedBy: row && !rule.locked ? (row.updatedBy?.fullName ?? null) : null,
    };
  });
}

export type RuleChange = { event: string; audience: RuleAudience; channel: RuleChannel; enabled: boolean };

/** Applies rule changes. Unknown and locked rules are refused, and nothing is saved. Audited. */
export async function updateRules(
  admin: { adminId: string },
  changes: readonly RuleChange[],
  context: { meta?: RequestMeta; requestId?: string } = {},
): Promise<{ ok: true; changed: number } | { ok: false; reason: "unknown_rule" | "locked_rule"; index: number }> {
  for (const [index, change] of changes.entries()) {
    const rule = findRule(change.event, change.audience, change.channel);
    if (!rule) return { ok: false, reason: "unknown_rule", index };
    if (rule.locked) return { ok: false, reason: "locked_rule", index };
  }
  const db = getDb();
  const rules = await loadRules(db);
  const effective = changes.filter((c) => rules.allows(c.event, c.audience, c.channel) !== c.enabled);
  if (effective.length === 0) return { ok: true, changed: 0 };
  await db.$transaction(async (tx) => {
    for (const change of effective) {
      await tx.notificationRule.upsert({
        where: { event_audience_channel: { event: change.event, audience: change.audience, channel: change.channel } },
        create: { ...change, updatedById: admin.adminId },
        update: { enabled: change.enabled, updatedById: admin.adminId },
      });
    }
    await recordAudit(
      {
        actorType: "ADMIN",
        actorId: admin.adminId,
        action: "notification_rules.updated",
        entityType: "NotificationRule",
        meta: context.meta,
        requestId: context.requestId,
        metadata: { changes: effective.map((c) => ({ rule: ruleKey(c), enabled: c.enabled })) },
      },
      tx,
    );
  });
  return { ok: true, changed: effective.length };
}

// ─── Preferences ─────────────────────────────────────────────────────────────

export type PreferenceOwner = { userId: string } | { adminId: string };

const topicsFor = (owner: PreferenceOwner) => ("userId" in owner ? CUSTOMER_TOPICS : STAFF_TOPICS);

export async function getPreferences(owner: PreferenceOwner) {
  const rows = await getDb().notificationPreference.findMany({ where: { ...owner, channel: "EMAIL" }, select: { topic: true, enabled: true } });
  const stored = new Map(rows.map((r) => [r.topic, r.enabled]));
  return topicsFor(owner).map((t) => ({ topic: t.topic, label: t.label, description: t.description, channel: "EMAIL" as const, enabled: stored.get(t.topic) ?? t.defaultEnabled }));
}

/** Saves the person's own choices. Unknown topics are refused. */
export async function setPreferences(
  owner: PreferenceOwner,
  changes: readonly { topic: string; enabled: boolean }[],
): Promise<{ ok: true } | { ok: false; reason: "unknown_topic"; index: number }> {
  const known = new Set<string>(topicsFor(owner).map((t) => t.topic));
  const unknown = changes.findIndex((c) => !known.has(c.topic));
  if (unknown >= 0) return { ok: false, reason: "unknown_topic", index: unknown };
  const db = getDb();
  await db.$transaction(async (tx) => {
    for (const change of changes) {
      const where =
        "userId" in owner
          ? { userId_topic_channel: { userId: owner.userId, topic: change.topic, channel: "EMAIL" as const } }
          : { adminId_topic_channel: { adminId: owner.adminId, topic: change.topic, channel: "EMAIL" as const } };
      await tx.notificationPreference.upsert({ where, create: { ...owner, topic: change.topic, channel: "EMAIL", enabled: change.enabled }, update: { enabled: change.enabled } });
    }
  });
  return { ok: true };
}

/** Whether a customer wants this optional email. */
export async function customerWantsEmail(userId: string, topic: CustomerTopic, db: Client = getDb()): Promise<boolean> {
  const row = await db.notificationPreference.findUnique({ where: { userId_topic_channel: { userId, topic, channel: "EMAIL" } }, select: { enabled: true } });
  return row?.enabled ?? CUSTOMER_TOPICS.find((t) => t.topic === topic)!.defaultEnabled;
}

/** The staff members (of those given) who want an email copy of this kind of notice. */
export async function staffWantingEmail(adminIds: readonly string[], topic: StaffTopic, db: Client = getDb()): Promise<Set<string>> {
  if (adminIds.length === 0) return new Set();
  const fallback = STAFF_TOPICS.find((t) => t.topic === topic)!.defaultEnabled;
  const rows = await db.notificationPreference.findMany({ where: { adminId: { in: [...adminIds] }, topic, channel: "EMAIL" }, select: { adminId: true, enabled: true } });
  const stored = new Map(rows.map((r) => [r.adminId!, r.enabled]));
  return new Set(adminIds.filter((id) => stored.get(id) ?? fallback));
}

/** Staff who opted in to a topic (used for "every new application", whose default is off). */
export async function staffOptedIn(topic: StaffTopic, db: Client = getDb()): Promise<string[]> {
  const rows = await db.notificationPreference.findMany({ where: { adminId: { not: null }, topic, channel: "EMAIL", enabled: true }, select: { adminId: true } });
  return rows.map((r) => r.adminId!);
}
