import type { DocumentStorage, StoredFile } from "@/lib/storage";
import { StorageError } from "@/lib/storage";

/** In-memory stand-in for Cloudinary, with switches to simulate failures. */
export function createMemoryStorage() {
  const files = new Map<string, StoredFile & { data: Uint8Array; mime: string }>();
  const state = { failPuts: 0, failRemoves: 0, putThenFail: false };

  const storage: DocumentStorage = {
    async put(file) {
      if (state.putThenFail) {
        // The file arrives but the response is lost: the worst case for orphans.
        files.set(file.publicId, file);
        throw new StorageError("simulated timeout after upload");
      }
      if (state.failPuts > 0) {
        state.failPuts -= 1;
        throw new StorageError("simulated upload failure");
      }
      if (files.has(file.publicId)) throw new StorageError("exists");
      files.set(file.publicId, file);
    },
    async remove(file) {
      if (state.failRemoves > 0) {
        state.failRemoves -= 1;
        throw new StorageError("simulated delete failure");
      }
      return files.delete(file.publicId) ? "deleted" : "not_found";
    },
    signedUrl(file, { expiresAt }) {
      return `https://storage.test/${file.resourceType.toLowerCase()}/${file.publicId}?expires=${Math.floor(expiresAt.getTime() / 1000)}`;
    },
  };
  return { storage, files, state };
}
