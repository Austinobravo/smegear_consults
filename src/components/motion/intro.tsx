"use client";

import { type ComponentPropsWithoutRef, useRef } from "react";

import { afterSiteLoader, EASE, gsap, MOTION_OK, SplitText, useGSAP } from "./gsap";

/**
 * Page-load entrance for hero areas. Mark descendants with:
 * - `data-intro-heading`: split into words that rise out of a mask (screen readers still get the full heading)
 * - `data-intro-item`: fades up in order
 * - `data-intro-media`: unclips from the centre while its image settles from a slight zoom
 * - `data-intro-chip`: pops in last
 *
 * On a full page load the entrance waits for the welcome loader to lift, so it
 * plays in view; until then the parts are held hidden.
 */
/**
 * A transformed word cannot show its parent's `background-clip: text`
 * gradient, so each word gets the slice of the heading's gradient that sits
 * behind it, and the heading as a whole still reads as one continuous gradient.
 * Measured at the words' resting positions, before the entrance tween starts.
 */
function sliceGradient(heading: HTMLElement, words: Element[]) {
  const box = heading.getBoundingClientRect();
  const gradient = getComputedStyle(heading).backgroundImage;
  for (const word of words as HTMLElement[]) {
    const rect = word.getBoundingClientRect();
    Object.assign(word.style, {
      backgroundImage: gradient,
      backgroundSize: `${box.width}px ${box.height}px`,
      backgroundPosition: `${box.left - rect.left}px ${box.top - rect.top}px`,
      backgroundRepeat: "no-repeat",
      backgroundClip: "text",
      webkitBackgroundClip: "text",
      color: "transparent",
    });
  }
}

export function IntroMotion({ children, ...rest }: ComponentPropsWithoutRef<"div">) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = ref.current;
      if (!root) return;
      const q = gsap.utils.selector(root);
      const mm = gsap.matchMedia();

      mm.add(MOTION_OK, (context) => {
        const parts = q("[data-intro-heading], [data-intro-item], [data-intro-media], [data-intro-chip]");
        if (parts.length) gsap.set(parts, { autoAlpha: 0 });
        return afterSiteLoader(() => context.add(() => play()));
      });

      function play() {
        const heading = q("[data-intro-heading]")[0];
        if (heading) {
          gsap.set(heading, { autoAlpha: 1 });
          SplitText.create(heading, {
            type: "words",
            mask: "words",
            aria: "auto",
            autoSplit: true,
            onSplit: (self) => {
              if (heading.hasAttribute("data-gradient-text")) sliceGradient(heading, self.words);
              return gsap.from(self.words, {
                yPercent: 110,
                duration: 0.9,
                ease: EASE,
                stagger: 0.055,
                delay: 0.05,
              });
            },
          });
        }

        // GSAP warns "target not found" for an empty list, and not every hero has every part.
        const items = q("[data-intro-item]");
        const chips = q("[data-intro-chip]");

        if (items.length)
          gsap.fromTo(
            items,
            { autoAlpha: 0, y: 24 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.8,
              ease: EASE,
              stagger: 0.1,
              delay: 0.3,
            },
          );

        q("[data-intro-media]").forEach((media) => {
          gsap.fromTo(
            media,
            { autoAlpha: 0, clipPath: "inset(10% 10% 10% 10% round 1.5rem)" },
            {
              autoAlpha: 1,
              clipPath: "inset(0% 0% 0% 0% round 1.5rem)",
              duration: 1.3,
              ease: "expo.out",
              delay: 0.15,
            },
          );
          const img = media.querySelector("img");
          if (img)
            gsap.from(img, {
              scale: 1.18,
              duration: 1.8,
              ease: "expo.out",
              delay: 0.15,
            });
        });

        if (chips.length)
          gsap.fromTo(
            chips,
            { autoAlpha: 0, y: 20, scale: 0.9 },
            {
              autoAlpha: 1,
              y: 0,
              scale: 1,
              duration: 0.7,
              ease: "back.out(1.7)",
              stagger: 0.15,
              delay: 0.9,
            },
          );
      }

      root.dataset.motionReady = "";
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <div ref={ref} data-intro="" {...rest}>
      {children}
    </div>
  );
}
