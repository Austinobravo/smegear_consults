import Image from "next/image";
import type { ReactNode } from "react";

import { Reveal } from "@/components/motion/reveal";
import type { Photo } from "@/config/imagery";

/** The banner at the top of each customer-portal page: title, actions and a photo that lifts in. */
export function PortalHeader({
  eyebrow,
  title,
  description,
  photo,
  children,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  photo: Photo;
  children?: ReactNode;
}) {
  return (
    <Reveal y={24} className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg">
      <div className="absolute inset-y-0 right-0 hidden w-2/5 md:block">
        <Image src={photo.src} alt={photo.alt} fill sizes="40vw" className="object-cover" priority />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-brand-900 via-brand-900/40 to-transparent" />
      </div>
      <div className="relative flex flex-col gap-3 p-6 sm:p-8 md:max-w-[62%]">
        {eyebrow ? <p className="text-sm font-semibold tracking-wide text-accent-300 uppercase">{eyebrow}</p> : null}
        <h1 className="text-3xl font-bold tracking-tight text-balance text-white sm:text-4xl">{title}</h1>
        {description ? <div className="text-brand-100">{description}</div> : null}
        {children ? <div className="mt-2 flex flex-wrap gap-3">{children}</div> : null}
      </div>
    </Reveal>
  );
}
