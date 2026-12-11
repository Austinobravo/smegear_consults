"use client";

import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { Toast as ToastPrimitive } from "radix-ui";
import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

type ToastVariant = "info" | "success" | "error";
type ToastItem = { id: number; title: string; description?: string; variant: ToastVariant };

// Minimal module-level store so any client component can raise a notification.
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const EMPTY: ToastItem[] = [];

export function toast(input: { title: string; description?: string; variant?: ToastVariant }) {
  items = [...items, { id: nextId++, title: input.title, description: input.description, variant: input.variant ?? "info" }].slice(-3);
  emit();
}

function dismiss(id: number) {
  items = items.filter((item) => item.id !== id);
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const icons = { info: Info, success: CircleCheck, error: CircleAlert };

/** Mount once in the root layout. Errors are announced assertively. */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribe, () => items, () => EMPTY);

  return (
    <ToastPrimitive.Provider swipeDirection="right" duration={6000}>
      {toasts.map((item) => {
        const Icon = icons[item.variant];
        return (
          <ToastPrimitive.Root
            key={item.id}
            type={item.variant === "error" ? "foreground" : "background"}
            onOpenChange={(open) => !open && dismiss(item.id)}
            className={cn(
              "flex items-start gap-3 rounded-xl border bg-white p-4 shadow-lg data-[state=open]:animate-fade-in data-[swipe=move]:translate-x-(--radix-toast-swipe-move-x)",
              item.variant === "error" ? "border-red-200" : "border-slate-200",
            )}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-5 shrink-0",
                item.variant === "success" && "text-emerald-600",
                item.variant === "error" && "text-red-600",
                item.variant === "info" && "text-brand-600",
              )}
            />
            <div className="flex-1">
              <ToastPrimitive.Title className="text-sm font-semibold text-slate-900">{item.title}</ToastPrimitive.Title>
              {item.description ? (
                <ToastPrimitive.Description className="mt-0.5 text-sm text-slate-600">
                  {item.description}
                </ToastPrimitive.Description>
              ) : null}
            </div>
            <ToastPrimitive.Close className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
              <X aria-hidden="true" className="size-4" />
              <span className="sr-only">Dismiss notification</span>
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
      <ToastPrimitive.Viewport className="fixed right-0 bottom-0 z-[100] flex w-full max-w-sm flex-col gap-2 p-4 outline-none" />
    </ToastPrimitive.Provider>
  );
}
