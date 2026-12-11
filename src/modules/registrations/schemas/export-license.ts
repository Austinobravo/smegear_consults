import { z } from "@/lib/zod";

import { addressText, bvn, dateOfBirth, email, fullName, nin, phone, uploadIds } from "./common";

export const exportLicenseSchema = z.strictObject({
  companyAddress: addressText,
  certificateOfIncorporation: uploadIds(1),
  statusReport: uploadIds(1),
  memorandum: uploadIds(1),
  boardResolutionLetter: uploadIds(1),
  boardResolutionPdf: uploadIds(1),
  directorSignatures: uploadIds(10),
  companySeal: uploadIds(1),
  fullName,
  email,
  phone,
  dateOfBirth: dateOfBirth(),
  nin,
  bvn,
});

export type ExportLicenseData = z.output<typeof exportLicenseSchema>;
