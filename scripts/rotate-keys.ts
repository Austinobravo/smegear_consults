/**
 * Re-encrypts stored personal data under the current ENCRYPTION_KEY, and optionally rebuilds the
 * NIN/BVN blind indexes under the current BLIND_INDEX_KEY.
 *
 *   npm run crypto:rotate -- --dry-run          report only
 *   npm run crypto:rotate                       re-encrypt values still under an old key
 *   npm run crypto:rotate -- --blind-index      also recompute the NIN/BVN lookup hashes
 *
 * See docs/deployment.md, "Rotating secrets". Prints counts and row ids only, never data.
 * Exits with status 1 if any value could not be decrypted (a key is missing from
 * ENCRYPTION_KEYS_PREVIOUS); do not remove an old key until a run reports zero outdated values.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const withBlindIndex = args.has("--blind-index");

  const [{ getCipher }, { getEnv }, { getDb }, { reencryptColumns, rebuildBlindIndexes }] = await Promise.all([
    import("../src/lib/crypto"),
    import("../src/lib/env"),
    import("../src/lib/db/client"),
    import("../src/modules/maintenance/key-rotation"),
  ]);

  const env = getEnv();
  const db = getDb();
  const cipher = getCipher();
  console.log(`${dryRun ? "Dry run: " : ""}re-encrypting under key "${env.ENCRYPTION_KEY_ID}"\n`);

  let failures = 0;
  let outdated = 0;
  for (const r of await reencryptColumns(db, { cipher, dryRun })) {
    failures += r.failedIds.length;
    outdated += r.outdated - r.reencrypted - r.skippedChanged;
    console.log(
      `${r.column.padEnd(42)} scanned ${r.scanned}, under an old key ${r.outdated}, re-encrypted ${r.reencrypted}` +
        (r.skippedChanged ? `, changed meanwhile ${r.skippedChanged}` : "") +
        (r.failedIds.length ? `, FAILED ${r.failedIds.length}: ${r.failedIds.join(", ")}` : ""),
    );
  }

  if (withBlindIndex) {
    console.log("\nRebuilding blind indexes under the current BLIND_INDEX_KEY\n");
    for (const r of await rebuildBlindIndexes(db, { cipher, dryRun, blindIndexKey: env.BLIND_INDEX_KEY })) {
      failures += r.failedIds.length;
      console.log(
        `persons.${r.domain}_index`.padEnd(42) +
          ` scanned ${r.scanned}, ${dryRun ? "would rebuild" : "rebuilt"} ${r.rebuilt}` +
          (r.failedIds.length ? `, FAILED ${r.failedIds.length}: ${r.failedIds.join(", ")}` : ""),
      );
    }
  }

  await db.$disconnect();
  if (failures > 0) {
    console.error(`\n${failures} value(s) could not be decrypted. Add the missing key to ENCRYPTION_KEYS_PREVIOUS and run again.`);
    process.exit(1);
  }
  console.log(
    dryRun
      ? "\nDry run complete. Nothing was changed."
      : outdated === 0
        ? "\nDone. No value is left under an old key; old keys can be removed from ENCRYPTION_KEYS_PREVIOUS."
        : "\nDone.",
  );
}

main().catch((error: unknown) => {
  // Configuration and connection errors only; no row data reaches this point.
  console.error(`\nKey rotation failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
