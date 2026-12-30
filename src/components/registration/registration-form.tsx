"use client";

import { ArrowLeft, ArrowRight, CircleAlert, CloudCheck, CloudOff, Pencil, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Stepper } from "@/components/ui/stepper";
import type { UploadState } from "@/components/uploads/file-upload";
import { isVisible, missingRequired, progress as formProgress, topLevelFields } from "@/registration-engine/conditions";
import { documentLabel, stepOfDocument, stepOfPath } from "@/registration-engine/labels";
import { todayIso } from "@/registration-engine/formats";
import { answerNumber, formatCount, formatPercent } from "@/registration-engine/numbers";
import type { Field, FileField, FormValue, FormValues, ServiceDefinition } from "@/registration-engine/types";

import * as api from "./api";
import { type FileInfo, FieldView, fieldId, FormContext, type FormContextValue } from "./field-view";
import { sharesIn } from "./group-tools";
import { getAt, type Path, pathKey, setAt } from "./values";

export type CorrectionView = {
  message: string;
  items: { kind: "FIELD" | "DOCUMENT"; target: string; label: string; note: string | null }[];
};

/**
 * Who is filling in the form:
 * - `applicant`: a customer with their own draft or corrections (autosaved);
 * - `staff`: a staff member with a draft they started for someone (autosaved);
 * - `amend`: a staff member correcting submitted answers. Nothing is saved until
 *   "Save changes", and the status stays as it is. A file can be replaced (the
 *   old one is kept as history), but not removed without a replacement.
 */
export type FormMode = "applicant" | "staff" | "amend";

type Props = {
  mode?: FormMode;
  /** Where to go after submitting or saving, e.g. the application's page. */
  returnTo: string;
  applicationId: string;
  reference: string;
  definition: ServiceDefinition;
  status: string;
  initialValues: FormValues;
  initialVersion: number;
  savedAt: string | null;
  files: Record<string, FileInfo>;
  maxFileBytes: number;
  emailVerified: boolean;
  correction: CorrectionView | null;
};

type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

const AUTOSAVE_DELAY_MS = 1500;

const noSubscription = () => () => {};
/** Today as the server counts it (UTC); null during server rendering, so the date is read in the browser only. */
const useToday = () => useSyncExternalStore(noSubscription, () => todayIso(), () => null);
const REQUIRED_MESSAGE = "This field is required.";

/** Repeating groups start with their minimum number of items, so the first one is ready to fill in. */
function withMinimumItems(definition: ServiceDefinition, values: FormValues): FormValues {
  let out = values;
  for (const field of topLevelFields(definition)) {
    if (field.type === "group" && field.repeat && field.repeat.min > 0 && !Array.isArray(values[field.key])) {
      out = { ...out, [field.key]: Array.from({ length: field.repeat.min }, () => ({})) };
    }
  }
  return out;
}

/** Which step an error belongs to, for jumping to it. */
function stepOfError(definition: ServiceDefinition, key: string): number {
  return key.startsWith("doc:") ? stepOfDocument(definition, key.slice(4)) : stepOfPath(definition, key);
}

export function RegistrationForm(props: Props) {
  const { applicationId, definition } = props;
  const router = useRouter();
  const mode = props.mode ?? "applicant";
  const amending = mode === "amend";
  const correcting = !amending && props.status === "ACTION_REQUIRED";
  const reviewIndex = definition.steps.length;

  const [values, setValues] = useState<FormValues>(() => withMinimumItems(definition, props.initialValues));
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState(props.files);
  const [uploads, setUploads] = useState<Record<string, UploadState>>({});
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(props.savedAt);
  const [dirty, setDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const today = useToday();

  const valuesRef = useRef(values);
  const versionRef = useRef(props.initialVersion);
  const savingRef = useRef<Promise<boolean> | null>(null);
  /** The answers a save last failed on: autosave waits for new typing (or "Try again") instead of looping. */
  const failedRef = useRef<FormValues | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const pendingFiles = useRef<Record<string, File>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const flagged = useMemo(
    () => ({
      fields: new Set((props.correction?.items ?? []).filter((i) => i.kind === "FIELD").map((i) => i.target.replace(/\.\d+(?=\.|$)/g, ""))),
      documents: new Set((props.correction?.items ?? []).filter((i) => i.kind === "DOCUMENT").map((i) => i.target)),
    }),
    [props.correction],
  );

  // ── Saving ────────────────────────────────────────────────────────────────
  /** Saves the current answers; resolves to whether everything typed so far is saved. */
  const save = useCallback(async (): Promise<boolean> => {
    // Amendments are only sent with "Save changes".
    if (amending) return true;
    if (savingRef.current) await savingRef.current;
    const snapshot = valuesRef.current;
    const run = (async () => {
      setSaveState("saving");
      const result = await api.saveDraft(applicationId, versionRef.current, snapshot);
      if (result.ok) {
        versionRef.current = result.data.version;
        setSavedAt(result.data.savedAt);
        setSaveState("saved");
        setSaveError(null);
        failedRef.current = null;
        if (valuesRef.current === snapshot) setDirty(false);
        return valuesRef.current === snapshot;
      }
      failedRef.current = snapshot;
      setSaveError(result.status === 401 ? "You have been signed out. Sign in again in another tab, then try again." : result.message);
      setSaveState(result.code === "VERSION_CONFLICT" ? "conflict" : "error");
      return false;
    })();
    savingRef.current = run;
    try {
      return await run;
    } finally {
      if (savingRef.current === run) savingRef.current = null;
    }
  }, [applicationId, amending]);

  useEffect(() => {
    if (amending || !dirty || saveState === "conflict") return;
    if (saveState === "error" && failedRef.current === values) return;
    const timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [amending, dirty, values, save, saveState]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = useCallback((next: (current: FormValues) => FormValues) => {
    setValues((current) => {
      const updated = next(current);
      valuesRef.current = updated;
      return updated;
    });
    setDirty(true);
  }, []);

  const clearError = useCallback((key: string) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const copy = { ...current };
      delete copy[key];
      return copy;
    });
  }, []);

  // ── Uploads ───────────────────────────────────────────────────────────────
  const upload = useCallback(
    (field: FileField, path: Path, file: File) => {
      const key = pathKey(path);
      pendingFiles.current[key] = file;
      clearError(key);
      clearError(`doc:${field.documentType}`);
      setUploads((current) => ({ ...current, [key]: { status: "uploading", fileName: file.name, progress: 0 } }));
      const { promise } = api.uploadDocument(
        applicationId,
        field.documentType,
        file,
        (percent) => setUploads((current) => ({ ...current, [key]: { status: "uploading", fileName: file.name, progress: percent } })),
        { staffReplacement: amending },
      );
      void promise.then((result) => {
        if (!result.ok) {
          setUploads((current) => ({ ...current, [key]: { status: "error", message: result.message, fileName: file.name } }));
          return;
        }
        delete pendingFiles.current[key];
        setFiles((current) => ({ ...current, [result.data.id]: { filename: result.data.filename, bytes: result.data.bytes, mime: result.data.mime } }));
        setUploads((current) => {
          const copy = { ...current };
          delete copy[key];
          return copy;
        });
        update((current) => {
          const existing = getAt(current, path);
          const ids = Array.isArray(existing) ? (existing as string[]) : [];
          return setAt(current, path, [...ids, result.data.id]);
        });
      });
    },
    [applicationId, amending, clearError, update],
  );

  const retryUpload = useCallback(
    (field: FileField, path: Path) => {
      const file = pendingFiles.current[pathKey(path)];
      if (file) upload(field, path, file);
    },
    [upload],
  );

  const removeFile = useCallback(
    (path: Path, uploadId: string) => {
      update((current) => {
        const ids = ((getAt(current, path) as string[] | undefined) ?? []).filter((id) => id !== uploadId);
        return setAt(current, path, ids.length > 0 ? ids : undefined);
      });
      // A file not yet attached is deleted now; an attached one is replaced when the corrections are submitted.
      void api.deleteUpload(uploadId);
    },
    [update],
  );

  // ── Context for fields ────────────────────────────────────────────────────
  const context: FormContextValue = useMemo(
    () => ({
      root: values,
      errors,
      files,
      uploads,
      maxFileBytes: props.maxFileBytes,
      today,
      disabled: submitting || saveState === "conflict",
      applicationId,
      session: mode === "applicant" ? "customer" : "staff",
      flagged,
      setValue: (path, value: FormValue) => {
        clearError(pathKey(path));
        update((current) => setAt(current, path, value));
      },
      upload,
      removeFile,
      retryUpload,
      addItem: (path) =>
        update((current) => {
          const list = getAt(current, path);
          return setAt(current, path, [...(Array.isArray(list) ? (list as FormValues[]) : []), {}]);
        }),
      replaceList: (path, list) => {
        const prefix = `${pathKey(path)}.`;
        setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix))));
        update((current) => setAt(current, path, list));
      },
      removeItem: (path, index) => {
        // Errors are keyed by position, so they no longer line up after a removal.
        setErrors({});
        update((current) => {
          const list = (getAt(current, path) as FormValues[] | undefined) ?? [];
          return setAt(current, path, list.filter((_, i) => i !== index));
        });
      },
    }),
    [applicationId, mode, values, errors, files, uploads, props.maxFileBytes, today, submitting, saveState, flagged, clearError, update, upload, removeFile, retryUpload],
  );

  // ── Navigation ────────────────────────────────────────────────────────────
  const goTo = useCallback((index: number) => {
    setStep(index);
    setBanner(null);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "smooth" });
      headingRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const showErrors = useCallback((next: Record<string, string>) => {
    setErrors(next);
    requestAnimationFrame(() => summaryRef.current?.focus());
  }, []);

  /** Required answers missing on one step (or all steps), keyed by path. */
  const missingOn = useCallback(
    (index: number | "all") => {
      const missing = missingRequired(definition, valuesRef.current).filter((path) => index === "all" || stepOfPath(definition, path) === index);
      return Object.fromEntries(missing.map((path) => [path, REQUIRED_MESSAGE]));
    },
    [definition],
  );

  const next = () => {
    if (Object.values(uploads).some((u) => u.status === "uploading")) {
      setBanner("Please wait for your files to finish uploading.");
      return;
    }
    const missing = missingOn(step);
    if (Object.keys(missing).length > 0) {
      showErrors(missing);
      return;
    }
    setErrors({});
    void save();
    goTo(step + 1);
  };

  const submit = async () => {
    setBanner(null);
    const missing = missingOn("all");
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      goTo(Math.max(0, Math.min(...Object.keys(missing).map((key) => stepOfError(definition, key)))));
      return;
    }
    setSubmitting(true);
    if (dirty && !(await save())) {
      setSubmitting(false);
      setBanner("We could not save your latest changes, so nothing was submitted. Please try again.");
      return;
    }
    const result = amending
      ? await api.amendAnswers(applicationId, versionRef.current, valuesRef.current)
      : await api.submitApplication(applicationId, versionRef.current);
    if (result.ok) {
      setDirty(false);
      router.push(`${props.returnTo}?${amending ? "amended" : correcting ? "resubmitted" : "submitted"}=1`);
      router.refresh();
      return;
    }
    setSubmitting(false);
    if (result.code === "VALIDATION_FAILED" || result.code === "INVALID_UPLOADS") {
      const mapped = Object.fromEntries(
        result.errors.map((e) => [result.code === "INVALID_UPLOADS" ? `doc:${e.path}` : e.path || "form", e.message]),
      );
      setErrors(mapped);
      const steps = Object.keys(mapped).map((key) => stepOfError(definition, key)).filter((i) => i >= 0);
      setBanner(result.message === "Validation failed" ? "Some answers need attention before you can submit." : result.message);
      if (steps.length > 0) goTo(Math.min(...steps));
      return;
    }
    if (result.code === "VERSION_CONFLICT") setSaveState("conflict");
    setBanner(result.message);
  };

  // ── Rendering ─────────────────────────────────────────────────────────────
  const stepperSteps = [...definition.steps.map((s) => ({ id: s.key, title: s.title })), { id: "review", title: "Review" }];
  const current = definition.steps[step];
  const overall = formProgress(definition, values);
  const errorEntries = Object.entries(errors).filter(([key]) => step === reviewIndex || stepOfError(definition, key) === step || key === "form");

  return (
    <FormContext value={context}>
      <div className="flex flex-col gap-6">
        <Stepper steps={stepperSteps} current={step} />

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-slate-600">
            <span className="font-semibold text-slate-900">{overall.percent}%</span> of required answers complete
          </p>
          {amending ? (
            <p role="status" aria-live="polite" className="text-slate-600">
              {dirty ? "Unsaved changes" : "No changes yet"}
            </p>
          ) : (
            <SaveStatus state={saveState} savedAt={savedAt} dirty={dirty} error={saveError} onRetry={() => void save()} />
          )}
        </div>

        {saveState === "conflict" ? (
          <Alert variant="error" title="This application was changed somewhere else">
            <div className="flex flex-col gap-3">
              <p>It may be open in another tab. Reload to see the latest version; changes made here since the last save will be lost.</p>
              <Button variant="outline" className="w-fit" onClick={() => window.location.reload()}>
                <RefreshCw aria-hidden="true" />
                Reload
              </Button>
            </div>
          </Alert>
        ) : null}

        {correcting && props.correction ? (
          <CorrectionPanel
            title={mode === "staff" ? "Corrections requested from the applicant" : "Our team asked for corrections"}
            correction={props.correction}
            definition={definition}
            onJump={goTo}
          />
        ) : null}

        {banner ? (
          <Alert variant="error" title="We could not continue">
            {banner}
          </Alert>
        ) : null}

        {errorEntries.length > 0 ? (
          <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 focus:outline-none">
            <h2 className="flex items-center gap-2 font-semibold text-red-800">
              <CircleAlert aria-hidden="true" className="size-5" />
              {errorEntries.length === 1 ? "There is 1 problem" : `There are ${errorEntries.length} problems`}
            </h2>
            <ul className="mt-2 list-disc pl-6 text-sm text-red-800">
              {errorEntries.slice(0, 12).map(([key, message]) => (
                <li key={key}>
                  <a className="underline underline-offset-2" href={key.startsWith("doc:") ? "#" : `#${fieldId(key.split("."))}`} onClick={(event) => focusField(event, key)}>
                    {describeError(definition, key)}: {message}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <Card>
          <CardContent className="flex flex-col gap-8">
            {current ? (
              <>
                <div>
                  <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">
                    Step {step + 1} of {stepperSteps.length}
                  </p>
                  <h2 ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight focus:outline-none">
                    {current.title}
                  </h2>
                  {current.description ? <p className="mt-1 text-slate-600">{current.description}</p> : null}
                </div>
                {current.sections.map((section) => (
                  <section key={section.key} aria-labelledby={`section-${section.key}`} className="flex flex-col gap-5">
                    <div className="border-b border-slate-200 pb-2">
                      <h3 id={`section-${section.key}`} className="text-lg font-semibold">
                        {section.title}
                      </h3>
                      {section.description ? <p className="text-sm text-slate-600">{section.description}</p> : null}
                    </div>
                    {section.fields.map((field) => (
                      <FieldView key={field.key} field={field} path={[field.key]} scope={values} siblings={section.fields} />
                    ))}
                  </section>
                ))}
              </>
            ) : (
              <>
                <div>
                  <p className="text-sm font-semibold tracking-wide text-brand-700 uppercase">Final step</p>
                  <h2 ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight focus:outline-none">
                    Review your answers
                  </h2>
                  <p className="mt-1 text-slate-600">
                    Check everything carefully.{" "}
                    {amending
                      ? "Your changes replace the submitted answers and are recorded in the audit log."
                      : correcting
                        ? "Your corrections replace your earlier answers."
                        : "You can edit any section before submitting."}
                  </p>
                </div>
                <ReviewSummary definition={definition} values={values} files={files} onEdit={goTo} />
                {!props.emailVerified ? (
                  <Alert variant="warning" title="Confirm your email address first">
                    We need a confirmed email address before you can submit. Use the link we sent you, or request a new one from your account page. Your answers are saved.
                  </Alert>
                ) : null}
              </>
            )}

            <div className="flex flex-col-reverse gap-3 border-t border-slate-200 pt-6 sm:flex-row sm:justify-between">
              <Button variant="outline" disabled={step === 0 || submitting} onClick={() => goTo(step - 1)}>
                <ArrowLeft aria-hidden="true" />
                Back
              </Button>
              {step < reviewIndex ? (
                <Button onClick={next} disabled={submitting}>
                  {step === reviewIndex - 1 ? "Review answers" : amending ? "Continue" : "Save and continue"}
                  <ArrowRight aria-hidden="true" />
                </Button>
              ) : (
                <Button variant="accent" size="lg" loading={submitting} disabled={!props.emailVerified || saveState === "conflict"} onClick={() => void submit()}>
                  <Send aria-hidden="true" />
                  {amending ? "Save changes" : correcting ? "Submit corrections" : "Submit application"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </FormContext>
  );
}

/** Document errors are keyed by document type; move focus to that upload field on this step. */
function focusField(event: React.MouseEvent, key: string) {
  if (!key.startsWith("doc:")) return;
  event.preventDefault();
  document.querySelector<HTMLElement>(`[data-document-type="${CSS.escape(key.slice(4))}"]`)?.focus();
}

/** A readable name for an error key. */
function describeError(definition: ServiceDefinition, key: string): string {
  if (key === "form") return "Form";
  const parts: string[] = [];
  let fields: readonly Field[] = topLevelFields(definition);
  const segments = key.startsWith("doc:") ? [] : key.split(".");
  for (let i = 0; i < segments.length; i++) {
    const field = fields.find((f) => f.key === segments[i]);
    if (!field) break;
    if (field.type === "group" && field.repeat && /^\d+$/.test(segments[i + 1] ?? "")) {
      parts.push(`${field.repeat.itemLabel} ${Number(segments[i + 1]) + 1}`);
      i++;
    } else parts.push(field.label);
    if (field.type === "group") fields = field.fields;
  }
  if (key.startsWith("doc:")) return documentLabel(definition, key.slice(4));
  return parts.join(" › ") || key;
}

function SaveStatus({
  state,
  savedAt,
  dirty,
  error,
  onRetry,
}: {
  state: SaveState;
  savedAt: string | null;
  dirty: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const time = savedAt ? new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <p role="status" aria-live="polite" className="flex items-center gap-2 text-slate-600">
      {state === "saving" ? (
        <>
          <RefreshCw aria-hidden="true" className="size-4 animate-spin" /> Saving…
        </>
      ) : state === "error" ? (
        <>
          <CloudOff aria-hidden="true" className="size-4 text-red-600" />
          <span className="text-red-700">Not saved.{error ? ` ${error}` : ""}</span>
          <Button variant="link" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </>
      ) : dirty ? (
        <>Unsaved changes</>
      ) : time ? (
        <>
          <CloudCheck aria-hidden="true" className="size-4 text-emerald-600" /> Saved at {time}
        </>
      ) : null}
    </p>
  );
}

function CorrectionPanel({
  title,
  correction,
  definition,
  onJump,
}: {
  title: string;
  correction: CorrectionView;
  definition: ServiceDefinition;
  onJump: (step: number) => void;
}) {
  return (
    <section aria-labelledby="correction-title" className="rounded-2xl border-2 border-accent-300 bg-accent-50 p-5">
      <h2 id="correction-title" className="flex items-center gap-2 text-lg font-bold text-accent-900">
        <TriangleAlert aria-hidden="true" className="size-5" />
        {title}
      </h2>
      <p className="mt-2 whitespace-pre-wrap text-accent-950">{correction.message}</p>
      {correction.items.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {correction.items.map((item, index) => {
            const step = item.kind === "DOCUMENT" ? stepOfDocument(definition, item.target) : stepOfPath(definition, item.target);
            return (
              <li key={index} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/70 px-3 py-2 text-sm">
                <span>
                  <span className="font-semibold">{item.label}</span>
                  {item.note ? <span className="text-slate-700">: {item.note}</span> : null}
                </span>
                {step >= 0 ? (
                  <Button variant="link" size="sm" onClick={() => onJump(step)}>
                    <Pencil aria-hidden="true" />
                    Go to {definition.steps[step]!.title}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/** The other items of a repeating group, for a number shown as a share of their total. */
type Siblings = { items: readonly FormValues[]; index: number };

function formatValue(field: Field, value: FormValue, files: Record<string, FileInfo>, siblings?: Siblings): string {
  if (value === undefined || value === "") return "Not provided";
  if (field.type === "number") {
    const n = answerNumber(value);
    if (n === null) return String(value);
    const shown = field.grouping ? formatCount(n) : String(n);
    if (!field.shareOfTotal || !siblings) return shown;
    const { percentages } = sharesIn(siblings.items, field.key);
    return `${shown} (${formatPercent(percentages[siblings.index] ?? 0)})`;
  }
  if (field.type === "file") return ((value as string[]) ?? []).map((id) => files[id]?.filename ?? "Uploaded file").join(", ");
  if (field.type === "checkbox") return value === true ? "Yes" : "No";
  if (field.type === "select" || field.type === "radio") return field.options.find((o) => o.value === value)?.label ?? String(value);
  if (field.type === "date" && typeof value === "string") {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  return String(value);
}

function ReviewFields({
  fields,
  scope,
  root,
  files,
  siblings,
}: {
  fields: readonly Field[];
  scope: FormValues;
  root: FormValues;
  files: Record<string, FileInfo>;
  siblings?: Siblings;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(10rem,1fr)_2fr]">
      {fields
        .filter((field) => isVisible(field, scope, root))
        .map((field) => {
          const value = scope[field.key];
          if (field.type === "group") {
            const items = field.repeat ? ((value as FormValues[]) ?? []) : value ? [value as FormValues] : [];
            return (
              <div key={field.key} className="col-span-full flex flex-col gap-3">
                <dt className="font-semibold text-slate-900">{field.label}</dt>
                <dd className="flex flex-col gap-3">
                  {items.length === 0 ? <span className="text-slate-500">None added</span> : null}
                  {items.map((item, index) => (
                    <div key={index} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                      {field.repeat ? (
                        <p className="mb-2 text-xs font-semibold tracking-wide text-brand-800 uppercase">
                          {field.repeat.itemLabel} {index + 1}
                        </p>
                      ) : null}
                      <ReviewFields fields={field.fields} scope={item} root={root} files={files} siblings={field.repeat ? { items, index } : undefined} />
                    </div>
                  ))}
                </dd>
              </div>
            );
          }
          return (
            <div key={field.key} className="contents">
              <dt className="text-sm text-slate-600">{field.label}</dt>
              <dd className="text-sm font-medium break-words text-slate-900">{formatValue(field, value, files, siblings)}</dd>
            </div>
          );
        })}
    </dl>
  );
}

/** Every visible answer, step by step; with `onEdit`, each step links back to its page of the form. */
export function ReviewSummary({
  definition,
  values,
  files,
  onEdit,
}: {
  definition: ServiceDefinition;
  values: FormValues;
  files: Record<string, FileInfo>;
  onEdit?: (step: number) => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      {definition.steps.map((step, index) => (
        <section key={step.key} aria-labelledby={`review-${step.key}`} className="flex flex-col gap-3 rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 id={`review-${step.key}`} className="text-lg font-semibold">
              {step.title}
            </h3>
            {onEdit ? (
              <Button variant="link" size="sm" onClick={() => onEdit(index)}>
                <Pencil aria-hidden="true" />
                Edit<span className="sr-only"> {step.title}</span>
              </Button>
            ) : null}
          </div>
          <ReviewFields fields={step.sections.flatMap((s) => [...s.fields])} scope={values} root={values} files={files} />
        </section>
      ))}
    </div>
  );
}
