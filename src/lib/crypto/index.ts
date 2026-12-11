import "server-only";

import { getEnv } from "@/lib/env";

import { generateApiKey, hashApiKeySecret, verifyApiKeySecret } from "./api-keys";
import { type Cipher, createCipher } from "./encryption";
import { type BlindIndexDomain, blindIndex, hashIp, hashOtp, hashToken } from "./hashing";

export { DecryptionError, fieldContext } from "./encryption";
export { generateOtp, generateToken, safeEqualHex } from "./hashing";
export { maskApiKey, parseApiKey } from "./api-keys";
export { hashPassword, needsRehash, verifyPassword } from "./passwords";

let cipher: Cipher | undefined;

/** The application cipher, keyed from ENCRYPTION_KEY (+ ENCRYPTION_KEYS_PREVIOUS for rotation). */
export function getCipher(): Cipher {
  if (!cipher) {
    const env = getEnv();
    cipher = createCipher({ id: env.ENCRYPTION_KEY_ID, key: env.ENCRYPTION_KEY }, env.ENCRYPTION_KEYS_PREVIOUS);
  }
  return cipher;
}

/** Hashing helpers bound to their configured keys, so callers never handle key material. */
export const keyed = {
  blindIndex: (domain: BlindIndexDomain, value: string) => blindIndex(getEnv().BLIND_INDEX_KEY, domain, value),
  hashToken: (token: string) => hashToken(getEnv().TOKEN_PEPPER, token),
  hashOtp: (challengeId: string, code: string) => hashOtp(getEnv().TOKEN_PEPPER, challengeId, code),
  hashIp: (ip: string) => hashIp(getEnv().TOKEN_PEPPER, ip),
  generateApiKey: () => generateApiKey(getEnv().API_KEY_PEPPER),
  hashApiKeySecret: (secret: string) => hashApiKeySecret(getEnv().API_KEY_PEPPER, secret),
  verifyApiKeySecret: (secret: string, storedHash: string) =>
    verifyApiKeySecret(getEnv().API_KEY_PEPPER, secret, storedHash),
};
