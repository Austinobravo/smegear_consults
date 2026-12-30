import { SESSION_HEADER, SESSION_QUERY, sessionKindForPath } from "@/lib/api/session-header";
import type { FormValues } from "@/registration-engine/types";

/**
 * Browser calls to the registration REST API (cookie session, same origin).
 * Every call resolves to a result; network failures become `{ ok: false }`.
 */

export type FieldError = { path: string; message: string };
export type ApiFailure = { ok: false; status: number; code: string; message: string; errors: FieldError[] };
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

/** Which of the browser's sessions this page acts as (it may hold a staff and a customer one). */
const sessionKind = () => sessionKindForPath(window.location.pathname);

const NETWORK_FAILURE: ApiFailure = {
  ok: false,
  status: 0,
  code: "NETWORK_ERROR",
  message: "We could not reach SME GEAR. Check your connection and try again.",
  errors: [],
};

/** One JSON call to the API (or a multipart one, given FormData); shared by the applicant form and the staff portal. */
export async function send<T>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const multipart = body instanceof FormData;
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      // The browser sets the multipart boundary itself.
      headers: { [SESSION_HEADER]: sessionKind(), ...(body === undefined || multipart ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
    if (response.status === 204) return { ok: true, data: undefined as T };
    const json = (await response.json().catch(() => null)) as {
      success?: boolean;
      data?: T;
      message?: string;
      code?: string;
      errors?: FieldError[];
    } | null;
    if (response.ok && json?.success) return { ok: true, data: json.data as T };
    return {
      ok: false,
      status: response.status,
      code: json?.code ?? "ERROR",
      message: json?.message ?? "Something went wrong. Please try again.",
      errors: json?.errors ?? [],
    };
  } catch {
    return NETWORK_FAILURE;
  }
}

export type DraftSaved = { version: number; savedAt: string; progress: { percent: number } };

export const saveDraft = (applicationId: string, version: number, data: FormValues) =>
  send<DraftSaved>("PUT", `/api/v1/registrations/${applicationId}/draft`, { version, data });

export const submitApplication = (applicationId: string, version: number) =>
  send<{ id: string; status: string; version: number }>("POST", `/api/v1/registrations/${applicationId}/submit`, { version });

export const cancelApplication = (applicationId: string, version: number, reason?: string) =>
  send<{ version: number }>("POST", `/api/v1/registrations/${applicationId}/cancel`, { version, ...(reason ? { reason } : {}) });

/** Staff: replace the submitted answers (registrations.update). */
export const amendAnswers = (applicationId: string, version: number, data: FormValues) =>
  send<{ version: number; changed: string[] }>("PUT", `/api/v1/admin/registrations/${applicationId}/answers`, { version, data });

/** A file in an application's form, served inline (preview or new tab). Carries the session choice: links cannot send headers. */
export const formFileUrl = (applicationId: string, uploadId: string, session: "customer" | "staff") =>
  `/api/v1/registrations/${applicationId}/files/${uploadId}?${SESSION_QUERY}=${session}`;

export const deleteUpload = (uploadId: string) => send<void>("DELETE", `/api/v1/uploads/${uploadId}`);

export type UploadedFile = { id: string; filename: string; bytes: number; mime: string };

/**
 * Uploads one file for an application with progress events. Uses
 * XMLHttpRequest because fetch cannot report upload progress.
 */
export function uploadDocument(
  applicationId: string,
  documentType: string,
  file: File,
  onProgress: (percent: number) => void,
  /** Staff amending a submitted application: the file replaces one of its documents. */
  { staffReplacement = false }: { staffReplacement?: boolean } = {},
): { promise: Promise<ApiResult<UploadedFile>>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<ApiResult<UploadedFile>>((resolve) => {
    const form = new FormData();
    form.set("documentType", documentType);
    form.set("file", file);
    xhr.open("POST", staffReplacement ? `/api/v1/admin/registrations/${applicationId}/documents` : `/api/v1/registrations/${applicationId}/documents`);
    xhr.withCredentials = true;
    xhr.setRequestHeader(SESSION_HEADER, sessionKind());
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, (event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      const json = xhr.response as { success?: boolean; data?: UploadedFile; message?: string; code?: string; errors?: FieldError[] } | null;
      if (xhr.status >= 200 && xhr.status < 300 && json?.success && json.data) {
        onProgress(100);
        resolve({ ok: true, data: json.data });
      } else {
        resolve({
          ok: false,
          status: xhr.status,
          code: json?.code ?? "UPLOAD_FAILED",
          message: json?.message ?? "The upload failed. Please try again.",
          errors: json?.errors ?? [],
        });
      }
    };
    xhr.onerror = () => resolve(NETWORK_FAILURE);
    xhr.onabort = () => resolve({ ...NETWORK_FAILURE, code: "ABORTED", message: "Upload cancelled." });
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
