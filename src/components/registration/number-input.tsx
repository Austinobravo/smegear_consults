"use client";

import { type ComponentProps, useLayoutEffect, useRef } from "react";

import { Input } from "@/components/ui/input";
import { cleanNumberInput, groupDigits } from "@/registration-engine/numbers";

type Props = Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "inputMode"> & {
  /** The stored answer: plain digits ("1500000"), or empty. */
  value: string;
  onValueChange: (digits: string) => void;
  integer?: boolean;
  /** Show thousands separators (1,500,000) while typing. */
  grouping?: boolean;
};

/**
 * A number typed as text, so it can show separators and take pasted
 * "500,000". The stored value is plain digits. When separators are added or
 * removed, the cursor stays after the same digit instead of jumping to the end.
 */
export function NumberInput({ value, onValueChange, integer = false, grouping = false, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  /** Digits (and point) before the cursor at the last edit, to put the cursor back after re-formatting. */
  const caret = useRef<number | null>(null);
  const shown = grouping ? groupDigits(value) : value;

  useLayoutEffect(() => {
    const input = ref.current;
    const keep = caret.current;
    caret.current = null;
    if (!input || keep === null || document.activeElement !== input) return;
    let position = 0;
    for (let seen = 0; position < shown.length && seen < keep; position++) {
      if (shown[position] !== ",") seen++;
    }
    input.setSelectionRange(position, position);
  });

  return (
    <Input
      {...props}
      ref={ref}
      type="text"
      inputMode={integer ? "numeric" : "decimal"}
      autoComplete="off"
      value={shown}
      onChange={(event) => {
        const text = event.target.value;
        const cursor = event.target.selectionStart ?? text.length;
        caret.current = cleanNumberInput(text.slice(0, cursor), integer).length;
        onValueChange(cleanNumberInput(text, integer));
      }}
    />
  );
}
