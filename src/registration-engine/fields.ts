/**
 * Building blocks for service definitions, so the same question is asked the
 * same way in every service (labels, help text, limits, examples).
 */

import { GENDER_OPTIONS, STATE_OPTIONS } from "./nigeria";
import type { Field, FileField, GroupField } from "./types";
import { DOCUMENT_KINDS, type FileKind, IMAGE_KINDS } from "./uploads";

export const LIMITS = {
  name: 80,
  orgName: 150,
  line: 150,
  email: 254,
  paragraph: 2000,
  long: 5000,
} as const;

type Common = { required?: boolean; description?: string };

export function surnameFields({ uppercase = false } = {}): Field[] {
  return [
    {
      type: "text",
      key: "surname",
      label: "Surname",
      required: true,
      maxLength: LIMITS.name,
      uppercase,
      autoComplete: "family-name",
    },
    {
      type: "text",
      key: "firstName",
      label: "First name",
      required: true,
      maxLength: LIMITS.name,
      uppercase,
      autoComplete: "given-name",
    },
    {
      type: "text",
      key: "otherName",
      label: "Other name",
      maxLength: LIMITS.name,
      uppercase,
      autoComplete: "additional-name",
    },
  ];
}

export function fullNameField(common: Common = { required: true }): Field {
  return { type: "text", key: "fullName", label: "Full name", maxLength: 160, autoComplete: "name", ...common };
}

export function dateOfBirthField({ minAgeYears = 18 } = {}): Field {
  return {
    type: "date",
    key: "dateOfBirth",
    label: "Date of birth",
    required: true,
    sensitive: true,
    minAgeYears,
    maxAgeYears: 120,
    description: minAgeYears > 0 ? `Must be at least ${minAgeYears} years old.` : undefined,
  };
}

export function genderField(): Field {
  return { type: "radio", key: "gender", label: "Gender", required: true, options: GENDER_OPTIONS };
}

export function nationalityField(): Field {
  return {
    type: "text",
    key: "nationality",
    label: "Nationality",
    required: true,
    maxLength: 60,
    example: "Nigerian",
  };
}

export function phoneField(key = "phone", label = "Phone number", common: Common = { required: true }): Field {
  return {
    type: "phone",
    key,
    label,
    example: "0803 123 4567",
    autoComplete: "tel",
    ...common,
  };
}

export function emailField(key = "email", label = "Email address", common: Common = { required: true }): Field {
  return { type: "email", key, label, autoComplete: "email", ...common };
}

export function ninField(common: Common = { required: true }): Field {
  return {
    type: "text",
    key: "nin",
    label: "NIN (National Identification Number)",
    maxLength: 11,
    minLength: 11,
    inputMode: "numeric",
    sensitive: true,
    example: "12345678901",
    description: "11 digits. Stored encrypted and shown to our staff only in part.",
    ...common,
  };
}

export function bvnField(common: Common = { required: true }): Field {
  return {
    type: "text",
    key: "bvn",
    label: "BVN (Bank Verification Number)",
    maxLength: 11,
    minLength: 11,
    inputMode: "numeric",
    sensitive: true,
    description: "11 digits. Stored encrypted and shown to our staff only in part.",
    ...common,
  };
}

/** A structured Nigerian address as one block. */
export function addressGroup(
  key: string,
  label: string,
  { required = true, buildingName = false, description }: { required?: boolean; buildingName?: boolean; description?: string } = {},
): GroupField {
  return {
    type: "group",
    key,
    label,
    required,
    description,
    fields: [
      {
        type: "text",
        key: "houseNumber",
        label: buildingName ? "House number or building name" : "House number",
        required: true,
        maxLength: 60,
      },
      { type: "text", key: "streetName", label: "Street name", required: true, maxLength: LIMITS.line },
      { type: "text", key: "city", label: "City, town or village", required: true, maxLength: 80 },
      { type: "text", key: "lga", label: "Local government area (LGA)", required: true, maxLength: 80 },
      { type: "select", key: "state", label: "State", required: true, options: STATE_OPTIONS },
    ],
  };
}

/** An address captured as written, for services whose filing uses a single line. */
export function addressLine(key: string, label: string, common: Common = { required: true }): Field {
  return {
    type: "textarea",
    key,
    label,
    maxLength: 300,
    example: "12 Adeola Odeku Street, Victoria Island, Lagos",
    ...common,
  };
}

export function document(
  key: string,
  label: string,
  {
    documentType = key,
    kinds = DOCUMENT_KINDS,
    required = true,
    maxFiles = 1,
    description,
  }: { documentType?: string; kinds?: readonly FileKind[]; required?: boolean; maxFiles?: number; description?: string } = {},
): FileField {
  return { type: "file", key, label, documentType, kinds, required, maxFiles, description };
}

export const pdfOnly: readonly FileKind[] = ["pdf"];
export const imagesOnly = IMAGE_KINDS;

export function passportPhoto(key = "passportPhoto", documentType = "passport_photograph"): FileField {
  return document(key, "Passport photograph", {
    documentType,
    kinds: imagesOnly,
    description: "A recent, clear photo of your face on a plain, light background.",
  });
}

export function signatureImage(key = "signature", label = "Signature", documentType = "signature"): FileField {
  return document(key, label, {
    documentType,
    kinds: DOCUMENT_KINDS,
    description: "Sign on plain white paper and upload a clear photo or scan.",
  });
}
