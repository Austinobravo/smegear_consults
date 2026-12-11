import "server-only";

import { getEnv, isCloudinaryConfigured } from "@/lib/env";

import { createCloudinaryStorage } from "./cloudinary";
import type { DocumentStorage } from "./types";

export { type DocumentStorage, StorageError, type StoredFile } from "./types";

let override: DocumentStorage | null | undefined;
let cached: DocumentStorage | undefined;

/** The configured storage, or null when Cloudinary is not set up (development without credentials). */
export function getDocumentStorage(): DocumentStorage | null {
  if (override !== undefined) return override;
  const env = getEnv();
  if (!isCloudinaryConfigured(env)) return null;
  cached ??= createCloudinaryStorage({
    cloudName: env.CLOUDINARY_CLOUD_NAME!,
    apiKey: env.CLOUDINARY_API_KEY!,
    apiSecret: env.CLOUDINARY_API_SECRET!,
  });
  return cached;
}

/** Tests replace the storage with an in-memory double; pass `undefined` to restore the real one. */
export function setDocumentStorage(storage: DocumentStorage | null | undefined): void {
  override = storage;
}
