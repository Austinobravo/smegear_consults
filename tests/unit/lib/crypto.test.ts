import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { generateApiKey, hashApiKeySecret, maskApiKey, parseApiKey, verifyApiKeySecret } from "@/lib/crypto/api-keys";
import { createCipher, DecryptionError, fieldContext } from "@/lib/crypto/encryption";
import {
  blindIndex,
  generateOtp,
  generateToken,
  hashIp,
  hashOtp,
  hashToken,
  normalizeIdentityNumber,
  safeEqualHex,
} from "@/lib/crypto/hashing";
import { hashPassword, needsRehash, verifyPassword } from "@/lib/crypto/passwords";

const key = () => randomBytes(32).toString("base64");

describe("field encryption", () => {
  const current = { id: "k2", key: key() };
  const cipher = createCipher(current);
  const context = fieldContext("persons", "nin", "person-1");

  it("round-trips and never reuses an IV", () => {
    const a = cipher.encrypt("12345678901", context);
    const b = cipher.encrypt("12345678901", context);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\.k2\./);
    expect(a).not.toContain("12345678901");
    expect(cipher.decrypt(a, context)).toBe("12345678901");
    expect(cipher.decrypt(cipher.encrypt("", context), context)).toBe("");
    expect(cipher.decrypt(cipher.encrypt("Àdébáyọ̀ ✓", context), context)).toBe("Àdébáyọ̀ ✓");
  });

  it("refuses a ciphertext moved to another row or column", () => {
    const envelope = cipher.encrypt("12345678901", context);
    expect(() => cipher.decrypt(envelope, fieldContext("persons", "nin", "person-2"))).toThrow(DecryptionError);
    expect(() => cipher.decrypt(envelope, fieldContext("persons", "bvn", "person-1"))).toThrow(DecryptionError);
  });

  it("detects tampering without revealing the value", () => {
    const parts = cipher.encrypt("12345678901", context).split(".");
    const data = Buffer.from(parts[3]!, "base64url");
    data[0]! ^= 1;
    parts[3] = data.toString("base64url");
    const tampered = parts.join(".");
    expect(() => cipher.decrypt(tampered, context)).toThrow(/authentication failed/);
    try {
      cipher.decrypt(tampered, context);
    } catch (error) {
      expect((error as Error).message).not.toContain("12345678901");
    }
  });

  it("rejects malformed envelopes and empty contexts", () => {
    expect(() => cipher.decrypt("not-an-envelope", context)).toThrow(/unrecognised format/);
    expect(() => cipher.decrypt("v1.k2.a.b.c", context)).toThrow(/malformed/);
    expect(() => cipher.encrypt("x", "")).toThrow(/context is required/);
  });

  it("decrypts values from rotated keys and flags them for re-encryption", () => {
    const old = { id: "k1", key: key() };
    const legacy = createCipher(old).encrypt("secret", context);
    const rotated = createCipher(current, [old]);
    expect(rotated.decrypt(legacy, context)).toBe("secret");
    expect(rotated.needsReencryption(legacy)).toBe(true);
    expect(rotated.needsReencryption(rotated.encrypt("secret", context))).toBe(false);
    expect(() => cipher.decrypt(legacy, context)).toThrow(/unknown key id "k1"/);
  });

  it("rejects keys of the wrong length", () => {
    expect(() => createCipher({ id: "k1", key: randomBytes(16).toString("base64") })).toThrow(/32 bytes/);
  });
});

describe("keyed hashing", () => {
  const indexKey = key();
  const pepper = key();

  it("blind-indexes identity numbers deterministically, ignoring formatting", () => {
    expect(normalizeIdentityNumber(" 123-456 789 01 ")).toBe("12345678901");
    const a = blindIndex(indexKey, "nin", "12345678901");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(blindIndex(indexKey, "nin", "123 4567 8901")).toBe(a);
    expect(blindIndex(indexKey, "bvn", "12345678901")).not.toBe(a);
    expect(blindIndex(key(), "nin", "12345678901")).not.toBe(a);
    expect(() => blindIndex(indexKey, "nin", "---")).toThrow();
  });

  it("generates high-entropy tokens and hashes them per purpose", () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(token);
    expect(hashToken(pepper, token)).toBe(hashToken(pepper, token));
    expect(hashToken(pepper, token)).not.toBe(hashIp(pepper, token));
  });

  it("generates zero-padded OTPs bound to their challenge", () => {
    for (let i = 0; i < 200; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
    expect(hashOtp(pepper, "challenge-a", "123456")).not.toBe(hashOtp(pepper, "challenge-b", "123456"));
  });

  it("normalises IPs before hashing", () => {
    expect(hashIp(pepper, " 2001:DB8::1 ")).toBe(hashIp(pepper, "2001:db8::1"));
  });

  it("compares digests in constant time and rejects mismatched lengths", () => {
    const digest = hashToken(pepper, "a");
    expect(safeEqualHex(digest, digest)).toBe(true);
    expect(safeEqualHex(digest, hashToken(pepper, "b"))).toBe(false);
    expect(safeEqualHex(digest, digest.slice(0, 10))).toBe(false);
    expect(safeEqualHex("", "")).toBe(false);
  });
});

describe("API keys", () => {
  const pepper = key();

  it("generates keys that parse back and verify, storing only a hash", () => {
    const { key: raw, prefix, secretHash } = generateApiKey(pepper);
    expect(raw).toMatch(/^smg_live_[a-z2-7]{12}_[A-Za-z0-9_-]{43}$/);
    // The secret is everything after the prefix (base64url secrets can contain "_" themselves).
    expect(secretHash).not.toContain(raw.slice(`smg_live_${prefix}_`.length));
    const parsed = parseApiKey(raw);
    expect(parsed?.prefix).toBe(prefix);
    expect(verifyApiKeySecret(pepper, parsed!.secret, secretHash)).toBe(true);
    expect(verifyApiKeySecret(key(), parsed!.secret, secretHash)).toBe(false);
    expect(hashApiKeySecret(pepper, parsed!.secret)).toBe(secretHash);
  });

  it("rejects malformed keys", () => {
    for (const bad of ["", "smg_live_abc_def", "smg_test_aaaaaaaaaaaa_" + "a".repeat(43), "Bearer smg_live_x"]) {
      expect(parseApiKey(bad)).toBeNull();
    }
  });

  it("masks keys for display", () => {
    expect(maskApiKey("abcdefghijkl")).toBe("smg_live_abcdefghijkl_••••");
  });
});

describe("passwords", () => {
  it("hashes with Argon2id and verifies", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(stored, "wrong password")).toBe(false);
    expect(await verifyPassword("not-a-hash", "anything")).toBe(false);
    expect(needsRehash(stored)).toBe(false);
  });

  it("flags weaker or foreign hashes for rehash", () => {
    expect(needsRehash("$argon2id$v=19$m=4096,t=1,p=1$c2FsdA$aGFzaA")).toBe(true);
    expect(needsRehash("$2b$12$abcdefghijklmnopqrstuv")).toBe(true);
  });
});
