import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";
import { REGISTRATION_RULES } from "@/registration-engine/rules";
import { ORGANIZATION_TYPES } from "@/registration-engine/services/ngo";

import {
  address,
  dateOfBirth,
  duplicates,
  email,
  fullName,
  nameKey,
  nin,
  paragraph,
  phone,
  upperLine,
  uploadIds,
  yesNo,
} from "./common";

const rules = REGISTRATION_RULES.ngo;

const trustee = z.strictObject({
  fullName,
  nin,
  phone,
  email,
  residentialAddress: address,
  dateOfBirth: dateOfBirth(),
  idCard: uploadIds(1),
  passportPhoto: uploadIds(1),
  signature: uploadIds(1),
});

const organizationTypes = ORGANIZATION_TYPES.map((t) => t.value) as [string, ...string[]];

export const ngoSchema = z
  .strictObject({
    organizationType: z.enum(organizationTypes, "Choose the type of organisation."),
    organizationName: upperLine(LIMITS.orgName),
    hasReservedName: yesNo,
    proposedNames: z
      .array(z.strictObject({ name: upperLine(LIMITS.orgName) }))
      .max(rules.maxProposedNames)
      .optional(),
    officeAddress: address,
    aimsAndObjectives: paragraph(LIMITS.long, { min: 30 }),
    chairman: trustee,
    secretary: trustee,
    otherTrustees: z.array(trustee).max(rules.maxAdditionalTrustees).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.hasReservedName === "no") {
      const names = data.proposedNames ?? [];
      if (names.length < rules.minProposedNames) {
        ctx.addIssue({
          code: "custom",
          path: ["proposedNames"],
          message: `Give at least ${rules.minProposedNames} proposed names.`,
        });
      }
      for (const index of duplicates(names, (n) => nameKey(n.name))) {
        ctx.addIssue({ code: "custom", path: ["proposedNames", index, "name"], message: "This name is listed twice." });
      }
    }
    // Each trustee is a different person: the database also enforces one NIN per application.
    const trustees = [
      { path: ["chairman"], person: data.chairman },
      { path: ["secretary"], person: data.secretary },
      ...(data.otherTrustees ?? []).map((person, index) => ({ path: ["otherTrustees", index], person })),
    ];
    for (const index of duplicates(trustees, (t) => t.person.nin)) {
      ctx.addIssue({
        code: "custom",
        path: [...trustees[index]!.path, "nin"],
        message: "Another trustee has this NIN. Each trustee must be a different person.",
      });
    }
  });

export type NgoData = z.output<typeof ngoSchema>;
