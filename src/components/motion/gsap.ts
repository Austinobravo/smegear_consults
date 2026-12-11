"use client";

import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText, Flip);

/** Animations only run inside this media query; reduced-motion visitors get the static page. */
export const MOTION_OK = "(prefers-reduced-motion: no-preference)";

export const EASE = "power3.out";

/** Fired on `window` when the welcome loader starts lifting away. */
export const LOADER_DONE = "smegear:loader-done";

/**
 * Runs `start` once the welcome loader (site-loader.tsx) begins to leave, or
 * straight away when there is no loader on screen (client-side navigation,
 * reduced motion). Page entrances use it so they play in view, not behind the
 * loader. A timeout guarantees `start` runs even if the loader fails.
 * Returns a cleanup function.
 */
export function afterSiteLoader(start: () => void): () => void {
  const loader = document.querySelector<HTMLElement>("[data-site-loader]:not([data-done])");
  if (!loader || getComputedStyle(loader).display === "none") {
    start();
    return () => {};
  }
  let fired = false;
  const go = () => {
    if (fired) return;
    fired = true;
    window.removeEventListener(LOADER_DONE, go);
    window.clearTimeout(timer);
    start();
  };
  window.addEventListener(LOADER_DONE, go);
  const timer = window.setTimeout(go, 5000);
  return () => {
    fired = true;
    window.removeEventListener(LOADER_DONE, go);
    window.clearTimeout(timer);
  };
}

export { Flip, gsap, ScrollTrigger, SplitText, useGSAP };
