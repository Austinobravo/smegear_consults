import type { Permission } from "@/lib/rbac/permissions";

export type AdminNavItem = { href: string; label: string; icon: "dashboard" | "applications" | "messages" | "new" | "customers" | "staff" | "keys" | "audit" | "privacy" | "deliveries" | "settings" | "whatsapp" | "followups" | "calendar" | "operations" | "management"; permission?: Permission };

/** The staff portal's sections; each shows only to staff with its permission (pages check again). */
export const ADMIN_NAV: readonly AdminNavItem[] = [
  { href: "/admin", label: "Dashboard", icon: "dashboard" },
  { href: "/admin/applications", label: "Applications", icon: "applications", permission: "registrations.read" },
  { href: "/admin/communications", label: "Communications", icon: "messages", permission: "registrations.read" },
  { href: "/admin/follow-ups", label: "Follow-ups", icon: "followups", permission: "registrations.read" },
  { href: "/admin/operations", label: "Operations", icon: "operations", permission: "analytics.read" },
  { href: "/admin/applications/new", label: "New application", icon: "new", permission: "registrations.create_on_behalf" },
  { href: "/admin/customers", label: "Customers", icon: "customers", permission: "registrations.read" },
  { href: "/admin/staff", label: "Staff", icon: "staff", permission: "staff.manage" },
  { href: "/admin/api-keys", label: "API keys", icon: "keys", permission: "api_keys.manage" },
  { href: "/admin/privacy", label: "Privacy requests", icon: "privacy", permission: "privacy.manage" },
  { href: "/admin/deliveries", label: "Deliveries", icon: "deliveries", permission: "notifications.manage" },
  { href: "/admin/settings/notifications", label: "Notification settings", icon: "settings", permission: "notifications.settings" },
  { href: "/admin/settings/whatsapp", label: "WhatsApp", icon: "whatsapp", permission: "notifications.settings" },
  { href: "/admin/settings/follow-ups", label: "Follow-up settings", icon: "calendar", permission: "followups.settings" },
  { href: "/admin/settings/management", label: "Management alerts", icon: "management", permission: "management.alerts" },
  { href: "/admin/audit", label: "Audit log", icon: "audit", permission: "audit.read" },
];
