import { addressLine, document, emailField, imagesOnly, LIMITS, phoneField } from "../fields";
import { YES_NO_OPTIONS } from "../nigeria";
import type { ServiceDefinition } from "../types";

export const trademarkDefinition = {
  slug: "trademark",
  version: 2,
  title: "Trademark Registration",
  intro: "We search and file your trademark with the Trademarks, Patents and Designs Registry.",
  steps: [
    {
      key: "mark",
      title: "Your trademark",
      sections: [
        {
          key: "mark",
          title: "Trademark",
          fields: [
            {
              type: "text",
              key: "trademarkName",
              label: "Proposed trademark name",
              required: true,
              maxLength: LIMITS.orgName,
              example: "SUNNY HARVEST",
            },
            { type: "radio", key: "hasLogo", label: "Does the trademark include a logo?", required: true, options: YES_NO_OPTIONS },
            {
              ...document("logo", "Logo", {
                kinds: [...imagesOnly, "pdf"],
                description: "A clear, high-resolution image of the logo exactly as it will be used.",
              }),
              visibleWhen: { field: "hasLogo", equals: "yes" },
            },
            document("cacDocuments", "CAC documents", {
              documentType: "cac_document",
              maxFiles: 3,
              description: "Certificate of registration and status report of the business that will own the mark.",
            }),
          ],
        },
      ],
    },
    {
      key: "contact",
      title: "Contact",
      sections: [
        {
          key: "contact",
          title: "Contact details",
          fields: [
            emailField("email", "Email address"),
            phoneField("phone", "Phone number"),
            addressLine("contactAddress", "Company contact address", {
              required: true,
              description: "Where the Registry should send correspondence.",
            }),
            addressLine("address", "Business address", {
              required: true,
              description: "The registered address of the business that will own the mark.",
            }),
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
