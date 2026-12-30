"use client";

import { Eye, FileText, Plus, Trash2, TriangleAlert } from "lucide-react";
import { createContext, use } from "react";

import { Button } from "@/components/ui/button";
import { Field as FieldShell, FieldSet } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { FileUpload, type UploadState } from "@/components/uploads/file-upload";
import { cn, formatBytes } from "@/lib/utils";
import { isVisible } from "@/registration-engine/conditions";
import { dateBounds, dateProblem } from "@/registration-engine/dates";
import type { Field, FileField, FormValue, FormValues, GroupField } from "@/registration-engine/types";

import { formFileUrl } from "./api";
import { AddAllButton, CopyNotice, FillFromPicker, ShareHint, ShareTable, useCopyFrom } from "./group-tools";
import { NumberInput } from "./number-input";
import { getAt, hasErrorWithin, type Path, pathKey } from "./values";

export type FileInfo = { filename: string; bytes: number; mime: string };

export type FormContextValue = {
  root: FormValues;
  errors: Record<string, string>;
  files: Record<string, FileInfo>;
  /** In-flight or failed uploads, by field path. */
  uploads: Record<string, UploadState>;
  maxFileBytes: number;
  disabled: boolean;
  /** The application the form belongs to, for links to its files. */
  applicationId: string;
  /** Which of the browser's sessions the page acts as, for file links (they cannot send headers). */
  session: "customer" | "staff";
  /** Field paths (list indexes removed) and document types staff asked to correct. */
  flagged: { fields: ReadonlySet<string>; documents: ReadonlySet<string> };
  setValue: (path: Path, value: FormValue) => void;
  upload: (field: FileField, path: Path, file: File) => void;
  removeFile: (path: Path, uploadId: string) => void;
  retryUpload: (field: FileField, path: Path) => void;
  addItem: (path: Path) => void;
  removeItem: (path: Path, index: number) => void;
  /** Today (YYYY-MM-DD, UTC as the server counts it), once the page runs in the browser; null while rendering on the server. */
  today: string | null;
  /** Replaces a whole list (filling items in from another group, or undoing that); clears the list's errors. */
  replaceList: (path: Path, list: FormValues[]) => void;
};

export const FormContext = createContext<FormContextValue | null>(null);

function useForm(): FormContextValue {
  const value = use(FormContext);
  if (!value) throw new Error("FieldView must be inside a RegistrationForm");
  return value;
}

/** DOM id for a field path; also the target of error-summary links. */
export const fieldId = (path: Path) => `field-${pathKey(path).replace(/[^a-zA-Z0-9]+/g, "-")}`;

const stripIndexes = (path: Path) => path.filter((segment) => typeof segment === "string").join(".");

function CorrectionFlag() {
  return (
    <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-800 ring-1 ring-accent-200">
      <TriangleAlert aria-hidden="true" className="size-3" />
      Needs correction
    </span>
  );
}

const asText = (value: FormValue) => (typeof value === "string" || typeof value === "number" ? String(value) : "");

/** One field of a definition, rendered from data. Hidden fields render nothing. */
export function FieldView({ field, path, scope, siblings = [] }: { field: Field; path: Path; scope: FormValues; siblings?: readonly Field[] }) {
  const form = useForm();
  if (!isVisible(field, scope, form.root)) return null;
  if (field.type === "group") return <GroupView field={field} path={path} scope={scope} />;
  if (field.type === "file") return <FileFieldView field={field} path={path} />;

  const id = fieldId(path);
  const key = pathKey(path);
  const value = scope[field.key];
  // A date the server will refuse is pointed out as soon as it is picked, in the server's words.
  const afterLabel = field.type === "date" && field.after ? siblings.find((f) => f.key === field.after)?.label : undefined;
  const dateError = field.type === "date" && form.today ? dateProblem(field, value, form.today, scope, afterLabel) : null;
  const error = form.errors[key] ?? dateError ?? undefined;
  const flagged = form.flagged.fields.has(stripIndexes(path));
  const label = (
    <>
      {field.label}
      {flagged ? <CorrectionFlag /> : null}
    </>
  );
  const set = (next: FormValue) => form.setValue(path, typeof next === "string" && next === "" ? undefined : next);

  if (field.type === "radio") {
    return (
      <FieldSet
        legend={label}
        description={field.description}
        error={error}
        required={field.required}
        className={cn(flagged && "rounded-xl bg-accent-50/40 p-3 ring-1 ring-accent-200")}
      >
        <div id={id} tabIndex={-1} className="flex flex-wrap gap-x-6 gap-y-2">
          {field.options.map((option) => (
            <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <Radio
                name={id}
                value={option.value}
                checked={value === option.value}
                disabled={form.disabled}
                onChange={() => set(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
      </FieldSet>
    );
  }

  if (field.type === "checkbox") {
    return (
      <div className={cn("flex flex-col gap-1.5", flagged && "rounded-xl bg-accent-50/40 p-3 ring-1 ring-accent-200")}>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={value === true}
            disabled={form.disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => set(event.target.checked ? true : undefined)}
          />
          <span>
            <span className="font-medium text-slate-900">{label}</span>
            {field.description ? <span className="block text-slate-600">{field.description}</span> : null}
          </span>
        </label>
        {error ? (
          <p id={`${id}-error`} className="text-sm font-medium text-red-700">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <FieldShell
      id={id}
      label={label}
      description={field.description}
      example={field.example}
      error={error}
      required={field.required}
      className={cn(flagged && "rounded-xl bg-accent-50/40 p-3 ring-1 ring-accent-200")}
    >
      {(control) => {
        switch (field.type) {
          case "textarea":
            return (
              <Textarea
                {...control}
                value={asText(value)}
                maxLength={field.maxLength}
                disabled={form.disabled}
                onChange={(event) => set(event.target.value)}
              />
            );
          case "select":
            return (
              <Select {...control} value={asText(value)} disabled={form.disabled} onChange={(event) => set(event.target.value)}>
                <option value="">Choose…</option>
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            );
          case "number": {
            // In a repeating group the path ends [..., list, index, key]: the hint compares the item with its siblings.
            const index = path.at(-2);
            const siblings = getAt(form.root, path.slice(0, -2));
            const hintId = `${id}-share`;
            const showShare = field.shareOfTotal && typeof index === "number" && Array.isArray(siblings);
            return (
              <>
                <NumberInput
                  {...control}
                  aria-describedby={showShare ? [control["aria-describedby"], hintId].filter(Boolean).join(" ") : control["aria-describedby"]}
                  value={asText(value).replace(/,/g, "")}
                  integer={field.integer}
                  grouping={field.grouping}
                  disabled={form.disabled}
                  onValueChange={(digits) => set(digits)}
                />
                {showShare ? <ShareHint items={siblings as FormValues[]} index={index} fieldKey={field.key} id={hintId} /> : null}
              </>
            );
          }
          case "date": {
            // The picker only offers dates that can be accepted (an 18-year-old's latest birthday, and so on).
            const { min, max } = form.today ? dateBounds(field, form.today, scope) : {};
            return (
              <Input {...control} type="date" min={min} max={max} value={asText(value)} disabled={form.disabled} onChange={(event) => set(event.target.value)} />
            );
          }
          case "email":
            return (
              <Input
                {...control}
                type="email"
                autoComplete={field.autoComplete ?? "email"}
                value={asText(value)}
                disabled={form.disabled}
                onChange={(event) => set(event.target.value)}
              />
            );
          case "phone":
            return (
              <Input
                {...control}
                type="tel"
                inputMode="tel"
                autoComplete={field.autoComplete ?? "tel"}
                value={asText(value)}
                disabled={form.disabled}
                onChange={(event) => set(event.target.value)}
              />
            );
          case "text":
            return (
              <Input
                {...control}
                value={asText(value)}
                maxLength={field.maxLength}
                inputMode={field.inputMode}
                autoComplete={field.autoComplete ?? (field.sensitive ? "off" : undefined)}
                className={field.uppercase ? "uppercase" : undefined}
                disabled={form.disabled}
                onChange={(event) => set(field.uppercase ? event.target.value.toUpperCase() : event.target.value)}
              />
            );
        }
      }}
    </FieldShell>
  );
}

function FileFieldView({ field, path }: { field: FileField; path: Path }) {
  const form = useForm();
  const key = pathKey(path);
  const ids = (Array.isArray(getAt(form.root, path)) ? getAt(form.root, path) : []) as string[];
  const max = field.maxFiles ?? 1;
  const state: UploadState = form.uploads[key] ?? { status: "idle" };
  const error = form.errors[key] ?? form.errors[`doc:${field.documentType}`];
  const flagged = form.flagged.documents.has(field.documentType);

  return (
    <div
      id={fieldId(path)}
      data-document-type={field.documentType}
      tabIndex={-1}
      className={cn("flex flex-col gap-2 focus:outline-none", flagged && "rounded-xl bg-accent-50/40 p-3 ring-1 ring-accent-200")}
    >
      {ids.length > 0 ? (
        <>
          <p className="text-sm font-medium text-slate-900">
            {field.label}
            {flagged ? <CorrectionFlag /> : null}
          </p>
          <ul className="flex flex-col gap-2">
            {ids.map((uploadId) => {
              const info = form.files[uploadId];
              const name = info?.filename ?? field.label;
              const url = formFileUrl(form.applicationId, uploadId, form.session);
              return (
                <li key={uploadId} className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  {info?.mime.startsWith("image/") ? (
                    // Served from our own origin after an access check; a small preview to confirm it is the right picture.
                    // eslint-disable-next-line @next/next/no-img-element -- a private, per-user file: never optimised or cached by the image service
                    <img src={url} alt={`Preview of ${name}`} loading="lazy" className="size-14 shrink-0 rounded-lg bg-white object-cover ring-1 ring-emerald-200" />
                  ) : (
                    <FileText aria-hidden="true" className="size-5 shrink-0 text-emerald-700" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{info?.filename ?? "Uploaded file"}</p>
                    {info ? <p className="text-xs text-slate-600">{formatBytes(info.bytes)}, uploaded</p> : null}
                  </div>
                  <div className="flex gap-1">
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-brand-700 hover:bg-white hover:underline"
                    >
                      <Eye aria-hidden="true" className="size-4" />
                      View<span className="sr-only"> {name} (opens in a new tab)</span>
                    </a>
                    <Button variant="ghost" size="sm" disabled={form.disabled} onClick={() => form.removeFile(path, uploadId)}>
                      <Trash2 aria-hidden="true" />
                      {max === 1 ? "Replace" : "Remove"}
                      <span className="sr-only"> {name}</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {ids.length < max ? (
        <FileUpload
          label={ids.length > 0 ? `Add another file (up to ${max})` : field.label}
          description={ids.length > 0 ? undefined : field.description}
          required={field.required && ids.length === 0}
          kinds={field.kinds}
          maxBytes={form.maxFileBytes}
          state={state}
          error={error}
          disabled={form.disabled}
          onSelect={(file) => form.upload(field, path, file)}
          onRetry={() => form.retryUpload(field, path)}
        />
      ) : error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      {flagged && ids.length > 0 ? (
        <p className="text-sm text-accent-900">Remove the file above and upload a corrected one.</p>
      ) : null}
    </div>
  );
}

function GroupView({ field, path, scope }: { field: GroupField; path: Path; scope: FormValues }) {
  const form = useForm();
  const key = pathKey(path);
  const error = form.errors[key];
  const value = scope[field.key];

  if (!field.repeat) {
    const item = value && typeof value === "object" && !Array.isArray(value) ? (value as FormValues) : {};
    return (
      <fieldset className="flex flex-col gap-5 rounded-2xl border border-slate-200 p-4 sm:p-5">
        <legend className="px-1 text-base font-semibold text-slate-900">{field.label}</legend>
        {field.description ? <p className="-mt-2 text-sm text-slate-600">{field.description}</p> : null}
        {field.fields.map((child) => (
          <FieldView key={child.key} field={child} path={[...path, child.key]} scope={item} siblings={field.fields} />
        ))}
      </fieldset>
    );
  }

  const items = Array.isArray(value) ? (value as FormValues[]) : [];
  return <RepeatingGroupView field={field} path={path} items={items} error={error} />;
}

function RepeatingGroupView({ field, path, items, error }: { field: GroupField; path: Path; items: FormValues[]; error: string | undefined }) {
  const form = useForm();
  const key = pathKey(path);
  const { min, max, itemLabel, addLabel } = field.repeat!;
  // Only top-level groups are copied from (a shareholder from a director).
  const sourceValue = field.copyFrom ? form.root[field.copyFrom.group] : undefined;
  const sources = Array.isArray(sourceValue) ? (sourceValue as FormValues[]) : [];
  const copy = useCopyFrom(field, items, sources, (list) => form.replaceList(path, list));
  const shareField = field.fields.find((f) => f.type === "number" && f.shareOfTotal);
  return (
    <section aria-labelledby={`${fieldId(path)}-title`} className="flex flex-col gap-4">
      <div>
        <h3 id={`${fieldId(path)}-title`} className="text-base font-semibold text-slate-900">
          {field.label}
        </h3>
        {field.description ? <p className="text-sm text-slate-600">{field.description}</p> : null}
        <p className="text-xs text-slate-500">
          {min > 0 ? `At least ${min}` : "Optional"}
          {max ? `, up to ${max}` : ""}
        </p>
      </div>
      {error ? (
        <p id={fieldId(path)} tabIndex={-1} role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <AddAllButton copy={copy} field={field} disabled={form.disabled} />
      {copy.notice && copy.notice.index === null ? <CopyNotice notice={copy.notice} onUndo={copy.undo} onDismiss={copy.dismiss} /> : null}
      <ol className="flex flex-col gap-4">
        {items.map((item, index) => (
          <li
            key={index}
            className={cn(
              "flex flex-col gap-5 rounded-2xl border bg-white p-4 shadow-xs sm:p-5",
              hasErrorWithin(form.errors, `${key}.${index}`) ? "border-red-300" : "border-slate-200",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-sm font-semibold tracking-wide text-brand-800 uppercase">
                {itemLabel} {index + 1}
              </h4>
              {items.length > min ? (
                <Button variant="ghost" size="sm" disabled={form.disabled} onClick={() => form.removeItem(path, index)}>
                  <Trash2 aria-hidden="true" />
                  Remove<span className="sr-only">
                    {" "}
                    {itemLabel} {index + 1}
                  </span>
                </Button>
              ) : null}
            </div>
            <FillFromPicker copy={copy} items={items} index={index} disabled={form.disabled} />
            {copy.notice && copy.notice.index === index ? <CopyNotice notice={copy.notice} onUndo={copy.undo} onDismiss={copy.dismiss} /> : null}
            {field.fields.map((child) => (
              <FieldView key={child.key} field={child} path={[...path, index, child.key]} scope={item ?? {}} siblings={field.fields} />
            ))}
          </li>
        ))}
      </ol>
      {shareField ? <ShareTable field={field} items={items} fieldKey={shareField.key} /> : null}
      {items.length < max ? (
        <Button variant="outline" className="w-fit" disabled={form.disabled} onClick={() => form.addItem(path)}>
          <Plus aria-hidden="true" />
          {addLabel}
        </Button>
      ) : null}
    </section>
  );
}
