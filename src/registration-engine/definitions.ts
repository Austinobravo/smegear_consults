import type { ServiceSlug } from "./catalogue";
import { cacBusinessNameDefinition } from "./services/cac-business-name";
import { cacCompanyDefinition } from "./services/cac-company";
import { exportLicenseDefinition } from "./services/export-license";
import { nafdacDefinition } from "./services/nafdac";
import { ngoDefinition } from "./services/ngo";
import { scumlDefinition } from "./services/scuml";
import { tinDefinition } from "./services/tin";
import { trademarkDefinition } from "./services/trademark";
import type { ServiceDefinition } from "./types";

/** Every service's form definition, by slug (isomorphic). */
export const serviceDefinitions: Record<ServiceSlug, ServiceDefinition> = {
  "cac-business-name": cacBusinessNameDefinition,
  "cac-company": cacCompanyDefinition,
  "ngo-church-mosque-association": ngoDefinition,
  scuml: scumlDefinition,
  trademark: trademarkDefinition,
  nafdac: nafdacDefinition,
  "export-license": exportLicenseDefinition,
  "tin-registration": tinDefinition,
};

export function getServiceDefinition(slug: ServiceSlug): ServiceDefinition {
  return serviceDefinitions[slug];
}
