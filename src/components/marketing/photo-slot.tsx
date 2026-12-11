import Image from "next/image";
import type { ReactNode } from "react";

import { Parallax } from "@/components/motion/parallax";
import type { Photo } from "@/config/imagery";
import { cn } from "@/lib/utils";

/** Renders a licensed photo cropped to its frame, or the given fallback when the slot is empty. */
export function PhotoSlot({
  photo,
  fallback = null,
  className,
  sizes,
  preload = false,
  parallax = true,
  intro = false,
  children,
}: {
  photo: Photo | null;
  fallback?: ReactNode;
  className?: string;
  sizes: string;
  preload?: boolean;
  /** Drift the image slightly while scrolling. */
  parallax?: boolean;
  /** Part of a page-load entrance (see IntroMotion). */
  intro?: boolean;
  /** Overlays positioned inside the frame. */
  children?: ReactNode;
}) {
  if (!photo) return <>{fallback}</>;

  const image = (
    <Image
      src={photo.src}
      alt={photo.alt}
      width={photo.width}
      height={photo.height}
      sizes={sizes}
      preload={preload}
      style={photo.position ? { objectPosition: photo.position } : undefined}
      className={cn("h-full w-full object-cover", parallax && "motion-safe:scale-115")}
    />
  );

  return (
    <div
      data-intro-media={intro ? "" : undefined}
      className={cn("relative overflow-hidden rounded-3xl bg-slate-200 shadow-xl", className)}
    >
      {parallax ? <Parallax className="h-full w-full">{image}</Parallax> : image}
      {children}
    </div>
  );
}
