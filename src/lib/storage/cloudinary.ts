import "server-only";

import { v2 as cloudinary, type UploadApiErrorResponse } from "cloudinary";

import { type DocumentStorage, StorageError, type StoredFile } from "./types";

type Credentials = { cloudName: string; apiKey: string; apiSecret: string };

const resourceType = (file: StoredFile) => (file.resourceType === "IMAGE" ? "image" : "raw");

/**
 * Cloudinary with `authenticated` delivery: assets have no public URL, and
 * every link is signed and expires. Credentials are passed per call and never
 * reach the browser.
 */
export function createCloudinaryStorage(credentials: Credentials): DocumentStorage {
  const auth = {
    cloud_name: credentials.cloudName,
    api_key: credentials.apiKey,
    api_secret: credentials.apiSecret,
    secure: true,
  };

  return {
    put(file) {
      return new Promise<void>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            ...auth,
            public_id: file.publicId,
            resource_type: resourceType(file),
            type: "authenticated",
            overwrite: false,
            unique_filename: false,
            use_filename: false,
            // Cloudinary keeps the raw public id as given; images get their format from the bytes.
            ...(file.resourceType === "IMAGE" ? { format: file.format } : {}),
            timeout: 60_000,
          },
          (error?: UploadApiErrorResponse, result?: { public_id?: string; existing?: boolean }) => {
            if (error || !result) {
              reject(new StorageError(`Cloudinary upload failed (${error?.http_code ?? "no response"})`, { cause: error }));
            } else if (result.existing) {
              reject(new StorageError("Cloudinary already has a file with this id"));
            } else {
              resolve();
            }
          },
        );
        stream.end(Buffer.from(file.data));
      });
    },

    async remove(file) {
      try {
        const result = (await cloudinary.uploader.destroy(file.publicId, {
          ...auth,
          resource_type: resourceType(file),
          type: "authenticated",
          invalidate: true,
        })) as { result?: string };
        if (result.result === "ok") return "deleted";
        if (result.result === "not found") return "not_found";
        throw new StorageError(`Cloudinary delete returned "${result.result ?? "nothing"}"`);
      } catch (error) {
        if (error instanceof StorageError) throw error;
        throw new StorageError("Cloudinary delete failed", { cause: error });
      }
    },

    signedUrl(file, { expiresAt }) {
      // A signed API download link: authenticated assets have no public delivery URL.
      return cloudinary.utils.private_download_url(file.publicId, file.resourceType === "RAW" ? "" : file.format, {
        ...auth,
        resource_type: resourceType(file),
        type: "authenticated",
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        attachment: true,
      } as Parameters<typeof cloudinary.utils.private_download_url>[2]);
    },
  };
}
