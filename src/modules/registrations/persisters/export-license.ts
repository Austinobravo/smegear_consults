import "server-only";

import type { ExportLicenseData } from "../schemas/export-license";
import type { PersistContext } from "./context";

export async function persistExportLicense(ctx: PersistContext, data: ExportLicenseData) {
  await ctx.address("COMPANY", data.companyAddress);
  await ctx.person({
    position: 0,
    partyRole: "SIGNATORY",
    fullName: data.fullName,
    email: data.email,
    phone: data.phone,
    dateOfBirth: data.dateOfBirth,
    nin: data.nin,
    bvn: data.bvn,
  });
  ctx.attachFiles([], data);
}
