"use client";

import { type ComponentPropsWithoutRef, useRef } from "react";

import { EASE, gsap, MOTION_OK, ScrollTrigger, useGSAP } from "./gsap";

type RevealProps = ComponentPropsWithoutRef<"div"> & {
  /** Element to render. Use `ul`/`ol` to keep list semantics when staggering list items. */
  as?: "div" | "ul" | "ol" | "dl";
  /** Animate each direct child in turn as it scrolls into view, instead of the whole block. */
  stagger?: boolean;
  /** Starting vertical offset in pixels. */
  y?: number;
  delay?: number;
};

/**
 * Fades and lifts content into place as it scrolls into view (once).
 * Server components pass their markup as children, so only this wrapper ships to the client.
 */
export function Reveal({ as: Tag = "div", stagger = false, y = 32, delay = 0, children, ...rest }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = ref.current;
      if (!root) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        if (stagger) {
          const items = Array.from(root.children);
          if (items.length === 0) return;
          gsap.set(items, { autoAlpha: 0, y });
          ScrollTrigger.batch(items, {
            start: "top 92%",
            once: true,
            onEnter: (batch) =>
              gsap.to(batch, {
                autoAlpha: 1,
                y: 0,
                duration: 0.75,
                ease: EASE,
                stagger: 0.09,
                delay,
                overwrite: true,
              }),
          });
        } else {
          gsap.fromTo(
            root,
            { autoAlpha: 0, y },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.9,
              ease: EASE,
              delay,
              scrollTrigger: { trigger: root, start: "top 90%", once: true },
            },
          );
        }
      });
      root.dataset.motionReady = "";
      return () => mm.revert();
    },
    { scope: ref },
  );

  // Every allowed tag accepts the same global attributes, so type them as a div.
  const Element = Tag as "div";
  return (
    <Element ref={ref} data-reveal="" {...rest}>
      {children}
    </Element>
  );
}
