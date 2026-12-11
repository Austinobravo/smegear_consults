"use client";

import Image from "next/image";
import { useRef } from "react";

import type { Photo } from "@/config/imagery";

import { Flip, gsap, MOTION_OK, useGSAP } from "./gsap";

type Props = {
  feature: Photo;
  others: readonly Photo[];
  caption: { title: string; text: string };
};

/**
 * Scroll-scrubbed bento gallery. A 3x3 photo grid pins to the screen; scrolling
 * grows the centre photo until it fills the viewport while the others are
 * pushed out past the edges, then the caption appears over it.
 *
 * Built with Flip: the grid's final layout (every track 100vw x 100vh) is
 * measured once, then the move between the two layouts is scrubbed by scroll.
 * It is rebuilt on resize. With reduced motion it stays a still bento grid.
 */
export function BentoGallery({ feature, others, caption }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const wrap = wrapRef.current;
      const grid = gridRef.current;
      if (!wrap || !grid) return;
      const mm = gsap.matchMedia();

      mm.add(MOTION_OK, () => {
        let ctx: gsap.Context | null = null;
        const build = () => {
          ctx?.revert();
          grid.classList.remove("bento--final");
          ctx = gsap.context(() => {
            const items = grid.querySelectorAll<HTMLElement>("[data-bento-item]");
            grid.classList.add("bento--final");
            const state = Flip.getState(items);
            grid.classList.remove("bento--final");
            const flip = Flip.to(state, { simple: true, ease: "expoScale(1, 5)" });
            const tl = gsap.timeline({
              scrollTrigger: { trigger: grid, start: "center center", end: "+=120%", scrub: true, pin: wrap },
            });
            tl.add(flip).fromTo(
              wrap.querySelector("[data-bento-caption]"),
              { autoAlpha: 0, y: 30 },
              { autoAlpha: 1, y: 0, duration: 0.25, ease: "power2.out" },
              ">-0.1",
            );
            return () => gsap.set(items, { clearProps: "all" });
          });
        };
        build();
        let resizeTimer: number | undefined;
        const onResize = () => {
          window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(build, 200);
        };
        window.addEventListener("resize", onResize);
        return () => {
          window.removeEventListener("resize", onResize);
          window.clearTimeout(resizeTimer);
          ctx?.revert();
        };
      });
      return () => mm.revert();
    },
    { scope: wrapRef },
  );

  // Eight photos around the feature, in grid order: top row, middle sides, bottom row.
  const cells = [...others.slice(0, 4), feature, ...others.slice(4, 8)];

  return (
    <div ref={wrapRef} className="relative flex h-svh items-center justify-center overflow-hidden bg-brand-950">
      <div ref={gridRef} className="bento">
        {cells.map((photo, index) => {
          const isFeature = photo === feature;
          return (
            <div
              key={photo.src}
              data-bento-item=""
              className="relative overflow-hidden rounded-2xl bg-brand-900 [.bento--final_&]:rounded-none"
              style={{ gridArea: isFeature ? "f" : `c${index}` }}
            >
              <Image
                src={photo.src}
                alt={isFeature ? photo.alt : ""}
                fill
                sizes={isFeature ? "100vw" : "(min-width: 1024px) 25vw, 33vw"}
                className="object-cover"
                style={{ objectPosition: photo.position }}
              />
            </div>
          );
        })}
      </div>
      <div
        data-bento-caption=""
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-brand-950/90 via-brand-950/50 to-transparent px-6 pt-24 pb-14 text-center"
      >
        <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl">{caption.title}</h2>
        <p className="mx-auto mt-3 max-w-xl text-base text-brand-100 sm:text-lg">{caption.text}</p>
      </div>
    </div>
  );
}
