"use client";

import { useRef } from "react";

import { cn } from "@/lib/utils";

import { gsap, MOTION_OK, useGSAP } from "./gsap";

/**
 * Oversized words that slide sideways as the page scrolls, alternate rows in
 * opposite directions. Decorative: the same information is always available
 * as real content elsewhere on the page, so the band is hidden from screen readers.
 */
export function HorizontalText({ rows, className }: { rows: readonly (readonly string[])[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = ref.current;
      if (!root) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        gsap.utils.toArray<HTMLElement>("[data-row]", root).forEach((row, index) => {
          const toLeft = index % 2 === 0;
          gsap.fromTo(
            row,
            { xPercent: toLeft ? 0 : -30 },
            {
              xPercent: toLeft ? -30 : 0,
              ease: "none",
              scrollTrigger: { trigger: root, start: "top bottom", end: "bottom top", scrub: 0.6 },
            },
          );
        });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <div ref={ref} aria-hidden="true" className={cn("flex flex-col gap-2 overflow-hidden py-10 select-none", className)}>
      {rows.map((words, index) => (
        <div key={index} data-row="" className="flex w-max gap-10 whitespace-nowrap will-change-transform">
          {[...words, ...words].map((word, i) => (
            <span
              key={`${word}-${i}`}
              className={cn(
                "text-5xl font-extrabold tracking-tight uppercase sm:text-7xl lg:text-8xl",
                i % 2 === 0 ? "text-brand-800" : "text-outline",
              )}
            >
              {word}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
