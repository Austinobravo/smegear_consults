"use client";

import { Copy, Undo2, UserPlus, X } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { answerNumber, formatCount, formatPercent, shareSummary } from "@/registration-engine/numbers";
import type { FormValue, FormValues, GroupField } from "@/registration-engine/types";

// ─── Helpers (pure, exported for tests) ─────────────────────────────────────

/** True when nothing was entered: empty strings, empty lists, and objects with nothing in them. */
export function isBlank(value: FormValue): boolean {
  if (value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.values(value as FormValues).every(isBlank);
  return false;
}

const norm = (value: FormValue) => (typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "");

/** Who an item is: surname, first name and date of birth. Null until both names are filled in. */
export function personKey(item: FormValues | undefined): string | null {
  if (!item) return null;
  const surname = norm(item.surname);
  const firstName = norm(item.firstName);
  if (!surname || !firstName) return null;
  return `${surname}|${firstName}|${norm(item.dateOfBirth)}`;
}

export function personName(item: FormValues | undefined): string {
  if (!item) return "";
  return [item.surname, item.firstName, item.otherName]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" ");
}

/**
 * The item with the listed fields taken from `source`: a field the source left
 * empty is emptied too, so the copy matches. Every other field (shares, files) is kept.
 */
export function copyFields(target: FormValues, source: FormValues, fields: readonly string[]): FormValues {
  const out: FormValues = { ...target };
  for (const key of fields) {
    const value = source[key];
    if (isBlank(value)) delete out[key];
    else out[key] = JSON.parse(JSON.stringify(value)) as FormValue;
  }
  return out;
}

export type AddAllResult = { list: FormValues[]; added: number; tooMany: number };

/**
 * Adds every named source person who is not in the list yet: blank items are
 * filled first, then new items are added up to `max`.
 */
export function addAllFrom(list: readonly FormValues[], sources: readonly FormValues[], fields: readonly string[], max: number): AddAllResult {
  const out = [...list];
  const present = new Set(out.map(personKey).filter(Boolean));
  let added = 0;
  let tooMany = 0;
  for (const source of sources) {
    const key = personKey(source);
    if (!key || present.has(key)) continue;
    const blank = out.findIndex((item) => isBlank(item));
    if (blank !== -1) out[blank] = copyFields(out[blank]!, source, fields);
    else if (out.length < max) out.push(copyFields({}, source, fields));
    else {
      tooMany++;
      continue;
    }
    present.add(key);
    added++;
  }
  return { list: out, added, tooMany };
}

/** Labels of the group's file fields, for "upload their … again". */
const fileLabels = (field: GroupField) =>
  field.fields.filter((f) => f.type === "file").map((f) => f.label.charAt(0).toLowerCase() + f.label.slice(1));

const joinWords = (words: string[]) => (words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

// ─── Filling in from another group ─────────────────────────────────────────

type Notice = { text: string; undo: FormValues[]; length: number; index: number | null };

/** State and actions for filling a repeating group's items in from another group. */
export function useCopyFrom(
  field: GroupField,
  items: FormValues[],
  sources: FormValues[],
  replaceList: (list: FormValues[]) => void,
  { filesLocked = false }: { filesLocked?: boolean } = {},
) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const copy = field.copyFrom;
  const files = joinWords(fileLabels(field));
  // Staff amending submitted answers cannot change files, so they are not asked to upload.
  const filesNote = files && !filesLocked ? ` Upload their ${files} below: files are not copied.` : "";
  const extra = joinWords(
    field.fields.filter((f) => f.type !== "file" && !copy?.fields.includes(f.key)).map((f) => f.label.charAt(0).toLowerCase() + f.label.slice(1)),
  );

  const named = sources.map((source, index) => ({ index, key: personKey(source), name: personName(source) })).filter((s) => s.key);
  const present = new Set(items.map(personKey).filter(Boolean));
  const missing = named.filter((s) => !present.has(s.key));

  const fillItem = (index: number, sourceIndex: number) => {
    const source = sources[sourceIndex];
    if (!copy || !source) return;
    const before = items[index] ?? {};
    const replaced = copy.fields.some((key) => !isBlank(before[key]) && JSON.stringify(before[key]) !== JSON.stringify(source[key]));
    const list = [...items];
    list[index] = copyFields(before, source, copy.fields);
    replaceList(list);
    setNotice({
      text: `Filled in from ${personName(source)}.${replaced ? " This replaced what you had typed." : ""}${filesNote}`,
      undo: items,
      length: list.length,
      index,
    });
  };

  const addAll = () => {
    if (!copy || !field.repeat) return;
    const result = addAllFrom(items, sources, copy.fields, field.repeat.max);
    if (result.added === 0) return;
    replaceList(result.list);
    const who = result.added === 1 ? `1 ${copy.itemLabel}` : `${result.added} ${copy.itemLabel}s`;
    const limit = result.tooMany > 0 ? ` ${result.tooMany} could not be added: the limit is ${field.repeat.max}.` : "";
    setNotice({
      text: `Added ${who} as ${field.repeat.itemLabel.toLowerCase()}s. ${extra ? `Now enter each one's ${extra}.` : ""}${filesNote}${limit}`,
      undo: items,
      length: result.list.length,
      index: null,
    });
  };

  // A notice belongs to the list as it was; after items are added or removed its undo would be wrong.
  const current = notice && notice.length === items.length ? notice : null;
  return {
    enabled: Boolean(copy && field.repeat),
    itemLabel: copy?.itemLabel ?? "",
    named,
    missing,
    notice: current,
    fillItem,
    addAll,
    undo: () => {
      if (!current) return;
      replaceList(current.undo);
      setNotice(null);
    },
    dismiss: () => setNotice(null),
  };
}

export type CopyFrom = ReturnType<typeof useCopyFrom>;

export function CopyNotice({ notice, onUndo, onDismiss }: { notice: Notice; onUndo: () => void; onDismiss: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">
      <p className="min-w-0 flex-1">{notice.text}</p>
      <div className="flex gap-1">
        <Button variant="ghost" size="sm" onClick={onUndo}>
          <Undo2 aria-hidden="true" />
          Undo
        </Button>
        <Button variant="ghost" size="sm" onClick={onDismiss} aria-label="Dismiss">
          <X aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

/** "Add all directors as shareholders", above the list. */
export function AddAllButton({ copy, field, disabled }: { copy: CopyFrom; field: GroupField; disabled: boolean }) {
  if (!copy.enabled || copy.missing.length === 0 || !field.repeat) return null;
  const count = copy.missing.length;
  return (
    <Button variant="outline" className="w-fit" disabled={disabled} onClick={copy.addAll}>
      <UserPlus aria-hidden="true" />
      {count === 1
        ? `Add ${copy.missing[0]!.name} as a ${field.repeat.itemLabel.toLowerCase()}`
        : `Add all ${count} ${copy.itemLabel}s as ${field.repeat.itemLabel.toLowerCase()}s`}
    </Button>
  );
}

/** "Fill in from a director", inside one item. */
export function FillFromPicker({ copy, items, index, disabled }: { copy: CopyFrom; items: FormValues[]; index: number; disabled: boolean }) {
  const id = useId();
  const [choice, setChoice] = useState("");
  if (!copy.enabled || copy.named.length === 0) return null;
  const mine = personKey(items[index]);
  const usedElsewhere = new Set(items.filter((_, i) => i !== index).map(personKey).filter(Boolean));
  const options = copy.named.map((source) => ({
    ...source,
    // One person belongs in the list once, so someone another item already holds is not offered.
    taken: usedElsewhere.has(source.key),
    current: source.key === mine,
  }));
  const selected = options.find((o) => String(o.index) === choice && !o.taken);
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-brand-50/60 p-3 ring-1 ring-brand-100 sm:flex-row sm:items-end">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-slate-900">
          Is this one of your {copy.itemLabel}s? Fill in their details
        </label>
        <Select id={id} value={selected ? choice : ""} disabled={disabled} onChange={(event) => setChoice(event.target.value)}>
          <option value="">Choose a {copy.itemLabel}…</option>
          {options.map((o) => (
            <option key={o.index} value={o.index} disabled={o.taken}>
              {o.name}
              {o.taken ? " (already added)" : o.current ? " (refresh from their details)" : ""}
            </option>
          ))}
        </Select>
      </div>
      <Button
        variant="outline"
        disabled={disabled || !selected}
        onClick={() => {
          if (!selected) return;
          copy.fillItem(index, selected.index);
          setChoice("");
        }}
      >
        <Copy aria-hidden="true" />
        Fill in
      </Button>
    </div>
  );
}

// ─── Shares ─────────────────────────────────────────────────────────────────

/** Each item's share of the total, for a number field marked `shareOfTotal`. */
export function sharesIn(items: readonly FormValues[], key: string) {
  return shareSummary(items.map((item) => answerNumber(item?.[key])));
}

/** Under one item's number: "33.33% of 1,500,000 shares in total". */
export function ShareHint({ items, index, fieldKey, id }: { items: readonly FormValues[]; index: number; fieldKey: string; id: string }) {
  const own = answerNumber(items[index]?.[fieldKey]);
  const { total, percentages } = sharesIn(items, fieldKey);
  if (!own || total === 0) return null;
  return (
    <p id={id} className="text-sm font-medium text-brand-800">
      {formatPercent(percentages[index] ?? 0)} of {formatCount(total)} shares in total
    </p>
  );
}

/** Below the list: who holds what, the total, and who still needs a number. */
export function ShareTable({ field, items, fieldKey }: { field: GroupField; items: readonly FormValues[]; fieldKey: string }) {
  const counts = items.map((item) => answerNumber(item?.[fieldKey]));
  const { total, percentages } = shareSummary(counts);
  if (total === 0) return null;
  const itemLabel = field.repeat?.itemLabel ?? "Item";
  const missing = counts.filter((n) => !n).length;
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <caption className="px-4 pt-3 text-left font-semibold text-slate-900">Share allocation</caption>
        <thead>
          <tr className="border-b border-slate-200 text-left text-slate-600">
            <th scope="col" className="px-4 py-2 font-medium">
              {itemLabel}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Shares
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Percentage
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index} className="border-b border-slate-100">
              <th scope="row" className="px-4 py-2 text-left font-normal text-slate-900">
                {personName(item) || `${itemLabel} ${index + 1}`}
              </th>
              <td className="px-4 py-2 text-right tabular-nums">{counts[index] ? formatCount(counts[index]) : "Not entered"}</td>
              <td className="px-4 py-2 text-right tabular-nums">{counts[index] ? formatPercent(percentages[index] ?? 0) : "–"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold text-slate-900">
            <th scope="row" className="px-4 py-2 text-left">
              Total
            </th>
            <td className="px-4 py-2 text-right tabular-nums">{formatCount(total)}</td>
            <td className="px-4 py-2 text-right tabular-nums">100%</td>
          </tr>
        </tfoot>
      </table>
      {missing > 0 ? (
        <p className="px-4 pb-3 text-sm text-amber-800">
          {missing === 1 ? `1 ${itemLabel.toLowerCase()} has` : `${missing} ${itemLabel.toLowerCase()}s have`} no shares yet: percentages change once
          every number is in.
        </p>
      ) : null}
    </div>
  );
}
