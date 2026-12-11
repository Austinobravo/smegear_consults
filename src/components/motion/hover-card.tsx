"use client";

import { type ComponentPropsWithoutRef, useRef } from "react";

import { gsap, MOTION_OK, useGSAP } from "./gsap";

/**
 * A card whose hover (or keyboard focus) state is one orchestrated timeline:
 * the card lifts, its photo pushes in, the shade deepens, the icon tilts, the
 * underline draws and the arrow nudges, each on its own beat.
 *
 * Leaving reverses the same timeline, and `easeReverse` gives the way back its
 * own ease, so the card settles softly instead of replaying the entrance
 * backwards. Because easeReverse picks up from wherever the playhead is,
 * quick in-and-out movements never jump.
 *
 * Children mark parts with data-hover-media, -shade, -icon, -line and -arrow.
 */
export function HoverCard({ children, ...rest }: ComponentPropsWithoutRef<"article">) {
  const ref = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const card = ref.current;
      if (!card) return;
      const mm = gsap.matchMedia();
      mm.add(`${MOTION_OK} and (hover: hover)`, () => {
        const q = gsap.utils.selector(card);
        const part = (name: string) => q(`[data-hover-${name}]`);
        const tl = gsap.timeline({
          paused: true,
          defaults: { duration: 0.55, ease: "power3.out", easeReverse: "power2.inOut" },
        });
        tl.to(card, { y: -8, boxShadow: "0 28px 50px -18px rgba(22, 31, 90, 0.35)" }, 0)
          .to(part("media"), { scale: 1.1, duration: 0.9, ease: "expo.out", easeReverse: "power3.inOut" }, 0)
          .to(part("shade"), { opacity: 1 }, 0.05)
          .to(part("icon"), { rotate: -10, scale: 1.1, ease: "back.out(2.5)", easeReverse: "power2.in" }, 0.08)
          .fromTo(part("line"), { scaleX: 0 }, { scaleX: 1, duration: 0.45 }, 0.16)
          .to(part("arrow"), { x: 6, ease: "back.out(3)", easeReverse: "power1.in" }, 0.2);

        const enter = () => tl.timeScale(1).play();
        // The way back is a touch quicker than the way in.
        const leave = () => {
          if (card.contains(document.activeElement)) return;
          tl.timeScale(1.35).reverse();
        };
        const blur = (event: FocusEvent) => {
          if (!card.contains(event.relatedTarget as Node | null) && !card.matches(":hover")) tl.timeScale(1.35).reverse();
        };
        card.addEventListener("pointerenter", enter);
        card.addEventListener("pointerleave", leave);
        card.addEventListener("focusin", enter);
        card.addEventListener("focusout", blur);
        return () => {
          card.removeEventListener("pointerenter", enter);
          card.removeEventListener("pointerleave", leave);
          card.removeEventListener("focusin", enter);
          card.removeEventListener("focusout", blur);
        };
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <article ref={ref} {...rest}>
      {children}
    </article>
  );
}
