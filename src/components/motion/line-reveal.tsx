"use client";

import { type ComponentPropsWithoutRef, useRef } from "react";

import { gsap, MOTION_OK, SplitText, useGSAP } from "./gsap";

/**
 * Splits text into lines that rise out of a mask as it scrolls through the
 * viewport (scrubbed). The split is responsive: SplitText re-splits on resize
 * and after web fonts load, so lines always match the current layout.
 *
 * Screen readers read a hidden plain copy; only the visual copy is split (an
 * aria-label is not allowed on a paragraph, so SplitText's own labelling can't be used).
 */
export function LineReveal({
  as: Tag = "p",
  children,
  ...rest
}: ComponentPropsWithoutRef<"p"> & { as?: "p" | "h2" | "blockquote" }) {
  const ref = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      const el = ref.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        SplitText.create(el, {
          type: "lines",
          mask: "lines",
          aria: "none",
          autoSplit: true,
          onSplit: (self) =>
            gsap.from(self.lines, {
              yPercent: 105,
              autoAlpha: 0,
              stagger: 0.12,
              ease: "power2.out",
              scrollTrigger: { trigger: el, start: "top 85%", end: "bottom 55%", scrub: 0.8 },
            }),
        });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  const Element = Tag as "p";
  return (
    <Element data-line-reveal="" {...rest}>
      <span className="sr-only">{children}</span>
      <span ref={ref} aria-hidden="true" className="block">
        {children}
      </span>
    </Element>
  );
}
