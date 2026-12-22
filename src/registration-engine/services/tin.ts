import { document, fullNameField, ninField, phoneField } from "../fields";
import type { ServiceDefinition } from "../types";

const forOrganisation = { field: "applicantType", equals: "organization" } as const;
const forIndividual = { field: "applicantType", equals: "individual" } as const;

export const tinDefinition = {
  slug: "tin-registration",
  version: 1,
  title: "Tax Identification Number (TIN) Registration",
  intro:
    "We register your Tax Identification Number with the tax authority. An organisation needs its CAC documents; an individual needs their name, phone number, NIN and state.",
  steps: [
    {
      key: "applicant",
      title: "Applicant",
      sections: [
        {
          key: "applicant",
          title: "Who is the TIN for?",
          fields: [
            {
              type: "radio",
              key: "applicantType",
              label: "Who is the TIN for?",
              required: true,
              options: [
                { value: "organization", label: "An organisation registered with CAC (business name, company or NGO)" },
                { value: "individual", label: "An individual" },
              ],
            },
            {
              ...document("cacDocuments", "CAC documents", {
                documentType: "cac_document",
                maxFiles: 3,
                description: "Certificate of registration or incorporation, and the status report if you have it.",
              }),
              visibleWhen: forOrganisation,
            },
            { ...fullNameField(), visibleWhen: forIndividual },
            { ...phoneField(), visibleWhen: forIndividual },
            { ...ninField(), visibleWhen: forIndividual },
            {
              type: "text",
              key: "state",
              label: "State of residence",
              required: true,
              maxLength: 80,
              example: "Lagos",
              description: "Type the state you live in.",
              visibleWhen: forIndividual,
            },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
