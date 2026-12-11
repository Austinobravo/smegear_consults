/**
 * Account lockout after repeated failures, with exponential backoff:
 * 5 failures lock for 1 minute, then each further failure doubles it, up to 1 hour.
 * The counter resets on a successful sign-in.
 */

export const LOCKOUT_THRESHOLD = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 60 * 60_000;

export function lockUntilAfterFailure(failedCount: number, now = new Date()): Date | null {
  if (failedCount < LOCKOUT_THRESHOLD) return null;
  const ms = Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (failedCount - LOCKOUT_THRESHOLD));
  return new Date(now.getTime() + ms);
}

export function isLocked(lockedUntil: Date | null | undefined, now = new Date()): boolean {
  return Boolean(lockedUntil && lockedUntil.getTime() > now.getTime());
}
