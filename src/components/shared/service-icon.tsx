import { BadgeCheck, Building2, FlaskConical, HandHeart, type LucideIcon, Receipt, ShieldCheck, Ship, Store } from "lucide-react";

import type { ServiceIcon as ServiceIconName } from "@/registration-engine/catalogue";

const icons: Record<ServiceIconName, LucideIcon> = {
  store: Store,
  building: Building2,
  "hand-heart": HandHeart,
  "shield-check": ShieldCheck,
  "badge-check": BadgeCheck,
  flask: FlaskConical,
  ship: Ship,
  receipt: Receipt,
};

export function ServiceIcon({ name, className }: { name: ServiceIconName; className?: string }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" className={className} />;
}
