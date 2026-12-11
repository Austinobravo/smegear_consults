import Image from "next/image";
import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * The SME GEAR logo (from the company's artwork, cleaned and trimmed in
 * `public/images/brand/`). `inverse` swaps the navy lettering for white on dark backgrounds.
 */
const LOGO = { width: 720, height: 136 } as const;

/** The gear "G" on its own, for compact spaces. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <Image
      src="/images/brand/mark.png"
      alt=""
      aria-hidden="true"
      width={128}
      height={128}
      className={cn("size-9 object-contain", className)}
    />
  );
}

export function LogoImage({
  inverse = false,
  className,
  preload = false,
}: {
  inverse?: boolean;
  className?: string;
  preload?: boolean;
}) {
  return (
    <Image
      src={inverse ? "/images/brand/logo-inverse.png" : "/images/brand/logo.png"}
      alt=""
      aria-hidden="true"
      width={LOGO.width}
      height={LOGO.height}
      preload={preload}
      sizes="200px"
      className={cn("h-8 w-auto sm:h-9", className)}
    />
  );
}

export function Logo({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  return (
    <Link href="/" className={cn("inline-flex items-center rounded-lg", className)} aria-label="SME GEAR home">
      <LogoImage inverse={inverse} preload={!inverse} />
    </Link>
  );
}
