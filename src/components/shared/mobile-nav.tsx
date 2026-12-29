"use client";

import { ArrowRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";

import { EASE, gsap, MOTION_OK, useGSAP } from "@/components/motion/gsap";
import { Button } from "@/components/ui/button";
import type { NavItem } from "@/config/site";
import { cn } from "@/lib/utils";

import { Logo } from "./logo";
import { isActivePath } from "./nav-links";

/** `account` is the sign-in or dashboard link, rendered by the server (it depends on the session). */
type MobileNavProps = { items: readonly NavItem[]; cta: NavItem; account?: ReactNode };

const ITEMS = "[data-menu-item]";

/**
 * Full-height menu for small screens; a modal dialog, so focus is trapped while open.
 * With motion allowed, the panel slides in from the right and its links cascade in; closing
 * (Escape, the backdrop, the close button or a link) plays the same in reverse before the
 * dialog unmounts. Reduced-motion visitors get the menu instantly.
 */
export function MobileNav({ items, cta, account }: MobileNavProps) {
  const [open, setOpen] = useState(false);
  const overlay = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closing = useRef<gsap.core.Timeline | null>(null);

  useGSAP(
    () => {
      if (!open) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const root = panel.current;
        if (!root || !overlay.current) return;
        gsap
          .timeline({ defaults: { ease: EASE } })
          .fromTo(overlay.current, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
          .fromTo(root, { xPercent: 100 }, { xPercent: 0, duration: 0.5 }, 0)
          .fromTo(root.querySelector("[data-menu-close]"), { rotate: -90, scale: 0.6 }, { rotate: 0, scale: 1, duration: 0.45 }, 0.15)
          .fromTo(root.querySelectorAll(ITEMS), { autoAlpha: 0, x: 32 }, { autoAlpha: 1, x: 0, duration: 0.45, stagger: 0.05 }, 0.18);
      });
      return () => mm.revert();
    },
    { dependencies: [open] },
  );

  function close() {
    if (closing.current) return;
    const root = panel.current;
    if (!root || !overlay.current || !window.matchMedia(MOTION_OK).matches) {
      setOpen(false);
      return;
    }
    closing.current = gsap
      .timeline({
        defaults: { ease: "power2.in" },
        onComplete: () => {
          closing.current = null;
          setOpen(false);
        },
      })
      .to(root.querySelectorAll(ITEMS), { autoAlpha: 0, x: 24, duration: 0.18, stagger: { each: 0.025, from: "end" } }, 0)
      .to(root, { xPercent: 100, duration: 0.32 }, 0.08)
      .to(overlay.current, { autoAlpha: 0, duration: 0.3 }, 0.08);
  }

  function onOpenChange(next: boolean) {
    if (next) {
      closing.current?.kill();
      closing.current = null;
      setOpen(true);
    } else {
      close();
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
          <Menu aria-hidden="true" className="size-6!" />
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay ref={overlay} className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] lg:hidden" />
        <DialogPrimitive.Content
          ref={panel}
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col bg-white shadow-2xl focus:outline-none lg:hidden"
        >
          <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
            <DialogPrimitive.Title className="sr-only">Main menu</DialogPrimitive.Title>
            <Logo />
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close menu" data-menu-close="">
                <X aria-hidden="true" className="size-6!" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <MobileLinks items={items} cta={cta} account={account} onNavigate={close} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// Rendered only while the menu is open, so reading the pathname never blocks prerendering.
function MobileLinks({ items, cta, account, onNavigate }: MobileNavProps & { onNavigate: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 overflow-y-auto p-4">
      {items.map((item) => {
        const active = isActivePath(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            data-menu-item=""
            className={cn(
              "group flex items-center justify-between rounded-lg border-l-4 border-transparent px-3 py-3 text-base font-medium text-slate-800 transition-colors hover:bg-slate-100",
              active && "border-accent-500 bg-brand-50 text-brand-800",
            )}
          >
            {item.label}
            <ArrowRight
              aria-hidden="true"
              className="size-4 -translate-x-1 text-slate-400 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
            />
          </Link>
        );
      })}
      {account ? (
        // Following the link inside closes the menu, like the other links.
        <div className="mt-4 flex flex-col" data-menu-item="" onClickCapture={onNavigate}>
          {account}
        </div>
      ) : null}
      <Button asChild variant="accent" size="lg" className={account ? "mt-2" : "mt-4"} data-menu-item="">
        <Link href={cta.href} onClick={onNavigate}>
          {cta.label}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </nav>
  );
}
