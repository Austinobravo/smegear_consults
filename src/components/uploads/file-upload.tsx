"use client";

import { CircleCheck, FileText, RotateCcw, Trash2, UploadCloud } from "lucide-react";
import { type DragEvent, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";
import {
  acceptAttribute,
  checkFileBeforeUpload,
  DEFAULT_MAX_FILE_BYTES,
  describeKinds,
  DOCUMENT_KINDS,
  type FileKind,
} from "@/registration-engine/uploads";

export type UploadState =
  | { status: "idle" }
  | { status: "uploading"; fileName: string; progress: number }
  | { status: "uploaded"; fileName: string; size: number }
  | { status: "error"; message: string; fileName?: string };

type FileUploadProps = {
  label: string;
  description?: string;
  required?: boolean;
  kinds?: readonly FileKind[];
  maxBytes?: number;
  /** Controlled state; the parent performs the upload and reports progress. */
  state: UploadState;
  onSelect: (file: File) => void;
  onRemove?: () => void;
  onRetry?: () => void;
  /** Validation message from the form (e.g. "This document is required"). */
  error?: string;
  disabled?: boolean;
};

/**
 * Accessible document upload: click, keyboard or drag-and-drop. Gives instant
 * feedback on type and size; the server performs the authoritative checks.
 */
export function FileUpload({
  label,
  description,
  required,
  kinds = DOCUMENT_KINDS,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
  state,
  onSelect,
  onRemove,
  onRetry,
  error,
  disabled,
}: FileUploadProps) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState<string>();

  const message = localError ?? (state.status === "error" ? state.message : error);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  function handleFile(file: File | undefined) {
    if (!file) return;
    const check = checkFileBeforeUpload(file, { kinds, maxBytes });
    if (!check.ok) {
      setLocalError(check.reason);
      return;
    }
    setLocalError(undefined);
    onSelect(file);
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (!disabled) handleFile(event.dataTransfer.files[0]);
  }

  const busy = state.status === "uploading";

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-slate-900" id={`${id}-label`}>
        {label}
        {required ? (
          <span className="ml-0.5 text-red-600" aria-hidden="true">
            *
          </span>
        ) : (
          <span className="ml-1.5 text-xs font-normal text-slate-500">(optional)</span>
        )}
      </p>
      {description ? <p className="text-sm text-slate-600">{description}</p> : null}

      {state.status === "uploaded" ? (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-emerald-600" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">{state.fileName}</p>
            <p className="text-xs text-slate-600">{formatBytes(state.size)}, uploaded</p>
          </div>
          {onRemove ? (
            <Button variant="ghost" size="sm" onClick={onRemove} disabled={disabled}>
              <Trash2 aria-hidden="true" />
              Remove<span className="sr-only"> {state.fileName}</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <label
          htmlFor={id}
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled && !busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-500",
            dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-slate-50/50 hover:border-brand-400 hover:bg-brand-50/40",
            message && "border-red-400",
            (disabled || busy) && "cursor-not-allowed opacity-70",
          )}
        >
          {busy ? (
            <div className="flex w-full max-w-xs flex-col items-center gap-2">
              <FileText aria-hidden="true" className="size-6 text-brand-600" />
              <p className="w-full truncate text-sm font-medium text-slate-900">{state.fileName}</p>
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-slate-200"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(state.progress)}
                aria-labelledby={`${id}-label`}
              >
                <div className="h-full bg-brand-700 transition-[width]" style={{ width: `${state.progress}%` }} />
              </div>
              <p className="text-xs text-slate-600">Uploading… {Math.round(state.progress)}%</p>
            </div>
          ) : (
            <>
              <UploadCloud aria-hidden="true" className="size-7 text-brand-600" />
              <span className="text-sm text-slate-700">
                <span className="font-semibold text-brand-700">Choose a file</span> or drag it here
              </span>
              <span id={hintId} className="text-xs text-slate-500">
                {describeKinds(kinds)} · up to {formatBytes(maxBytes)}
              </span>
            </>
          )}
          <input
            ref={inputRef}
            id={id}
            type="file"
            className="sr-only"
            accept={acceptAttribute(kinds)}
            disabled={disabled || busy}
            aria-labelledby={`${id}-label`}
            aria-describedby={[hintId, message ? errorId : ""].filter(Boolean).join(" ")}
            aria-invalid={message ? true : undefined}
            aria-required={required || undefined}
            onChange={(event) => {
              handleFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
      )}

      {message ? (
        <div id={errorId} role="alert" className="flex items-center justify-between gap-2 text-sm font-medium text-red-700">
          <span>{message}</span>
          {state.status === "error" && onRetry ? (
            <Button variant="ghost" size="sm" onClick={onRetry}>
              <RotateCcw aria-hidden="true" />
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
