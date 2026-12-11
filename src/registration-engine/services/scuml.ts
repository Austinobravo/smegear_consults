import {
  addressLine,
  bvnField,
  dateOfBirthField,
  document,
  emailField,
  fullNameField,
  LIMITS,
  ninField,
  phoneField,
} from "../fields";
import type { ServiceDefinition } from "../types";

export const scumlDefinition = {
  slug: "scuml",
  version: 2,
  title: "SCUML Certificate",
  intro:
    "SCUML registration is filed with the Special Control Unit against Money Laundering (EFCC) using your company's CAC documents, tax number and bank details.",
  steps: [
    {
      key: "company",
      title: "Company",
      sections: [
        {
          key: "company",
          title: "Company details",
          fields: [
            {
              type: "text",
              key: "rcNumber",
              label: "RC number",
              required: true,
              maxLength: 12,
              example: "RC1234567",
              description: "The registration number on your CAC certificate.",
            },
            {
              type: "text",
              key: "tin",
              label: "Tax Identification Number (TIN)",
              required: true,
              maxLength: 15,
              sensitive: true,
              example: "12345678-0001",
            },
            addressLine("companyAddress", "Company address"),
            document("cacDocument", "CAC documents", {
              documentType: "cac_document",
              maxFiles: 3,
              description: "Certificate of incorporation, status report or CAC application form.",
            }),
          ],
        },
      ],
    },
    {
      key: "signatory",
      title: "Contact person",
      description: "The director or officer who will sign and receive correspondence for the company.",
      sections: [
        {
          key: "signatory",
          title: "Contact person",
          fields: [
            fullNameField(),
            ninField(),
            bvnField(),
            dateOfBirthField(),
            phoneField(),
            emailField(),
          ],
        },
      ],
    },
    {
      key: "bank",
      title: "Bank account",
      sections: [
        {
          key: "bank",
          title: "Company bank account",
          description: "Stored encrypted. Staff see only the last four digits of the account number.",
          fields: [
            { type: "text", key: "bankName", label: "Bank name", required: true, maxLength: 80, example: "Zenith Bank" },
            {
              type: "text",
              key: "accountNumber",
              label: "Account number",
              required: true,
              minLength: 10,
              maxLength: 10,
              inputMode: "numeric",
              sensitive: true,
              description: "10-digit NUBAN.",
            },
            { type: "text", key: "accountName", label: "Account name", required: true, maxLength: LIMITS.orgName },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
