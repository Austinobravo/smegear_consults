import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";

import {
  address,
  dateOfBirth,
  email,
  gender,
  line,
  nameKey,
  personNames,
  phone,
  upperLine,
  uploadIds,
} from "./common";

export const cacBusinessNameSchema = z
  .strictObject({
    ...personNames(true),
    dateOfBirth: dateOfBirth(),
    gender,
    phone,
    residentialAddress: address,
    natureOfBusiness: line(300),
    proposedName1: upperLine(LIMITS.orgName),
    proposedName2: upperLine(LIMITS.orgName),
    functionalEmail: email,
    businessAddress: address,
    ninSlip: uploadIds(1),
    passportPhoto: uploadIds(1),
    signature: uploadIds(1),
  })
  .superRefine((data, ctx) => {
    if (nameKey(data.proposedName1) === nameKey(data.proposedName2)) {
      ctx.addIssue({ code: "custom", path: ["proposedName2"], message: "Give two different names." });
    }
  });

export type CacBusinessNameData = z.output<typeof cacBusinessNameSchema>;
