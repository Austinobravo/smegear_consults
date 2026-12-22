import { z } from "@/lib/zod";

import { fullName, line, nin, phone, uploadIds } from "./common";

const REQUIRED = "This field is required.";

/** An organisation sends its CAC documents; an individual their name, phone, NIN and state. */
export const tinSchema = z
  .strictObject({
    applicantType: z.enum(["organization", "individual"], "Choose who the TIN is for."),
    cacDocuments: uploadIds(3).optional(),
    fullName: fullName.optional(),
    phone: phone.optional(),
    nin: nin.optional(),
    state: line(80).optional(),
  })
  .superRefine((data, ctx) => {
    const required =
      data.applicantType === "organization" ? (["cacDocuments"] as const) : (["fullName", "phone", "nin", "state"] as const);
    for (const key of required) {
      if (data[key] === undefined) ctx.addIssue({ code: "custom", path: [key], message: key === "cacDocuments" ? "Upload a file." : REQUIRED });
    }
  });

export type TinData = z.output<typeof tinSchema>;
