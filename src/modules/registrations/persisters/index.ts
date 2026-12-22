import "server-only";

import type { ServiceSlug } from "@/registration-engine/catalogue";

import type { SubmissionData } from "../schemas";
import { persistCacBusinessName } from "./cac-business-name";
import { persistCacCompany } from "./cac-company";
import type { PersistContext } from "./context";
import { persistExportLicense } from "./export-license";
import { persistNafdac } from "./nafdac";
import { persistNgo } from "./ngo";
import { persistScuml } from "./scuml";
import { persistTin } from "./tin";
import { persistTrademark } from "./trademark";

type Persisters = { [S in ServiceSlug]: (ctx: PersistContext, data: SubmissionData<S>) => Promise<void> };

/** Writes a validated submission as relational rows (one per service). */
export const persisters: Persisters = {
  "cac-business-name": persistCacBusinessName,
  "cac-company": persistCacCompany,
  "ngo-church-mosque-association": persistNgo,
  scuml: persistScuml,
  trademark: persistTrademark,
  nafdac: persistNafdac,
  "export-license": persistExportLicense,
  "tin-registration": persistTin,
};

export { type DocumentLink, PersistContext } from "./context";
