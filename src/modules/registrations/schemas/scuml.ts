import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";

import {
  addressText,
  bvn,
  dateOfBirth,
  email,
  fullName,
  line,
  nin,
  nuban,
  phone,
  rcNumber,
  tin,
  uploadIds,
} from "./common";

export const scumlSchema = z.strictObject({
  rcNumber,
  tin,
  companyAddress: addressText,
  cacDocument: uploadIds(3),
  fullName,
  nin,
  bvn,
  dateOfBirth: dateOfBirth(),
  phone,
  email,
  bankName: line(80),
  accountNumber: nuban,
  accountName: line(LIMITS.orgName),
});

export type ScumlData = z.output<typeof scumlSchema>;
