import {
  addressGroup,
  dateOfBirthField,
  document,
  emailField,
  genderField,
  LIMITS,
  nationalityField,
  phoneField,
  signatureImage,
  surnameFields,
} from "../fields";
import { REGISTRATION_RULES } from "../rules";
import type { ServiceDefinition } from "../types";

const rules = REGISTRATION_RULES.company;

export const cacCompanyDefinition = {
  slug: "cac-company",
  version: 3,
  title: "CAC Company Registration",
  intro:
    "Incorporation of a private company limited by shares. You will need details of every director and shareholder, and a witness.",
  steps: [
    {
      key: "business",
      title: "Company",
      sections: [
        {
          key: "business",
          title: "Business details",
          fields: [
            {
              type: "text",
              key: "proposedName",
              label: "Proposed company name",
              required: true,
              maxLength: LIMITS.orgName,
              uppercase: true,
              example: "SUNNY HARVEST FOODS LIMITED",
            },
            { type: "text", key: "natureOfBusiness", label: "Nature of business", required: true, maxLength: 300 },
            {
              type: "textarea",
              key: "objectives",
              label: "Objectives of the business",
              required: true,
              minLength: 20,
              maxLength: LIMITS.long,
              description: "The activities the company is formed to carry out.",
            },
          ],
        },
        {
          key: "businessAddress",
          title: "Business address",
          fields: [
            addressGroup("businessAddress", "Business address", { buildingName: true }),
            emailField("functionalEmail", "Functional email address", {
              required: true,
              description: "An inbox the company checks regularly. CAC sends correspondence here.",
            }),
          ],
        },
      ],
    },
    {
      key: "directors",
      title: "Directors",
      sections: [
        {
          key: "directors",
          title: "Directors",
          fields: [
            {
              type: "group",
              key: "directors",
              label: "Directors",
              repeat: { min: 1, max: rules.maxDirectors, itemLabel: "Director", addLabel: "Add a director" },
              fields: [
                ...surnameFields({ uppercase: true }),
                dateOfBirthField(),
                genderField(),
                nationalityField(),
                phoneField(),
                emailField(),
                document("idCard", "ID card", { documentType: "director_id_card" }),
                signatureImage("signature", "Signature on plain white paper", "director_signature"),
                addressGroup("homeAddress", "Home address", { buildingName: true }),
              ],
            },
          ],
        },
      ],
    },
    {
      key: "shareholders",
      title: "Shareholders",
      sections: [
        {
          key: "shareholders",
          title: "Shareholders",
          description:
            "Each shareholder's number of shares. The total and each person's percentage are worked out for you. A director who is also a shareholder can be filled in from their director details.",
          fields: [
            {
              type: "group",
              key: "shareholders",
              label: "Shareholders",
              repeat: { min: 1, max: rules.maxShareholders, itemLabel: "Shareholder", addLabel: "Add a shareholder" },
              copyFrom: {
                group: "directors",
                itemLabel: "director",
                fields: ["surname", "firstName", "otherName", "dateOfBirth", "gender", "nationality", "phone", "email", "homeAddress"],
              },
              fields: [
                ...surnameFields({ uppercase: true }),
                dateOfBirthField({ minAgeYears: 0 }),
                genderField(),
                nationalityField(),
                phoneField(),
                emailField(),
                document("meansOfIdentification", "Means of identification", {
                  documentType: "shareholder_identification",
                }),
                signatureImage("signature", "Signature on plain white paper", "shareholder_signature"),
                {
                  type: "number",
                  key: "sharesAllotted",
                  label: "Shares allotted",
                  required: true,
                  integer: true,
                  min: 1,
                  max: rules.maxSharesPerShareholder,
                  grouping: true,
                  shareOfTotal: true,
                  example: "500,000",
                },
                addressGroup("homeAddress", "Home address", { buildingName: true }),
              ],
            },
          ],
        },
      ],
    },
    {
      key: "witness",
      title: "Witness",
      sections: [
        {
          key: "witness",
          title: "Witness",
          description: "An adult who witnesses the directors' signatures. The witness cannot be a director.",
          fields: [
            {
              type: "group",
              key: "witness",
              label: "Witness",
              required: true,
              fields: [
                ...surnameFields({ uppercase: true }),
                genderField(),
                dateOfBirthField(),
                phoneField(),
                emailField(),
                {
                  type: "text",
                  key: "idNumber",
                  label: "ID number",
                  required: true,
                  maxLength: 30,
                  sensitive: true,
                  description: "The number on the witness's NIN slip, passport, driver's licence or voter's card.",
                },
                signatureImage("signature", "Witness signature", "witness_signature"),
                addressGroup("homeAddress", "Home address", { buildingName: true }),
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
