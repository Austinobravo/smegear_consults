"use client";

import { type ReactNode, useRef } from "react";

import { gsap, MOTION_OK, useGSAP } from "./gsap";

/**
 * Drifts its child gently against the scroll direction. The child is scaled up
 * slightly (motion-safe only) so the drift never exposes the frame's edges.
 */
export function Parallax({
  children,
  amount = 7,
  className,
}: {
  children: ReactNode;
  amount?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const frame = ref.current;
      const target = frame?.firstElementChild;
      if (!frame || !target) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        gsap.fromTo(
          target,
          { yPercent: -amount },
          {
            yPercent: amount,
            ease: "none",
            scrollTrigger: {
              trigger: frame,
              start: "top bottom",
              end: "bottom top",
              scrub: true,
            },
          },
        );
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
