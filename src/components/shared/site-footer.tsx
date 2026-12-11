import { cacheLife } from "next/cache";
import Link from "next/link";

import { siteConfig } from "@/config/site";
import { serviceCatalogue } from "@/registration-engine/catalogue";

import { ContactList } from "./contact-list";
import { Logo } from "./logo";

export function SiteFooter() {
  return (
    <footer className="bg-brand-950 text-brand-100">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2 lg:grid-cols-4 lg:px-8">
        <div className="flex flex-col gap-4">
          <Logo inverse />
          <p className="text-sm leading-relaxed text-brand-200">{siteConfig.description}</p>
        </div>

        <nav aria-labelledby="footer-services">
          <h2 id="footer-services" className="text-sm font-semibold text-white">
            Services
          </h2>
          <ul className="mt-4 flex flex-col gap-2.5 text-sm">
            {serviceCatalogue.map((service) => (
              <li key={service.slug}>
                <Link href={`/services/${service.slug}`} className="text-brand-200 hover:text-white">
                  {service.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-labelledby="footer-company">
          <h2 id="footer-company" className="text-sm font-semibold text-white">
            Company
          </h2>
          <ul className="mt-4 flex flex-col gap-2.5 text-sm">
            {siteConfig.nav
              .filter((item) => item.href !== "/")
              .map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="text-brand-200 hover:text-white">
                    {item.label}
                  </Link>
                </li>
              ))}
          </ul>
        </nav>

        <div>
          <h2 className="text-sm font-semibold text-white">Contact</h2>
          <ContactList inverse className="mt-4" />
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-brand-300 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            © <CopyrightYear /> {siteConfig.name}. All rights reserved.
          </p>
          <p>Personal data is processed in line with the Nigeria Data Protection Act 2023.</p>
        </div>
      </div>
    </footer>
  );
}

// Cache Components forbids reading the clock during prerender; a long-lived
// cache entry is the documented pattern for a copyright year.
async function CopyrightYear() {
  "use cache";
  cacheLife("max");
  return <>{new Date().getFullYear()}</>;
}
