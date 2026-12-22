/**
 * Realistic example answers for every service (isomorphic). Used as the
 * OpenAPI examples and as the test fixtures, so the documented examples are
 * proven valid by the test suite.
 */

import { isVisible, topLevelFields } from "@/registration-engine/conditions";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";
import type { Field, FormValues } from "@/registration-engine/types";
import type { FileKind } from "@/registration-engine/uploads";

const daysFromToday = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const address = (houseNumber = "12") => ({
  houseNumber,
  streetName: "Bekaji Road",
  city: "Yola",
  lga: "Yola North",
  state: "Adamawa",
});

const person = (n: number) => ({
  surname: ["Bello", "Okafor", "Adeyemi", "Musa", "Eze"][n % 5]!,
  firstName: ["Amina", "Chidi", "Tunde", "Hauwa", "Ngozi"][n % 5]!,
  dateOfBirth: `198${n % 10}-04-12`,
  gender: n % 2 === 0 ? "FEMALE" : "MALE",
  phone: `0803 123 45${String(10 + n).slice(-2)}`,
  email: `person${n}@example.com`,
});

const nin = (n: number) => `${n + 1}2345678901`.slice(0, 11);

const trustee = (n: number) => ({
  fullName: `${person(n).firstName} ${person(n).surname}`,
  nin: nin(n),
  phone: person(n).phone,
  email: person(n).email,
  residentialAddress: address(String(n + 1)),
  dateOfBirth: person(n).dateOfBirth,
});

/** Realistic, valid answers for every service, without file answers. */
const ANSWERS: Record<ServiceSlug, () => FormValues> = {
  "cac-business-name": () => ({
    surname: "bello",
    firstName: "amina",
    otherName: "",
    dateOfBirth: "1990-05-17",
    gender: "FEMALE",
    phone: "0803 123 4567",
    residentialAddress: address(),
    natureOfBusiness: "Bakery and confectionery",
    proposedName1: "Amina's Bakes",
    proposedName2: "Sunrise Bakery",
    functionalEmail: "Hello@AminasBakes.example",
    businessAddress: address("7"),
  }),
  "cac-company": () => ({
    proposedName: "Sunny Harvest Foods Limited",
    natureOfBusiness: "Food processing",
    objectives: "To process, package and distribute grains and cereals across Nigeria.",
    businessAddress: { ...address(), houseNumber: "Plot 4, Harvest House" },
    functionalEmail: "info@sunnyharvest.example",
    directors: [0, 1].map((n) => ({ ...person(n), otherName: "", nationality: "Nigerian", homeAddress: address() })),
    shareholders: [
      { ...person(0), nationality: "Nigerian", sharesAllotted: "600000", homeAddress: address() },
      { ...person(1), nationality: "Nigerian", sharesAllotted: 400000, homeAddress: address() },
    ],
    witness: { ...person(3), idNumber: "A12345678", homeAddress: address("3") },
  }),
  "ngo-church-mosque-association": () => ({
    organizationType: "NGO",
    organizationName: "The Incorporated Trustees of Hope Rising Foundation",
    hasReservedName: "no",
    proposedNames: [{ name: "Hope Rising Foundation" }, { name: "Hope Rising Initiative" }, { name: "Rising Hope Trust" }],
    officeAddress: address(),
    aimsAndObjectives: "To provide free tutoring for children in Yola.\nTo run adult literacy classes.",
    chairman: trustee(0),
    secretary: trustee(1),
    otherTrustees: [trustee(2)],
  }),
  scuml: () => ({
    rcNumber: "rc 1234567",
    tin: "12345678-0001",
    companyAddress: "12 Bekaji Road, Yola, Adamawa",
    fullName: "Amina Bello",
    nin: "12345678901",
    bvn: "22345678901",
    dateOfBirth: "1985-01-30",
    phone: "+234 803 123 4567",
    email: "amina@example.com",
    bankName: "Zenith Bank",
    accountNumber: "0123456789",
    accountName: "Sunny Harvest Foods Limited",
  }),
  trademark: () => ({
    trademarkName: "SUNNY HARVEST",
    hasLogo: "yes",
    email: "brand@sunnyharvest.example",
    phone: "08031234567",
    contactAddress: "PO Box 12, Yola",
    address: "12 Bekaji Road, Yola, Adamawa",
  }),
  nafdac: () => ({
    products: [
      {
        name: "Sunny Harvest Corn Flakes",
        manufacturerName: "Sunny Harvest Foods Limited",
        factoryAddress: "Plot 9, Industrial Layout, Yola",
        ingredients: [
          { name: "Maize", proportion: "80" },
          { name: "Sugar", proportion: 15 },
          { name: "Salt", proportion: "" },
        ],
        netContent: "500 g",
        batchNumber: "SH-0001",
        directionsForUse: "Serve with cold milk.",
        manufacturingDate: daysFromToday(-30),
        bestBeforeDate: daysFromToday(365),
        firstTimeRegistration: "yes",
        storageConditions: "Store in a cool, dry place.",
        wasteDisposalInfo: "Dispose of packaging responsibly.",
      },
    ],
  }),
  "export-license": () => ({
    companyAddress: "12 Bekaji Road, Yola, Adamawa",
    fullName: "Chidi Okafor",
    email: "chidi@example.com",
    phone: "0812 345 6789",
    dateOfBirth: "1979-11-02",
    nin: "32345678901",
    bvn: "42345678901",
  }),
  "tin-registration": () => ({
    applicantType: "individual",
    fullName: "Amina Bello",
    phone: "0803 123 4567",
    nin: "52345678901",
    state: "Adamawa",
  }),
};

/** A fresh copy of a service's example answers, without file answers. */
export function exampleAnswers(slug: ServiceSlug): FormValues {
  return ANSWERS[slug]();
}

function fill(fields: readonly Field[], values: FormValues, root: FormValues, makeId: (kinds: readonly FileKind[], documentType: string) => string) {
  for (const field of fields) {
    if (!isVisible(field, values, root)) continue;
    if (field.type === "file") {
      values[field.key] = [makeId(field.kinds, field.documentType)];
    } else if (field.type === "group") {
      const value = values[field.key];
      const items = Array.isArray(value) ? (value as FormValues[]) : value ? [value as FormValues] : [];
      for (const item of items) fill(field.fields, item, root, makeId);
    }
  }
}

/** Puts one upload id in every visible file field. */
export function fillFileFields(
  slug: ServiceSlug,
  values: FormValues,
  makeId: (kinds: readonly FileKind[], documentType: string) => string,
): FormValues {
  fill(topLevelFields(getServiceDefinition(slug)), values, values, makeId);
  return values;
}

/** Example answers with placeholder upload ids, as shown in the API documentation. */
export function exampleSubmission(slug: ServiceSlug): FormValues {
  let n = 0;
  return fillFileFields(slug, exampleAnswers(slug), () => `0194f3a2-7c1e-7d4b-9a6f-${String(++n).padStart(12, "0")}`);
}
