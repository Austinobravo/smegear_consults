import { hash, verify } from "@node-rs/argon2";

/**
 * Argon2id password hashing with the OWASP-recommended baseline
 * (19 MiB memory, 2 iterations, 1 lane). Parameters are encoded in each hash,
 * so raising them later only affects new hashes; `needsRehash` flags old ones
 * for upgrade at the next successful login.
 */

// The library defaults to Argon2id (its Algorithm enum is a const enum, which isolatedModules cannot import).
const PARAMS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, PARAMS);
}

/** Never throws for a malformed stored hash; it simply does not match. */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

export function needsRehash(storedHash: string): boolean {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(storedHash);
  if (!match) return true;
  const [, m, t, p] = match.map(Number);
  return m! < PARAMS.memoryCost || t! < PARAMS.timeCost || p! !== PARAMS.parallelism;
}
