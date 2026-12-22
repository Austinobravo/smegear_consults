import type { z } from "@/lib/zod";

import type { ServiceSlug } from "@/registration-engine/catalogue";

import { cacBusinessNameSchema } from "./cac-business-name";
import { cacCompanySchema } from "./cac-company";
import { exportLicenseSchema } from "./export-license";
import { nafdacSchema } from "./nafdac";
import { ngoSchema } from "./ngo";
import { scumlSchema } from "./scuml";
import { tinSchema } from "./tin";
import { trademarkSchema } from "./trademark";

/** The strict submission schema of every service: the server's validation authority. */
export const submissionSchemas = {
  "cac-business-name": cacBusinessNameSchema,
  "cac-company": cacCompanySchema,
  "ngo-church-mosque-association": ngoSchema,
  scuml: scumlSchema,
  trademark: trademarkSchema,
  nafdac: nafdacSchema,
  "export-license": exportLicenseSchema,
  "tin-registration": tinSchema,
} satisfies Record<ServiceSlug, z.ZodType>;

export type SubmissionData<S extends ServiceSlug> = z.output<(typeof submissionSchemas)[S]>;
