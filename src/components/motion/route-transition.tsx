"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { LogoMark } from "@/components/shared/logo";

import { gsap, MOTION_OK } from "./gsap";

/** Curved leading edge (top) while covering, trailing edge (bottom) while revealing. */
const coverPath = (edge: number, bow: number) => `M0 100 L0 ${edge} Q50 ${edge - bow} 100 ${edge} L100 100 Z`;
const revealPath = (edge: number, bow: number) => `M0 0 L100 0 L100 ${edge} Q50 ${edge + bow} 0 ${edge} Z`;

/** Leave the overlay up at most this long if a navigation never completes. */
const STUCK_MS = 4000;

function isInternalNavigation(event: MouseEvent): URL | null {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = (event.target as Element | null)?.closest?.("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  // Same page (or an in-page #anchor): no transition.
  if (url.pathname === window.location.pathname) return null;
  // Leaving the public site (staff portal, API, auth endpoints) is a full change of context.
  if (/^\/(admin|api)(\/|$)/.test(url.pathname)) return null;
  return url;
}

/**
 * "Curve swipe" page transition for the public site. Clicking an internal link
 * sweeps a navy panel up from the bottom with a bowed leading edge while the
 * next page loads; when the new route renders, the panel continues up and off
 * the screen, its trailing edge bowing behind it.
 *
 * Navigation itself is untouched (Next.js `<Link>` still handles the click), so
 * if this component fails, links work exactly as before. Disabled with reduced motion.
 */
export function RouteTransition() {
  const pathname = usePathname();
  const overlayRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const covering = useRef<gsap.core.Timeline | null>(null);
  const stuckTimer = useRef<number | undefined>(undefined);
  const lastPath = useRef(pathname);
  const revealRef = useRef<() => void>(() => {});

  useEffect(() => {
    const overlay = overlayRef.current;
    const path = pathRef.current;
    if (!overlay || !path) return;
    const motion = window.matchMedia(MOTION_OK);

    const onClick = (event: MouseEvent) => {
      if (!motion.matches || covering.current) return;
      // Let other handlers (menus, forms) cancel first; Next.js <Link> prevents default itself.
      if (!isInternalNavigation(event)) return;
      const shape = { edge: 100, bow: 0 };
      gsap.set(overlay, { autoAlpha: 1, yPercent: 0 });
      gsap.set(overlay.querySelector("[data-transition-mark]"), { autoAlpha: 0, scale: 0.6 });
      covering.current = gsap
        .timeline({
          onUpdate: () => path.setAttribute("d", coverPath(shape.edge, shape.bow)),
        })
        .to(shape, { edge: 0, duration: 0.55, ease: "power3.inOut" })
        .to(shape, { bow: 22, duration: 0.275, ease: "power2.out" }, 0)
        .to(shape, { bow: 0, duration: 0.275, ease: "power2.in" }, 0.275)
        .to(overlay.querySelector("[data-transition-mark]"), { autoAlpha: 1, scale: 1, duration: 0.3 }, 0.35);
      window.clearTimeout(stuckTimer.current);
      stuckTimer.current = window.setTimeout(reveal, STUCK_MS);
    };

    function reveal() {
      window.clearTimeout(stuckTimer.current);
      const tl = covering.current;
      if (!tl || !overlay || !path) return;
      covering.current = null;
      const shape = { edge: 100, bow: 0 };
      const run = () =>
        gsap
          .timeline({
            onStart: () => path.setAttribute("d", revealPath(100, 0)),
            onUpdate: () => path.setAttribute("d", revealPath(shape.edge, shape.bow)),
            onComplete: () => {
              gsap.set(overlay, { autoAlpha: 0 });
            },
          })
          .to(overlay.querySelector("[data-transition-mark]"), { autoAlpha: 0, y: -20, duration: 0.2 })
          .to(shape, { edge: 0, duration: 0.6, ease: "power3.inOut" }, 0.05)
          .to(shape, { bow: 22, duration: 0.3, ease: "power2.out" }, 0.05)
          .to(shape, { bow: 0, duration: 0.3, ease: "power2.in" }, 0.35);
      // Finish covering first, so a fast navigation never reveals half-way.
      if (tl.progress() < 1) tl.eventCallback("onComplete", run);
      else run();
    }

    revealRef.current = reveal;
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      window.clearTimeout(stuckTimer.current);
    };
  }, []);

  // The new route has rendered: sweep the panel away.
  useEffect(() => {
    if (pathname === lastPath.current) return;
    lastPath.current = pathname;
    revealRef.current();
  }, [pathname]);

  return (
    <div
      ref={overlayRef}
      aria-hidden="true"
      className="pointer-events-none invisible fixed inset-0 z-80 flex items-center justify-center"
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full fill-brand-900">
        <path ref={pathRef} d={coverPath(100, 0)} />
      </svg>
      <div data-transition-mark="" className="relative rounded-full bg-white p-2.5 shadow-xl">
        <LogoMark className="size-10" />
      </div>
    </div>
  );
}
