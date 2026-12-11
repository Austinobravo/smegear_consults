import {
  addressGroup,
  dateOfBirthField,
  document,
  emailField,
  genderField,
  imagesOnly,
  LIMITS,
  passportPhoto,
  phoneField,
  signatureImage,
  surnameFields,
} from "../fields";
import type { ServiceDefinition } from "../types";

const proposedName = (key: string, label: string, description?: string) =>
  ({
    type: "text",
    key,
    label,
    required: true,
    maxLength: LIMITS.orgName,
    uppercase: true,
    description,
  }) as const;

export const cacBusinessNameDefinition = {
  slug: "cac-business-name",
  version: 2,
  title: "CAC Business Name Registration",
  intro: "Business name registration with the Corporate Affairs Commission, for a sole proprietor.",
  steps: [
    {
      key: "proprietor",
      title: "Your details",
      sections: [
        {
          key: "personal",
          title: "Personal information",
          description: "Enter your names exactly as they appear on your NIN slip.",
          fields: [...surnameFields({ uppercase: true }), dateOfBirthField(), genderField(), phoneField()],
        },
        {
          key: "residential",
          title: "Residential address",
          fields: [addressGroup("residentialAddress", "Residential address")],
        },
      ],
    },
    {
      key: "business",
      title: "Business",
      sections: [
        {
          key: "business",
          title: "Business information",
          fields: [
            {
              type: "text",
              key: "natureOfBusiness",
              label: "Nature of business",
              required: true,
              maxLength: 300,
              example: "Retail sale of clothing and accessories",
            },
            proposedName("proposedName1", "Proposed business name 1", "Your first choice."),
            proposedName("proposedName2", "Proposed business name 2", "Used if the first name is not available."),
            emailField("functionalEmail", "Functional email address", {
              required: true,
              description: "An inbox the business checks regularly. CAC sends correspondence here.",
            }),
          ],
        },
        {
          key: "businessAddress",
          title: "Business address",
          fields: [addressGroup("businessAddress", "Business address")],
        },
      ],
    },
    {
      key: "documents",
      title: "Documents",
      sections: [
        {
          key: "documents",
          title: "Supporting documents",
          fields: [
            document("ninSlip", "NIN slip", { documentType: "nin_slip" }),
            passportPhoto(),
            { ...signatureImage("signature", "Signature photograph"), kinds: imagesOnly },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
