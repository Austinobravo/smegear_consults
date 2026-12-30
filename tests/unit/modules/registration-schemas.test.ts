import { describe, expect, it } from "vitest";

import { submissionSchemas } from "@/modules/registrations/schemas";
import { shareSummary } from "@/modules/registrations/schemas/cac-company";
import { cleanDraft, MAX_DRAFT_BYTES, validateSubmission } from "@/modules/registrations/validation";
import { type ServiceSlug, SERVICE_SLUGS } from "@/registration-engine/catalogue";
import { isVisible, pruneHidden, topLevelFields } from "@/registration-engine/conditions";
import { getServiceDefinition } from "@/registration-engine/definitions";
import type { Field, FormValues } from "@/registration-engine/types";

import { registrationFixture } from "../../support/registration-fixtures";

type Located = { field: Field; path: (string | number)[]; parent: FormValues };

/** Every field that is visible in these values, with its location (first item of each list). */
function locate(fields: readonly Field[], scope: FormValues, root: FormValues, prefix: (string | number)[] = []): Located[] {
  const found: Located[] = [];
  for (const field of fields) {
    if (!isVisible(field, scope, root)) continue;
    const path = [...prefix, field.key];
    found.push({ field, path, parent: scope });
    if (field.type !== "group") continue;
    const value = scope[field.key];
    if (field.repeat && Array.isArray(value) && value.length > 0) {
      found.push(...locate(field.fields, value[0] as FormValues, root, [...path, 0]));
    } else if (!field.repeat && value && typeof value === "object") {
      found.push(...locate(field.fields, value as FormValues, root, path));
    }
  }
  return found;
}

/** Fixture variants that between them make every conditional field visible. */
const VARIANTS: { slug: ServiceSlug; name: string; overrides?: (v: FormValues) => void }[] = [
  ...SERVICE_SLUGS.map((slug) => ({ slug, name: "default" })),
  {
    slug: "nafdac",
    name: "renewal",
    overrides: (v) => {
      const product = (v.products as FormValues[])[0]!;
      product.firstTimeRegistration = "no";
      product.nafdacNumber = "a1-1234";
    },
  },
  {
    slug: "tin-registration",
    name: "organisation",
    overrides: (v) => {
      v.applicantType = "organization";
      v.cacDocuments = ["0190a3c2-5b7e-7c3d-9f2e-1a2b3c4d5e6f"];
    },
  },
];

const schemaAccepts = (slug: ServiceSlug, values: FormValues) =>
  submissionSchemas[slug].safeParse(pruneHidden(getServiceDefinition(slug), values)).success;

const issuesFor = (slug: ServiceSlug, values: FormValues) => {
  const result = validateSubmission(slug, values);
  return result.ok ? [] : result.issues.map((i) => i.path);
};

describe("definition ↔ schema drift", () => {
  for (const { slug, name, overrides } of VARIANTS) {
    describe(`${slug} (${name})`, () => {
      const fresh = () => registrationFixture(slug, overrides).values;
      const fields = topLevelFields(getServiceDefinition(slug));

      it("accepts the complete fixture", () => {
        const result = validateSubmission(slug, fresh());
        expect(result.ok ? [] : result.issues).toEqual([]);
      });

      it("covers every visible field of the definition in the fixture", () => {
        const values = fresh();
        for (const { path, parent, field } of locate(fields, values, values)) {
          const optional = !field.required || (field.type === "group" && field.repeat?.min === 0);
          if (!optional) expect(parent[field.key], path.join(".")).toBeDefined();
        }
      });

      it("rejects the answers without each required field, in the schema itself", () => {
        const located = locate(fields, fresh(), fresh());
        for (const { field, path } of located) {
          if (!field.required && !(field.type === "group" && (field.repeat?.min ?? 0) > 0)) continue;
          const values = fresh();
          let scope: FormValues = values;
          for (const key of path.slice(0, -1)) scope = (scope as Record<string | number, unknown>)[key] as FormValues;
          delete scope[field.key];
          expect(schemaAccepts(slug, values), `schema accepted a missing ${path.join(".")}`).toBe(false);
        }
      });

      it("accepts the answers without each optional field", () => {
        for (const { field, path } of locate(fields, fresh(), fresh())) {
          const optional = !field.required && !(field.type === "group" && (field.repeat?.min ?? 0) > 0);
          if (!optional) continue;
          const values = fresh();
          let scope: FormValues = values;
          for (const key of path.slice(0, -1)) scope = (scope as Record<string | number, unknown>)[key] as FormValues;
          delete scope[field.key];
          expect(issuesFor(slug, values), `optional ${path.join(".")}`).toEqual([]);
        }
      });

      it("rejects keys the definition does not have, at every level", () => {
        const values = fresh();
        const pruned = pruneHidden(getServiceDefinition(slug), values);
        expect(submissionSchemas[slug].safeParse({ ...pruned, notInDefinition: "x" }).success).toBe(false);
        for (const { field, path } of locate(fields, pruned, pruned)) {
          if (field.type !== "group") continue;
          const copy = structuredClone(pruned);
          let scope = copy as Record<string | number, unknown>;
          for (const key of path) scope = scope[key] as Record<string | number, unknown>;
          const target = (Array.isArray(scope) ? scope[0] : scope) as Record<string, unknown>;
          target.notInDefinition = "x";
          expect(submissionSchemas[slug].safeParse(copy).success, `extra key in ${path.join(".")}`).toBe(false);
        }
      });
    });
  }
});

describe("service rules", () => {
  it("normalises names, emails and phones", () => {
    const result = validateSubmission("cac-business-name", registrationFixture("cac-business-name").values);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.data).toMatchObject({
      surname: "BELLO",
      firstName: "AMINA",
      proposedName1: "AMINA'S BAKES",
      functionalEmail: "hello@aminasbakes.example",
      phone: "+2348031234567",
    });
    expect(result.data.otherName).toBeUndefined();
  });

  it("requires two different proposed business names", () => {
    const { values } = registrationFixture("cac-business-name", (v) => {
      v.proposedName2 = "  amina's   BAKES ";
    });
    expect(issuesFor("cac-business-name", values)).toEqual(["proposedName2"]);
  });

  it("rejects an under-age proprietor and director, but not a minor shareholder", () => {
    const year = new Date().getUTCFullYear() - 10;
    const minor = `${year}-01-01`;
    expect(issuesFor("cac-business-name", registrationFixture("cac-business-name", (v) => (v.dateOfBirth = minor)).values)).toEqual([
      "dateOfBirth",
    ]);
    const company = (path: "directors" | "shareholders") =>
      registrationFixture("cac-company", (v) => {
        (v[path] as FormValues[])[0]!.dateOfBirth = minor;
      }).values;
    expect(issuesFor("cac-company", company("directors"))).toEqual(["directors.0.dateOfBirth"]);
    expect(issuesFor("cac-company", company("shareholders"))).toEqual([]);
  });

  it("totals shares and rejects a witness who is a director", () => {
    expect(shareSummary([{ sharesAllotted: 600_000 }, { sharesAllotted: 400_000 }])).toEqual({
      total: 1_000_000,
      percentages: [60, 40],
    });
    const { values } = registrationFixture("cac-company", (v) => {
      const director = (v.directors as FormValues[])[0]!;
      v.witness = { ...(v.witness as FormValues), surname: director.surname, firstName: director.firstName, dateOfBirth: director.dateOfBirth };
    });
    expect(issuesFor("cac-company", values)).toEqual(["witness.surname"]);
    const bad = registrationFixture("cac-company", (v) => {
      (v.shareholders as FormValues[])[0]!.sharesAllotted = "1.5";
    }).values;
    expect(issuesFor("cac-company", bad)).toEqual(["shareholders.0.sharesAllotted"]);
    // Thousands separators are fine; badly placed commas are refused rather than guessed at.
    const withCommas = (shares: string) =>
      registrationFixture("cac-company", (v) => {
        (v.shareholders as FormValues[])[0]!.sharesAllotted = shares;
      }).values;
    expect(issuesFor("cac-company", withCommas("1,500,000"))).toEqual([]);
    expect(issuesFor("cac-company", withCommas("1,50,0000"))).toEqual(["shareholders.0.sharesAllotted"]);
  });

  it("requires distinct trustees and enough proposed names for an unreserved NGO name", () => {
    const dupe = registrationFixture("ngo-church-mosque-association", (v) => {
      (v.otherTrustees as FormValues[])[0]!.nin = (v.chairman as FormValues).nin!;
    }).values;
    expect(issuesFor("ngo-church-mosque-association", dupe)).toEqual(["otherTrustees.0.nin"]);

    const few = registrationFixture("ngo-church-mosque-association", (v) => {
      v.proposedNames = [{ name: "Hope" }, { name: "HOPE" }];
    }).values;
    expect(issuesFor("ngo-church-mosque-association", few)).toEqual(["proposedNames", "proposedNames.1.name"]);

    const reserved = registrationFixture("ngo-church-mosque-association", (v) => {
      v.hasReservedName = "yes";
      v.proposedNames = [{ name: "ignored" }];
    }).values;
    const result = validateSubmission("ngo-church-mosque-association", reserved);
    expect(result.ok && result.data.proposedNames).toBeUndefined();
  });

  it("requires the logo only when the trademark has one", () => {
    const withoutLogo = registrationFixture("trademark").values;
    delete withoutLogo.logo;
    expect(issuesFor("trademark", withoutLogo)).toEqual(["logo"]);
    withoutLogo.hasLogo = "no";
    expect(issuesFor("trademark", withoutLogo)).toEqual([]);
  });

  it("asks an organisation for CAC documents and an individual for name, phone, NIN and state", () => {
    const individual = registrationFixture("tin-registration").values;
    delete individual.state;
    individual.nin = "123";
    expect(issuesFor("tin-registration", individual).sort()).toEqual(["nin", "state"]);

    // Switching to an organisation drops the individual's answers and needs the CAC documents instead.
    const organisation: FormValues = { ...registrationFixture("tin-registration").values, applicantType: "organization" };
    expect(issuesFor("tin-registration", organisation)).toEqual(["cacDocuments"]);
    const result = validateSubmission("tin-registration", { ...organisation, cacDocuments: ["0190a3c2-5b7e-7c3d-9f2e-1a2b3c4d5e6f"] });
    expect(result.ok && result.data).toEqual({ applicantType: "organization", cacDocuments: ["0190a3c2-5b7e-7c3d-9f2e-1a2b3c4d5e6f"] });
  });

  it("checks NAFDAC dates, renewal numbers and ingredient order", () => {
    const product = (change: (p: FormValues) => void) =>
      registrationFixture("nafdac", (v) => change((v.products as FormValues[])[0]!)).values;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    expect(issuesFor("nafdac", product((p) => (p.bestBeforeDate = p.manufacturingDate)))).toEqual([
      "products.0.bestBeforeDate",
    ]);
    expect(issuesFor("nafdac", product((p) => (p.manufacturingDate = tomorrow)))).toContain("products.0.manufacturingDate");
    expect(issuesFor("nafdac", product((p) => (p.firstTimeRegistration = "no")))).toEqual(["products.0.nafdacNumber"]);
    expect(
      issuesFor("nafdac", product((p) => (p.ingredients = [{ name: "Salt", proportion: 5 }, { name: "Maize", proportion: 90 }]))),
    ).toEqual(["products.0.ingredients.1.proportion"]);
    expect(
      issuesFor("nafdac", product((p) => (p.ingredients = [{ name: "Maize", proportion: 80 }, { name: "Sugar", proportion: 30 }]))),
    ).toEqual(["products.0.ingredients"]);
  });

  it("validates identity, tax and bank numbers", () => {
    const scuml = (change: (v: FormValues) => void) => issuesFor("scuml", registrationFixture("scuml", change).values);
    expect(scuml((v) => (v.nin = "1234567890"))).toEqual(["nin"]);
    expect(scuml((v) => (v.bvn = "abc"))).toEqual(["bvn"]);
    expect(scuml((v) => (v.accountNumber = "012345678"))).toEqual(["accountNumber"]);
    expect(scuml((v) => (v.tin = "12"))).toEqual(["tin"]);
    const result = validateSubmission("scuml", registrationFixture("scuml").values);
    expect(result.ok && result.data.rcNumber).toBe("RC1234567");
  });

  it("rejects file references that are not upload ids, duplicated or too many", () => {
    const issues = (files: unknown) =>
      issuesFor("scuml", registrationFixture("scuml", (v) => (v.cacDocument = files as string[])).values);
    expect(issues(["../etc/passwd"])).toEqual(["cacDocument.0"]);
    const id = crypto.randomUUID();
    expect(issues([id, id])).toEqual(["cacDocument"]);
    expect(issues([1, 2, 3, 4].map(() => crypto.randomUUID()))).toEqual(["cacDocument"]);
  });
});

describe("draft validation", () => {
  it("keeps partial answers and drops hidden or unknown ones", () => {
    const result = cleanDraft("trademark", { trademarkName: "Sun", hasLogo: "no", logo: ["x"], admin: true });
    expect(result).toEqual({ ok: true, values: { trademarkName: "Sun", hasLogo: "no" } });
  });

  it("rejects drafts of the wrong shape or size", () => {
    expect(cleanDraft("trademark", "text")).toEqual({ ok: false, reason: "invalid_draft" });
    expect(cleanDraft("trademark", [])).toEqual({ ok: false, reason: "invalid_draft" });
    let deep: FormValues = { v: "x" };
    for (let i = 0; i < 10; i++) deep = { nested: deep };
    expect(cleanDraft("trademark", deep)).toEqual({ ok: false, reason: "invalid_draft" });
    const big = { contactAddress: "x".repeat(9_000) };
    expect(cleanDraft("trademark", big).ok).toBe(true);
    const products = Array.from({ length: 40 }, () => ({ directionsForUse: "x".repeat(9_000) }));
    expect(JSON.stringify(products).length).toBeGreaterThan(MAX_DRAFT_BYTES);
    expect(cleanDraft("nafdac", { products })).toEqual({ ok: false, reason: "too_large" });
  });
});
