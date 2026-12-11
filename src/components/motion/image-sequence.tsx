"use client";

import { useRef } from "react";

import { gsap, MOTION_OK, ScrollTrigger, useGSAP } from "./gsap";

/** Frames rendered by scripts/build-image-sequence.mjs. */
const FRAME_COUNT = 64;
const FRAME_SIZE = { width: 960, height: 600 } as const;
const frameSrc = (index: number) => `/images/sequence/frame-${String(index).padStart(3, "0")}.webp`;

type Stage = { title: string; text: string };

/**
 * Scroll-driven image sequence. The section pins, and scrolling scrubs through
 * pre-rendered frames drawn on a canvas, while the matching stage of the
 * process is highlighted beside it. Frames are only downloaded when the
 * section comes near the viewport.
 *
 * The stages are a real ordered list; the canvas is decorative. With reduced
 * motion the first frame and the list are shown as a still layout.
 */
export function ImageSequence({ stages, heading }: { stages: readonly Stage[]; heading: string }) {
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useGSAP(
    () => {
      const root = rootRef.current;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!root || !canvas || !context) return;
      const mm = gsap.matchMedia();

      mm.add(MOTION_OK, () => {
        const frames: HTMLImageElement[] = [];
        const playhead = { frame: 0 };
        let requested = false;

        const draw = () => {
          const index = Math.round(playhead.frame);
          // Fall back to the nearest earlier frame that has finished loading.
          for (let i = index; i >= 0; i--) {
            const image = frames[i];
            if (image?.complete && image.naturalWidth) {
              context.drawImage(image, 0, 0, FRAME_SIZE.width, FRAME_SIZE.height);
              break;
            }
          }
          const stage = String(Math.min(stages.length - 1, Math.floor((index / FRAME_COUNT) * stages.length)));
          if (root.dataset.stage === stage) return;
          root.dataset.stage = stage;
          root.querySelectorAll<HTMLElement>("[data-seq-stage], [data-seq-dot]").forEach((el) => {
            el.toggleAttribute("data-active", (el.dataset.seqStage ?? el.dataset.seqDot) === stage);
          });
        };

        const load = () => {
          if (requested) return;
          requested = true;
          for (let i = 0; i < FRAME_COUNT; i++) {
            const image = new Image();
            image.decoding = "async";
            image.src = frameSrc(i);
            if (i === 0 || i === Math.round(playhead.frame)) image.onload = draw;
            frames.push(image);
          }
        };

        ScrollTrigger.create({ trigger: root, start: "top bottom+=100%", once: true, onEnter: load });
        gsap.to(playhead, {
          frame: FRAME_COUNT - 1,
          ease: "none",
          onUpdate: draw,
          scrollTrigger: { trigger: root, start: "top top", end: "+=250%", scrub: 0.5, pin: true },
        });
        draw();
        return () => {
          delete root.dataset.stage;
          root.querySelectorAll("[data-active]").forEach((el) => el.removeAttribute("data-active"));
        };
      });
      return () => mm.revert();
    },
    { scope: rootRef },
  );

  return (
    <section ref={rootRef} aria-labelledby="sequence-heading" className="relative overflow-hidden bg-slate-50">
      <div className="mx-auto grid min-h-svh w-full max-w-7xl items-center gap-8 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.35fr] lg:gap-14 lg:px-8">
        <div className="flex flex-col gap-6">
          <h2 id="sequence-heading" className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            {heading}
          </h2>
          <ol className="flex flex-col gap-4">
            {stages.map((stage, index) => (
              <li
                key={stage.title}
                data-seq-stage={index}
                className="relative rounded-2xl border border-slate-200 bg-white p-5 transition-[box-shadow,border-color,translate] duration-500 data-[active]:translate-x-2 data-[active]:border-accent-400 data-[active]:shadow-lg"
              >
                <p className="flex items-center gap-3 text-lg font-bold text-slate-900">
                  <span className="flex size-8 items-center justify-center rounded-full bg-brand-50 text-sm text-brand-700">
                    {index + 1}
                  </span>
                  {stage.title}
                </p>
                <p className="mt-2 text-slate-700">{stage.text}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="relative overflow-hidden rounded-3xl bg-brand-900 shadow-2xl ring-1 ring-slate-200">
          {/* The first frame doubles as the still image (reduced motion, before frames load). */}
          {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size poster under the canvas */}
          <img
            src={frameSrc(0)}
            alt=""
            width={FRAME_SIZE.width}
            height={FRAME_SIZE.height}
            loading="lazy"
            className="block aspect-[16/10] w-full object-cover"
          />
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            width={FRAME_SIZE.width}
            height={FRAME_SIZE.height}
            className="absolute inset-0 size-full"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 flex gap-1.5 bg-gradient-to-t from-brand-950/70 to-transparent p-4 pt-10"
          >
            {stages.map((stage, index) => (
              <span key={stage.title} data-seq-dot={index} className="h-1 flex-1 rounded-full bg-white/30 transition-colors duration-500 data-[active]:bg-accent-400" />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
