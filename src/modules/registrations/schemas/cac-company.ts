import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";
import { REGISTRATION_RULES } from "@/registration-engine/rules";

import {
  address,
  dateOfBirth,
  email,
  gender,
  line,
  number,
  paragraph,
  personNames,
  phone,
  upperLine,
  uploadIds,
} from "./common";

const rules = REGISTRATION_RULES.company;

const director = z.strictObject({
  ...personNames(true),
  dateOfBirth: dateOfBirth(),
  gender,
  nationality: line(60),
  phone,
  email,
  idCard: uploadIds(1),
  signature: uploadIds(1),
  homeAddress: address,
});

const shareholder = z.strictObject({
  ...personNames(true),
  dateOfBirth: dateOfBirth({ minAgeYears: 0 }),
  gender,
  nationality: line(60),
  phone,
  email,
  meansOfIdentification: uploadIds(1),
  signature: uploadIds(1),
  sharesAllotted: number({ integer: true, min: 1, max: rules.maxSharesPerShareholder }),
  homeAddress: address,
});

const witness = z.strictObject({
  ...personNames(true),
  gender,
  dateOfBirth: dateOfBirth(),
  phone,
  email,
  idNumber: line(30),
  signature: uploadIds(1),
  homeAddress: address,
});

/** Total shares and each shareholder's percentage, rounded to two places (display only). */
export function shareSummary(shareholders: readonly { sharesAllotted: number }[]) {
  const total = shareholders.reduce((sum, s) => sum + s.sharesAllotted, 0);
  return {
    total,
    percentages: shareholders.map((s) => (total === 0 ? 0 : Math.round((s.sharesAllotted / total) * 10_000) / 100)),
  };
}

const personKey = (p: { surname: string; firstName: string; dateOfBirth: string }) =>
  `${p.surname}|${p.firstName}|${p.dateOfBirth}`;

export const cacCompanySchema = z
  .strictObject({
    proposedName: upperLine(LIMITS.orgName),
    natureOfBusiness: line(300),
    objectives: paragraph(LIMITS.long, { min: 20 }),
    businessAddress: address,
    functionalEmail: email,
    directors: z.array(director).min(1, "Add at least one director.").max(rules.maxDirectors),
    shareholders: z.array(shareholder).min(1, "Add at least one shareholder.").max(rules.maxShareholders),
    witness,
  })
  .superRefine((data, ctx) => {
    const { total } = shareSummary(data.shareholders);
    if (total < rules.minTotalShares) {
      ctx.addIssue({ code: "custom", path: ["shareholders"], message: "Allot at least one share." });
    }
    if (!Number.isSafeInteger(total)) {
      ctx.addIssue({ code: "custom", path: ["shareholders"], message: "The total number of shares is too large." });
    }
    // CAC rejects a witness who is also a director.
    const directorKeys = new Set(data.directors.map(personKey));
    if (directorKeys.has(personKey(data.witness))) {
      ctx.addIssue({ code: "custom", path: ["witness", "surname"], message: "The witness cannot be a director." });
    }
  });

export type CacCompanyData = z.output<typeof cacCompanySchema>;
