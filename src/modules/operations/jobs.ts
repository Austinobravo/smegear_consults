import "server-only";

import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";

/**
 * Records each scheduled job's last run (start, finish, success, an error class), so the
 * operations page shows whether the cron jobs are running. Recording never stops the job.
 */

export const JOB_NAMES = { "process-outbox": "Outbox, events and follow-ups (every 5 minutes)", "purge-expired": "Purge expired data (daily)", "cleanup-uploads": "Clean up uploads (daily)" } as const;
export type JobName = keyof typeof JOB_NAMES;

export async function recordJobRun<T>(name: JobName, work: () => Promise<T>): Promise<T> {
  const startedAt = new Date();
  const db = getDb();
  await db.jobRun
    .upsert({ where: { name }, create: { name, lastStartedAt: startedAt, runs: 1 }, update: { lastStartedAt: startedAt, runs: { increment: 1 } } })
    .catch((error: unknown) => log.warn("jobs.record_failed", { name, errorClass: error instanceof Error ? error.name : "unknown" }));
  try {
    const result = await work();
    await finish(name, startedAt, null);
    return result;
  } catch (error) {
    await finish(name, startedAt, error instanceof Error ? error.name : "unknown");
    throw error;
  }
}

async function finish(name: JobName, startedAt: Date, errorClass: string | null) {
  const now = new Date();
  await getDb()
    .jobRun.updateMany({ where: { name }, data: { lastFinishedAt: now, lastOk: errorClass === null, lastError: errorClass, durationMs: now.getTime() - startedAt.getTime() } })
    .catch((error: unknown) => log.warn("jobs.record_failed", { name, errorClass: error instanceof Error ? error.name : "unknown" }));
}
