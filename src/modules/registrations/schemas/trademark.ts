import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";

import { addressText, email, line, phone, uploadIds, yesNo } from "./common";

export const trademarkSchema = z
  .strictObject({
    trademarkName: line(LIMITS.orgName),
    hasLogo: yesNo,
    logo: uploadIds(1).optional(),
    cacDocuments: uploadIds(3),
    email,
    phone,
    contactAddress: addressText,
    address: addressText,
  })
  .superRefine((data, ctx) => {
    if (data.hasLogo === "yes" && !data.logo) {
      ctx.addIssue({ code: "custom", path: ["logo"], message: "Upload the logo." });
    }
  });

export type TrademarkData = z.output<typeof trademarkSchema>;
