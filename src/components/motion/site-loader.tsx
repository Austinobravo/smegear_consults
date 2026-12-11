"use client";

import { useRef, useState } from "react";

import { LogoImage, LogoMark } from "@/components/shared/logo";

import { gsap, LOADER_DONE, MOTION_OK, SplitText, useGSAP } from "./gsap";

/** Longest the loader waits for the page to finish loading before lifting anyway. */
const MAX_WAIT_MS = 2600;

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning. Welcome to SME GEAR";
  if (hour < 17) return "Good afternoon. Welcome to SME GEAR";
  return "Good evening. Welcome to SME GEAR";
}

/**
 * Welcome screen shown once per full page load (not on in-app navigation,
 * because the site layout persists). The gear spins in, the logo and greeting
 * appear, a bar fills while the page finishes loading, then the panel lifts
 * away with a curved edge and the page's own entrance plays (LOADER_DONE).
 *
 * Purely decorative (aria-hidden): the page underneath is fully rendered and
 * reachable. It is never shown with reduced motion or without JavaScript, and
 * a CSS failsafe (globals.css) clears it if the script never takes over.
 */
export function SiteLoader() {
  const ref = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);

  useGSAP(
    () => {
      const root = ref.current;
      if (!root) return;
      const mm = gsap.matchMedia();
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        root.dataset.done = "";
        document.documentElement.style.removeProperty("overflow");
        setGone(true);
      };

      mm.add(MOTION_OK, () => {
        root.dataset.motionReady = "";
        document.documentElement.style.overflow = "hidden";
        const q = gsap.utils.selector(root);
        const curve = q("[data-loader-curve]")[0];
        const text = q("[data-loader-greeting]")[0];
        if (text) text.textContent = greeting();
        const split = text ? SplitText.create(text, { type: "chars,words", aria: "none" }) : null;

        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from(q("[data-loader-mark]"), { scale: 0.3, rotate: -200, autoAlpha: 0, duration: 1, ease: "back.out(1.6)" })
          .fromTo(
            q("[data-loader-logo]"),
            { clipPath: "inset(0% 100% 0% 0%)" },
            { clipPath: "inset(0% 0% 0% 0%)", duration: 0.8, ease: "power4.inOut" },
            0.35,
          )
          .from(split?.chars ?? [], { yPercent: 120, autoAlpha: 0, duration: 0.5, stagger: 0.018 }, 0.7)
          .to(q("[data-loader-bar]"), { scaleX: 0.85, duration: 1.2, ease: "power2.out" }, 0.2);
        // The gear keeps turning gently until the panel leaves.
        const spin = gsap.to(q("[data-loader-mark] img"), { rotate: 360, duration: 6, ease: "none", repeat: -1 });

        let exitTl: gsap.core.Timeline | null = null;
        const exit = () => {
          if (finished || exitTl) return;
          exitTl = gsap
            .timeline({ onComplete: finish })
            .to(q("[data-loader-bar]"), { scaleX: 1, duration: 0.3, ease: "power2.inOut" })
            .to(q("[data-loader-content]"), { y: -40, autoAlpha: 0, duration: 0.45, ease: "power2.in" }, "+=0.1")
            .add(() => {
              document.documentElement.style.removeProperty("overflow");
              window.dispatchEvent(new Event(LOADER_DONE));
            })
            .to(root, { yPercent: -100, duration: 0.95, ease: "power4.inOut" }, "<0.1")
            // The trailing edge bows down as the panel lifts, then straightens.
            .fromTo(
              curve,
              { attr: { d: "M0 0 H100 V0 Q50 0 0 0 Z" } },
              {
                attr: { d: "M0 0 H100 V0 Q50 100 0 0 Z" },
                duration: 0.5,
                ease: "power2.in",
                yoyo: true,
                repeat: 1,
                easeReverse: "power2.out",
              },
              "<",
            );
          spin.timeScale(3);
        };
        // Lift once the intro has played and the page has loaded, or after MAX_WAIT_MS.
        const loaded = new Promise<void>((resolve) => {
          if (document.readyState === "complete") resolve();
          else window.addEventListener("load", () => resolve(), { once: true });
        });
        const introDone = new Promise<void>((resolve) => tl.eventCallback("onComplete", () => resolve()));
        Promise.all([loaded, introDone]).then(exit);
        const timer = window.setTimeout(exit, MAX_WAIT_MS);

        return () => {
          window.clearTimeout(timer);
          split?.revert();
        };
      });

      // Reduced motion: CSS keeps the loader hidden; remove it from the page.
      if (!window.matchMedia(MOTION_OK).matches) finish();

      return () => {
        mm.revert();
        document.documentElement.style.removeProperty("overflow");
      };
    },
    { scope: ref },
  );

  if (gone) return null;

  return (
    <div
      ref={ref}
      data-site-loader=""
      aria-hidden="true"
      className="site-loader fixed inset-0 z-90 items-center justify-center bg-brand-900 text-white"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.1] [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:22px_22px]"
      />
      <div data-loader-content="" className="relative flex flex-col items-center gap-6 px-6 text-center">
        <div data-loader-mark="" className="rounded-full bg-white p-3 shadow-2xl shadow-black/30">
          <LogoMark className="size-16 sm:size-20" />
        </div>
        <div data-loader-logo="">
          <LogoImage inverse className="h-9 sm:h-11" />
        </div>
        <p data-loader-greeting="" className="text-base font-medium text-brand-100 sm:text-lg">
          Welcome to SME GEAR
        </p>
        <div className="h-1 w-48 overflow-hidden rounded-full bg-white/15">
          <div data-loader-bar="" className="h-full w-full origin-left scale-x-0 rounded-full bg-accent-400" />
        </div>
      </div>
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute top-full left-0 h-[18vh] w-full fill-brand-900"
      >
        <path data-loader-curve="" d="M0 0 H100 V0 Q50 0 0 0 Z" />
      </svg>
    </div>
  );
}
