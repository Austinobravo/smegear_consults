/**
 * Private document storage. Files are stored with authenticated delivery and
 * read only through short-lived signed links, issued after a permission check.
 */

export type StoredFile = {
  publicId: string;
  resourceType: "IMAGE" | "RAW";
  /** File extension without the dot (pdf, jpg, png, webp). */
  format: string;
};

export interface DocumentStorage {
  /** Stores the bytes under a public id the caller chose; never overwrites. */
  put(file: StoredFile & { data: Uint8Array; mime: string }): Promise<void>;
  /** Deletes the file. Deleting a file that is already gone is not an error. */
  remove(file: StoredFile): Promise<"deleted" | "not_found">;
  /** A link that works until `expiresAt`, served as a download. */
  signedUrl(file: StoredFile, options: { expiresAt: Date }): string;
}

export class StorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StorageError";
  }
}
