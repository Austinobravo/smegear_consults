"use client";

import { useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { gsap, MOTION_OK, SplitText, useGSAP } from "./gsap";

/**
 * Animated text replacement: when `text` changes, the old letters lift out one
 * by one and the new ones rise into place (for example a button going from
 * "Send message" to "Sending…" to "Message sent").
 *
 * Screen readers get the current text from a visually hidden copy; the
 * animated copy is aria-hidden and owned by GSAP, so React never re-renders
 * into it. With reduced motion the text simply changes.
 */
export function TextSwap({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(text);
  // Rendered once; afterwards GSAP alone updates this node.
  const [initial] = useState(text);

  // The swap in progress, so a newer change can cancel it (for example a message
  // that sends before "Sending…" has finished appearing).
  const running = useRef<{ out?: gsap.core.Timeline; into?: gsap.core.Tween; split?: SplitText }>({});

  useGSAP(
    () => {
      const el = ref.current;
      if (!el || shown.current === text) return;
      shown.current = text;
      const swap = running.current;
      swap.out?.kill();
      swap.into?.kill();
      swap.split?.revert();
      running.current = {};
      if (!window.matchMedia(MOTION_OK).matches) {
        el.textContent = text;
        return;
      }
      const out = SplitText.create(el, { type: "chars", aria: "none" });
      running.current.split = out;
      running.current.out = gsap
        .timeline()
        .to(out.chars, { yPercent: -120, autoAlpha: 0, duration: 0.22, stagger: 0.012, ease: "power2.in" })
        .add(() => {
          out.revert();
          el.textContent = text;
          const into = SplitText.create(el, { type: "chars", aria: "none" });
          running.current.split = into;
          running.current.into = gsap.from(into.chars, {
            yPercent: 120,
            autoAlpha: 0,
            duration: 0.4,
            stagger: 0.018,
            ease: "back.out(2.2)",
            onComplete: () => {
              into.revert();
              running.current = {};
            },
          });
        });
    },
    { dependencies: [text], scope: ref },
  );

  return (
    <span className={cn("relative inline-flex", className)}>
      <span className="sr-only">{text}</span>
      <span ref={ref} aria-hidden="true" className="inline-block overflow-hidden py-0.5 whitespace-nowrap">
        {initial}
      </span>
    </span>
  );
}
