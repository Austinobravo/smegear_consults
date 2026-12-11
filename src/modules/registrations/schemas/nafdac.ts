import { z } from "@/lib/zod";

import { LIMITS } from "@/registration-engine/fields";
import { REGISTRATION_RULES } from "@/registration-engine/rules";

import { addressText, isoDate, line, number, optional, paragraph, pastOrToday, uploadIds, yesNo } from "./common";

const rules = REGISTRATION_RULES.nafdac;

const ingredient = z.strictObject({
  name: line(120),
  proportion: optional(number({ min: 0, max: 100 })),
});

const product = z
  .strictObject({
    name: line(LIMITS.orgName),
    manufacturerName: line(LIMITS.orgName),
    factoryAddress: addressText,
    ingredients: z.array(ingredient).min(1, "Add at least one ingredient.").max(rules.maxIngredients),
    netContent: line(40),
    batchNumber: line(40),
    directionsForUse: paragraph(LIMITS.paragraph),
    manufacturingDate: pastOrToday,
    bestBeforeDate: isoDate,
    firstTimeRegistration: yesNo,
    nafdacNumber: optional(line(20).transform((value) => value.toUpperCase())),
    storageConditions: paragraph(500),
    wasteDisposalInfo: paragraph(500),
    artwork: uploadIds(3),
    productImages: uploadIds(rules.maxProductImages),
    labAnalysis: uploadIds(3),
  })
  .superRefine((data, ctx) => {
    if (data.bestBeforeDate <= data.manufacturingDate) {
      ctx.addIssue({
        code: "custom",
        path: ["bestBeforeDate"],
        message: "The best-before date must be after the manufacturing date.",
      });
    }
    if (data.firstTimeRegistration === "no" && !data.nafdacNumber) {
      ctx.addIssue({ code: "custom", path: ["nafdacNumber"], message: "Enter the NAFDAC registration number." });
    }
    // Ingredients are listed largest first; proportions, where given, must agree and not exceed 100%.
    const given = data.ingredients.map((i) => i.proportion).filter((p): p is number => p !== undefined);
    if (given.reduce((sum, p) => sum + p, 0) > 100.0001) {
      ctx.addIssue({ code: "custom", path: ["ingredients"], message: "The proportions add up to more than 100%." });
    }
    let previous = Infinity;
    data.ingredients.forEach((item, index) => {
      if (item.proportion === undefined) return;
      if (item.proportion > previous) {
        ctx.addIssue({
          code: "custom",
          path: ["ingredients", index, "proportion"],
          message: "List ingredients in descending order of proportion.",
        });
      }
      previous = item.proportion;
    });
  });

export const nafdacSchema = z.strictObject({
  cacCertificate: uploadIds(1),
  tinRegistration: uploadIds(1),
  applicationLetter: uploadIds(1),
  trademarkRegistration: uploadIds(1),
  productionManagerDocuments: uploadIds(5),
  organogram: uploadIds(1),
  productionFlowChart: uploadIds(1),
  sopProduction: uploadIds(1),
  sopDistribution: uploadIds(1),
  sopRecall: uploadIds(1),
  sopQualityAssurance: uploadIds(1),
  sopComplaints: uploadIds(1),
  fumigationCertificate: uploadIds(1),
  medicalCertificate: uploadIds(5),
  products: z.array(product).min(1, "Add at least one product.").max(rules.maxProducts),
});

export type NafdacData = z.output<typeof nafdacSchema>;
export type NafdacProduct = NafdacData["products"][number];
