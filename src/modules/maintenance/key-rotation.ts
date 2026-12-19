import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Cipher, DecryptionError, fieldContext } from "@/lib/crypto/encryption";
import { blindIndex } from "@/lib/crypto/hashing";

/**
 * Key rotation for field-level encryption (run by `npm run crypto:rotate`).
 *
 * Rotating ENCRYPTION_KEY: deploy the new key as ENCRYPTION_KEY with a new ENCRYPTION_KEY_ID, move
 * the old one into ENCRYPTION_KEYS_PREVIOUS, then run this to re-encrypt every stored value under
 * the new key. Once it reports nothing left under an old key, the old key can be removed.
 *
 * Rotating BLIND_INDEX_KEY: deploy the new key, then run with `blindIndexKey` to recompute the
 * NIN/BVN lookup hashes from the decrypted values.
 *
 * Every write is conditional on the value still being the one read, so a row a customer or
 * staff member changed in the meantime is left alone (it was written under the new key anyway).
 * Nothing here returns or logs plaintext; failures are reported by row id only.
 */

/** Every encrypted column: its table and column (as bound into the encryption context). */
export const ENCRYPTED_COLUMNS = [
  { table: "registration_applications", column: "draft_data", sqlColumn: "draftData" },
  { table: "registration_applications", column: "submitted_data", sqlColumn: "submittedData" },
  { table: "business_details", column: "tin", sqlColumn: "tin" },
  { table: "bank_accounts", column: "account_number", sqlColumn: "accountNumber" },
  { table: "persons", column: "date_of_birth", sqlColumn: "dateOfBirth" },
  { table: "persons", column: "nin", sqlColumn: "nin" },
  { table: "persons", column: "bvn", sqlColumn: "bvn" },
  { table: "persons", column: "id_number", sqlColumn: "idNumber" },
  { table: "conversation_messages", column: "body", sqlColumn: "body" },
] as const;

export type ColumnReport = {
  column: string;
  scanned: number;
  /** Values under an old key (re-encrypted, or that would be in a dry run). */
  outdated: number;
  reencrypted: number;
  /** Rows changed by someone else between read and write; already current. */
  skippedChanged: number;
  /** Row ids whose value could not be decrypted with any configured key. */
  failedIds: string[];
};

export type BlindIndexReport = { domain: "nin" | "bvn"; scanned: number; rebuilt: number; failedIds: string[] };

export type RotationOptions = {
  cipher: Cipher;
  /** Report what would change without writing. */
  dryRun?: boolean;
  /** When set, recompute NIN/BVN blind indexes with this (base64) key. */
  blindIndexKey?: string;
  batchSize?: number;
};

type Row = { id: string; value: string };

async function readBatch(db: PrismaClient, table: string, sqlColumn: string, afterId: string, take: number): Promise<Row[]> {
  // Identifiers come from the constant list above, never from input; values are parameters.
  return db.$queryRawUnsafe<Row[]>(
    `SELECT "id", "${sqlColumn}" AS "value" FROM "${table}" WHERE "${sqlColumn}" IS NOT NULL AND "id" > $1 ORDER BY "id" LIMIT $2`,
    afterId,
    take,
  );
}

async function writeIfUnchanged(db: PrismaClient, table: string, sqlColumn: string, id: string, previous: string, next: string) {
  return db.$executeRawUnsafe(
    `UPDATE "${table}" SET "${sqlColumn}" = $1 WHERE "id" = $2 AND "${sqlColumn}" = $3`,
    next,
    id,
    previous,
  );
}

export async function reencryptColumns(db: PrismaClient, { cipher, dryRun = false, batchSize = 200 }: RotationOptions): Promise<ColumnReport[]> {
  const reports: ColumnReport[] = [];
  for (const { table, column, sqlColumn } of ENCRYPTED_COLUMNS) {
    const report: ColumnReport = { column: `${table}.${column}`, scanned: 0, outdated: 0, reencrypted: 0, skippedChanged: 0, failedIds: [] };
    let afterId = "";
    for (;;) {
      const rows = await readBatch(db, table, sqlColumn, afterId, batchSize);
      if (rows.length === 0) break;
      for (const row of rows) {
        report.scanned += 1;
        if (!cipher.needsReencryption(row.value)) continue;
        report.outdated += 1;
        const context = fieldContext(table, column, row.id);
        let next: string;
        try {
          next = cipher.encrypt(cipher.decrypt(row.value, context), context);
        } catch (error) {
          if (!(error instanceof DecryptionError)) throw error;
          report.failedIds.push(row.id);
          continue;
        }
        if (dryRun) continue;
        const changed = await writeIfUnchanged(db, table, sqlColumn, row.id, row.value, next);
        if (changed === 1) report.reencrypted += 1;
        else report.skippedChanged += 1;
      }
      afterId = rows[rows.length - 1]!.id;
    }
    reports.push(report);
  }
  return reports;
}

export async function rebuildBlindIndexes(
  db: PrismaClient,
  { cipher, blindIndexKey, dryRun = false, batchSize = 200 }: RotationOptions & { blindIndexKey: string },
): Promise<BlindIndexReport[]> {
  const reports: BlindIndexReport[] = [];
  for (const domain of ["nin", "bvn"] as const) {
    const indexColumn = domain === "nin" ? "ninIndex" : "bvnIndex";
    const report: BlindIndexReport = { domain, scanned: 0, rebuilt: 0, failedIds: [] };
    let afterId = "";
    for (;;) {
      const rows = await db.$queryRawUnsafe<(Row & { current: string | null })[]>(
        `SELECT "id", "${domain}" AS "value", "${indexColumn}" AS "current" FROM "persons" WHERE "${domain}" IS NOT NULL AND "id" > $1 ORDER BY "id" LIMIT $2`,
        afterId,
        batchSize,
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        report.scanned += 1;
        let next: string;
        try {
          next = blindIndex(blindIndexKey, domain, cipher.decrypt(row.value, fieldContext("persons", domain, row.id)));
        } catch (error) {
          if (!(error instanceof DecryptionError)) throw error;
          report.failedIds.push(row.id);
          continue;
        }
        if (next === row.current) continue;
        if (!dryRun) {
          await db.$executeRawUnsafe(`UPDATE "persons" SET "${indexColumn}" = $1 WHERE "id" = $2 AND "${domain}" = $3`, next, row.id, row.value);
        }
        report.rebuilt += 1;
      }
      afterId = rows[rows.length - 1]!.id;
    }
    reports.push(report);
  }
  return reports;
}
