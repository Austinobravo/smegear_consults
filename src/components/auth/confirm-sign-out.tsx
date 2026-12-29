"use client";

import type { ComponentProps, ReactNode } from "react";

import { SubmitButton } from "@/components/auth/form-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type ConfirmSignOutProps = {
  /** The Server Action that signs out; it only runs once the person confirms. */
  action: () => Promise<void>;
  /** What the trigger button shows (icon and label). */
  children: ReactNode;
  title?: string;
  description?: string;
  confirmLabel?: string;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
};

/** A sign-out button that asks first, so a stray click does not end the session. */
export function ConfirmSignOut({
  action,
  children,
  title = "Sign out?",
  description = "You will need your email and password to sign in again.",
  confirmLabel = "Sign out",
  variant = "outline",
  size,
}: ConfirmSignOutProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant={variant} size={size}>
          {children}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form action={action}>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Stay signed in
              </Button>
            </DialogClose>
            <SubmitButton className="w-full sm:w-auto">{confirmLabel}</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
