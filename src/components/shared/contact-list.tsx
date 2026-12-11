import { Clock, Mail, MapPin, MessageCircle, Phone } from "lucide-react";

import { siteConfig } from "@/config/site";
import { cn } from "@/lib/utils";

/**
 * Official contact channels from `siteConfig.contact`. Only configured
 * channels render; nothing is ever invented.
 */
export function ContactList({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  const { email, phone, whatsapp, address, hours } = siteConfig.contact;
  const itemClass = cn("flex items-start gap-3 text-sm", inverse ? "text-brand-200" : "text-slate-700");
  const iconClass = cn("mt-0.5 size-4 shrink-0", inverse ? "text-accent-400" : "text-brand-600");
  const linkClass = inverse ? "hover:text-white" : "font-medium text-brand-700 hover:underline";

  const items = [
    email && (
      <li key="email" className={itemClass}>
        <Mail aria-hidden="true" className={iconClass} />
        <a href={`mailto:${email}`} className={linkClass}>
          {email}
        </a>
      </li>
    ),
    phone && (
      <li key="phone" className={itemClass}>
        <Phone aria-hidden="true" className={iconClass} />
        <a href={`tel:${phone.replace(/\s+/g, "")}`} className={linkClass}>
          {phone}
        </a>
      </li>
    ),
    whatsapp && (
      <li key="whatsapp" className={itemClass}>
        <MessageCircle aria-hidden="true" className={iconClass} />
        <a
          href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`}
          className={linkClass}
          target="_blank"
          rel="noopener noreferrer"
        >
          Chat on WhatsApp
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </li>
    ),
    address && (
      <li key="address" className={itemClass}>
        <MapPin aria-hidden="true" className={iconClass} />
        <address className="not-italic">{address}</address>
      </li>
    ),
    hours && (
      <li key="hours" className={itemClass}>
        <Clock aria-hidden="true" className={iconClass} />
        <span>{hours}</span>
      </li>
    ),
  ].filter(Boolean);

  if (items.length === 0) {
    return (
      <p className={cn("text-sm", inverse ? "text-brand-200" : "text-slate-600", className)}>
        Contact details will be published here shortly.
      </p>
    );
  }

  return <ul className={cn("flex flex-col gap-3", className)}>{items}</ul>;
}
