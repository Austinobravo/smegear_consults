import { createHash, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createCipher, fieldContext } from "@/lib/crypto/encryption";
import { blindIndex } from "@/lib/crypto/hashing";
import { ENCRYPTED_COLUMNS, rebuildBlindIndexes, reencryptColumns } from "@/modules/maintenance/key-rotation";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { createDraft, saveDraft, submitApplication } from "@/modules/registrations/applications.service";
import type { ServiceSlug } from "@/registration-engine/catalogue";

import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();

const OLD = { id: "k1", key: process.env.ENCRYPTION_KEY! };
const NEW = { id: "k2", key: randomBytes(32).toString("base64") };

async function applicant(): Promise<RegistrationActor> {
  const user = await t.prisma.user.create({
    data: { email: uniqueEmail("rotation"), passwordHash: "not-a-real-hash", fullName: "Rotation Test", emailVerifiedAt: new Date() },
  });
  return { type: "USER", id: user.id };
}

async function draft(slug: ServiceSlug, submit: boolean) {
  const actor = await applicant();
  const { values, uploads } = registrationFixture(slug);
  await t.prisma.upload.createMany({
    data: uploads.map((u) => ({
      id: u.id,
      cloudinaryPublicId: `test/${u.id}`,
      resourceType: u.mime.startsWith("image/") ? ("IMAGE" as const) : ("RAW" as const),
      format: u.mime.split("/")[1]!,
      bytes: 1024,
      sha256: createHash("sha256").update(u.id).digest("hex"),
      detectedMime: u.mime,
      originalFilename: "file",
      status: "STAGED" as const,
      ownerUserId: actor.type === "USER" ? actor.id : null,
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
  });
  const created = await createDraft(actor, { serviceSlug: slug, meta: uniqueMeta() });
  if (!created.ok) throw new Error(created.reason);
  const saved = await saveDraft(actor, { applicationId: created.applicationId, version: created.version, values });
  if (!saved.ok) throw new Error(saved.reason);
  if (submit) {
    const result = await submitApplication(actor, { applicationId: created.applicationId, version: saved.version, meta: uniqueMeta() });
    if (!result.ok) throw new Error(`submit failed: ${result.reason}`);
  }
}

/** Every encrypted value currently stored, keyed by "table.column:id". */
async function stored(): Promise<Map<string, string>> {
  const all = new Map<string, string>();
  for (const { table, column, sqlColumn } of ENCRYPTED_COLUMNS) {
    const rows = await t.prisma.$queryRawUnsafe<{ id: string; value: string }[]>(
      `SELECT "id", "${sqlColumn}" AS "value" FROM "${table}" WHERE "${sqlColumn}" IS NOT NULL`,
    );
    for (const row of rows) all.set(fieldContext(table, column, row.id), row.value);
  }
  return all;
}

describe("encryption key rotation", () => {
  it("re-encrypts every stored value under the new key, keeps the data, and is safe to rerun", async () => {
    await draft("scuml", true);
    await draft("cac-company", true);
    await draft("cac-business-name", false);

    const before = await stored();
    const columnsWithData = new Set([...before.keys()].map((k) => k.split(":")[0]));
    // The fixtures cover drafts, submitted answers, TIN, bank account and identity numbers.
    for (const column of ["registration_applications.draft_data", "registration_applications.submitted_data", "business_details.tin", "bank_accounts.account_number"]) {
      expect(columnsWithData, column).toContain(column);
    }
    expect([...before.values()].every((v) => v.startsWith("v1.k1."))).toBe(true);
    const oldOnly = createCipher(OLD);
    const plaintext = new Map([...before].map(([context, value]) => [context, oldOnly.decrypt(value, context)]));

    const rotating = createCipher(NEW, [OLD]);

    const dry = await reencryptColumns(t.prisma, { cipher: rotating, dryRun: true, batchSize: 3 });
    expect(dry.reduce((n, r) => n + r.outdated, 0)).toBe(before.size);
    expect(dry.reduce((n, r) => n + r.reencrypted, 0)).toBe(0);
    expect(await stored()).toEqual(before);

    const run = await reencryptColumns(t.prisma, { cipher: rotating, batchSize: 3 });
    expect(run.reduce((n, r) => n + r.reencrypted, 0)).toBe(before.size);
    expect(run.flatMap((r) => r.failedIds)).toEqual([]);

    // Readable with the new key alone, so the old one can be retired; contents unchanged.
    const after = await stored();
    const newOnly = createCipher(NEW);
    expect(after.size).toBe(before.size);
    for (const [context, value] of after) {
      expect(value.startsWith("v1.k2.")).toBe(true);
      expect(newOnly.decrypt(value, context)).toBe(plaintext.get(context));
    }

    const again = await reencryptColumns(t.prisma, { cipher: rotating });
    expect(again.reduce((n, r) => n + r.outdated, 0)).toBe(0);
  });

  it("rebuilds NIN and BVN lookup hashes under a new blind-index key", async () => {
    const cipher = createCipher(NEW, [OLD]);
    const newBlindKey = randomBytes(32).toString("base64");
    const people = await t.prisma.person.findMany({ where: { OR: [{ nin: { not: null } }, { bvn: { not: null } }] } });
    expect(people.length).toBeGreaterThan(0);

    const reports = await rebuildBlindIndexes(t.prisma, { cipher, blindIndexKey: newBlindKey });
    expect(reports.flatMap((r) => r.failedIds)).toEqual([]);
    expect(reports.reduce((n, r) => n + r.rebuilt, 0)).toBeGreaterThan(0);

    for (const person of await t.prisma.person.findMany({ where: { id: { in: people.map((p) => p.id) } } })) {
      if (person.nin) expect(person.ninIndex).toBe(blindIndex(newBlindKey, "nin", cipher.decrypt(person.nin, fieldContext("persons", "nin", person.id))));
      if (person.bvn) expect(person.bvnIndex).toBe(blindIndex(newBlindKey, "bvn", cipher.decrypt(person.bvn, fieldContext("persons", "bvn", person.id))));
    }
    const rerun = await rebuildBlindIndexes(t.prisma, { cipher, blindIndexKey: newBlindKey });
    expect(rerun.reduce((n, r) => n + r.rebuilt, 0)).toBe(0);
  });

  it("reports values no configured key can open by row id, and carries on", async () => {
    const lost = createCipher({ id: "k0", key: randomBytes(32).toString("base64") });
    const account = await t.prisma.bankAccount.findFirstOrThrow();
    await t.prisma.bankAccount.update({
      where: { id: account.id },
      data: { accountNumber: lost.encrypt("0123456789", fieldContext("bank_accounts", "account_number", account.id)) },
    });

    const reports = await reencryptColumns(t.prisma, { cipher: createCipher(NEW, [OLD]) });
    const bank = reports.find((r) => r.column === "bank_accounts.account_number")!;
    expect(bank.failedIds).toEqual([account.id]);
    expect(bank.reencrypted).toBe(0);
    // Left untouched for a later run with the missing key.
    expect((await t.prisma.bankAccount.findUniqueOrThrow({ where: { id: account.id } })).accountNumber.startsWith("v1.k0.")).toBe(true);
  });
});
