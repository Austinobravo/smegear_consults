import type { FullConfig } from "@playwright/test";

import { serviceCatalogue } from "../../src/registration-engine/catalogue";

/**
 * Requests every route once before the tests run, so first-hit costs (cache
 * fills, or on-demand compilation when pointed at a dev server) never count
 * against assertion timeouts.
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) return;
  const routes = [
    "/",
    "/services",
    "/about",
    "/how-it-works",
    "/contact",
    "/track",
    "/services/not-a-service",
    ...serviceCatalogue.map((s) => `/services/${s.slug}`),
  ];
  for (const route of routes) {
    await fetch(new URL(route, baseURL)).catch(() => undefined);
  }
}
