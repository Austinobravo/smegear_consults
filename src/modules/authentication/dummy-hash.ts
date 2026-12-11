import "server-only";

import { generateToken, hashPassword } from "@/lib/crypto";

let dummy: Promise<string> | undefined;

/**
 * A real Argon2id hash of a random value. Sign-in verifies against it when the
 * account does not exist, so an unknown email takes as long as a wrong password.
 */
export function getDummyPasswordHash(): Promise<string> {
  dummy ??= hashPassword(generateToken());
  return dummy;
}
