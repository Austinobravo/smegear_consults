import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Field-level encryption with AES-256-GCM.
 *
 * Envelope: `v1.<keyId>.<iv>.<ciphertext>.<tag>` (base64url parts). The key id
 * lets old ciphertexts decrypt after rotation. Every call takes a `context`
 * (for example `persons.nin:<personId>`) that is bound in as additional
 * authenticated data: a ciphertext copied into another column or row fails to
 * decrypt instead of silently revealing someone else's data.
 *
 * Errors never include plaintext, ciphertext or key material.
 */

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type EncryptionKey = { id: string; key: string };

export class DecryptionError extends Error {
  constructor(reason: string) {
    super(`Could not decrypt value: ${reason}`);
    this.name = "DecryptionError";
  }
}

function decodeKey({ id, key }: EncryptionKey): Buffer {
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32) throw new Error(`Encryption key "${id}" must be 32 bytes`);
  if (!/^[a-z0-9-]{1,32}$/i.test(id))
    throw new Error("Encryption key ids may contain only letters, digits and hyphens");
  return bytes;
}

export type Cipher = {
  encrypt(plaintext: string, context: string): string;
  decrypt(envelope: string, context: string): string;
  /** True when the value was encrypted under a key other than the current one. */
  needsReencryption(envelope: string): boolean;
};

export function createCipher(current: EncryptionKey, previous: readonly EncryptionKey[] = []): Cipher {
  const keys = new Map<string, Buffer>();
  for (const entry of [...previous, current]) {
    if (keys.has(entry.id) && entry.id !== current.id) throw new Error(`Duplicate encryption key id "${entry.id}"`);
    keys.set(entry.id, decodeKey(entry));
  }
  const currentKey = keys.get(current.id)!;

  function requireContext(context: string) {
    if (!context) throw new Error("An encryption context is required");
  }

  return {
    encrypt(plaintext, context) {
      requireContext(context);
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, currentKey, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(context, "utf8"));
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [
        VERSION,
        current.id,
        iv.toString("base64url"),
        ciphertext.toString("base64url"),
        tag.toString("base64url"),
      ].join(".");
    },

    decrypt(envelope, context) {
      requireContext(context);
      const parts = envelope.split(".");
      if (parts.length !== 5 || parts[0] !== VERSION) throw new DecryptionError("unrecognised format");
      const [, keyId, ivPart, dataPart, tagPart] = parts as [string, string, string, string, string];
      const key = keys.get(keyId);
      if (!key) throw new DecryptionError(`unknown key id "${keyId}"`);
      const iv = Buffer.from(ivPart, "base64url");
      const tag = Buffer.from(tagPart, "base64url");
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new DecryptionError("malformed envelope");
      try {
        const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(context, "utf8"));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
      } catch {
        throw new DecryptionError("authentication failed");
      }
    },

    needsReencryption(envelope) {
      return envelope.split(".")[1] !== current.id;
    },
  };
}

/** Builds the additional-authenticated-data string for a column of a row. */
export function fieldContext(table: string, column: string, rowId: string): string {
  return `${table}.${column}:${rowId}`;
}
