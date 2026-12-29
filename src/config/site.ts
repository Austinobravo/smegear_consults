/**
 * Public site configuration. Contains no secrets: everything here is shipped
 * to the browser.
 */

export type NavItem = { label: string; href: string };

export type ContactDetails = {
  email: string;
  phone: string;
  whatsapp: string;
  address: string;
  hours: string;
};

export const siteConfig = {
  name: "SME GEAR",
  tagline: "Business registration and regulatory consultancy",
  description:
    "SME GEAR helps Nigerian entrepreneurs, companies, NGOs and faith organisations register with CAC, NAFDAC, SCUML, NEPC and the Trademarks Registry, with secure online applications and clear progress tracking.",

  nav: [
    { label: "Home", href: "/" },
    { label: "Services", href: "/services" },
    { label: "About", href: "/about" },
    { label: "How It Works", href: "/how-it-works" },
    { label: "Contact", href: "/contact" },
    { label: "Track Application", href: "/track" },
  ] satisfies NavItem[],

  cta: { label: "Get Started", href: "/services" } satisfies NavItem,

  /** Signed-in customers are sent on to their account by the login page. */
  account: { label: "Sign in", href: "/login" } satisfies NavItem,
  /** Shown in place of "Sign in" while a customer is signed in. */
  dashboard: { label: "Dashboard", href: "/account" } satisfies NavItem,

  /**
   * Official contact channels. Empty values are not rendered anywhere.
   * `phone` is shown as written and dialled with spaces removed, so keep the
   * +234 prefix. `whatsapp` is digits only, in international format.
   */
  contact: {
    email: "info@smegear.com",
    phone: "+234 808 642 8872",
    whatsapp: "2348086428872",
    address: "123 Bekaji, Yola, Nigeria",
    hours: "Monday to Saturday, 8:00 am – 5:00 pm. Closed on Sundays.",
  } as ContactDetails,

  /**
   * Capabilities that ship in later phases. Calls to action check these
   * flags, so the site never links to a route that does not exist yet.
   */
  features: {
    onlineApplications: true,
    accounts: true,
    applicationTracking: true,
  },
} as const;

export type SiteConfig = typeof siteConfig;

export function hasContactDetails(contact: SiteConfig["contact"] = siteConfig.contact): boolean {
  return Object.values(contact).some((value) => value.trim() !== "");
}
