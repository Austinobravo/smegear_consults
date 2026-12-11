import type { ComponentProps, ReactNode } from "react";

import { IntroMotion } from "@/components/motion/intro";
import { Reveal } from "@/components/motion/reveal";
import type { Photo } from "@/config/imagery";
import { cn } from "@/lib/utils";

import { PhotoSlot } from "./photo-slot";

export function Container({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8", className)} {...props} />;
}

export function Section({ className, children, ...props }: ComponentProps<"section">) {
  return (
    <section className={cn("py-16 sm:py-20 lg:py-24", className)} {...props}>
      <Container>{children}</Container>
    </section>
  );
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  align = "center",
  className,
}: {
  id?: string;
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  align?: "center" | "left";
  className?: string;
}) {
  return (
    <Reveal
      className={cn(
        "flex max-w-3xl flex-col gap-3",
        align === "center" && "mx-auto items-center text-center",
        className,
      )}
    >
      {eyebrow ? <p className="text-sm font-semibold tracking-wide text-accent-700 uppercase">{eyebrow}</p> : null}
      <h2 id={id} className="text-3xl font-bold tracking-tight sm:text-4xl">
        {title}
      </h2>
      {description ? <p className="text-base leading-relaxed text-slate-600 sm:text-lg">{description}</p> : null}
    </Reveal>
  );
}

/** Page-level header for inner marketing pages, with an optional photo beside the text. */
export function PageHero({
  eyebrow,
  title,
  description,
  photo = null,
  children,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  photo?: Photo | null;
  children?: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden bg-brand-800 text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.12] [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:22px_22px]"
      />
      <div
        aria-hidden="true"
        className="absolute -right-32 -bottom-48 size-[28rem] rounded-full bg-brand-500/40 blur-3xl"
      />
      <Container className="relative py-14 sm:py-18">
        <IntroMotion className={cn("grid items-center gap-10", photo && "lg:grid-cols-[1.25fr_1fr]")}>
          <div className="flex max-w-3xl flex-col gap-4">
            {eyebrow ? (
              <p data-intro-item="" className="text-sm font-semibold tracking-wide text-accent-400 uppercase">
                {eyebrow}
              </p>
            ) : null}
            <h1 data-intro-heading="" className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              {title}
            </h1>
            {description ? (
              <p data-intro-item="" className="text-base leading-relaxed text-brand-100 sm:text-lg">
                {description}
              </p>
            ) : null}
            {children ? <div data-intro-item="">{children}</div> : null}
          </div>
          <PhotoSlot
            photo={photo}
            intro
            preload
            parallax={false}
            sizes="(min-width: 1024px) 40vw, 100vw"
            className="aspect-[16/10] ring-1 ring-white/15 lg:aspect-[4/3]"
          />
        </IntroMotion>
      </Container>
    </div>
  );
}
