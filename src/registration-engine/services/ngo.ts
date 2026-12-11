import {
  addressGroup,
  dateOfBirthField,
  document,
  emailField,
  fullNameField,
  LIMITS,
  ninField,
  passportPhoto,
  phoneField,
  signatureImage,
} from "../fields";
import { YES_NO_OPTIONS } from "../nigeria";
import { REGISTRATION_RULES } from "../rules";
import type { Field, ServiceDefinition } from "../types";

const rules = REGISTRATION_RULES.ngo;

export const ORGANIZATION_TYPES = [
  { value: "NGO", label: "Non-governmental organisation (NGO)" },
  { value: "CHURCH", label: "Church or ministry" },
  { value: "MOSQUE", label: "Mosque or Islamic society" },
  { value: "ASSOCIATION", label: "Association, club or foundation" },
] as const;

/** The same details and documents are taken for every trustee. */
function trusteeFields(): Field[] {
  return [
    fullNameField(),
    ninField(),
    phoneField(),
    emailField(),
    addressGroup("residentialAddress", "House address"),
    dateOfBirthField(),
    document("idCard", "ID card", {
      documentType: "trustee_id_card",
      description: "National ID card, international passport, driver's licence or voter's card (PDF or image).",
    }),
    passportPhoto("passportPhoto", "trustee_passport_photograph"),
    signatureImage("signature", "Signature on plain white paper", "trustee_signature"),
  ];
}

export const ngoDefinition = {
  slug: "ngo-church-mosque-association",
  version: 2,
  title: "NGO, Church, Mosque & Association Registration",
  intro:
    "Registration as incorporated trustees with the Corporate Affairs Commission. You will need the details and documents of the chairman, the secretary and every other trustee.",
  steps: [
    {
      key: "organisation",
      title: "Organisation",
      sections: [
        {
          key: "organisation",
          title: "Organisation details",
          fields: [
            {
              type: "select",
              key: "organizationType",
              label: "Type of organisation",
              required: true,
              options: ORGANIZATION_TYPES,
            },
            {
              type: "text",
              key: "organizationName",
              label: "Organisation name",
              required: true,
              maxLength: LIMITS.orgName,
              example: "THE INCORPORATED TRUSTEES OF HOPE RISING FOUNDATION",
            },
            {
              type: "radio",
              key: "hasReservedName",
              label: "Has this name already been reserved with CAC?",
              required: true,
              options: YES_NO_OPTIONS,
            },
            {
              type: "group",
              key: "proposedNames",
              label: "Proposed names",
              description: `CAC may reject a name, so give at least ${rules.minProposedNames} alternatives in order of preference.`,
              visibleWhen: { field: "hasReservedName", equals: "no" },
              repeat: {
                min: rules.minProposedNames,
                max: rules.maxProposedNames,
                itemLabel: "Proposed name",
                addLabel: "Add another name",
              },
              fields: [{ type: "text", key: "name", label: "Name", required: true, maxLength: LIMITS.orgName }],
            },
            addressGroup("officeAddress", "Office address", { buildingName: true }),
            {
              type: "textarea",
              key: "aimsAndObjectives",
              label: "Aims and objectives",
              required: true,
              minLength: 30,
              maxLength: LIMITS.long,
              description: "What the organisation exists to do. List each objective on its own line.",
            },
          ],
        },
      ],
    },
    {
      key: "chairman",
      title: "Chairman",
      sections: [
        {
          key: "chairman",
          title: "Trustee chairman",
          fields: [{ type: "group", key: "chairman", label: "Chairman", required: true, fields: trusteeFields() }],
        },
      ],
    },
    {
      key: "secretary",
      title: "Secretary",
      sections: [
        {
          key: "secretary",
          title: "Trustee secretary",
          fields: [{ type: "group", key: "secretary", label: "Secretary", required: true, fields: trusteeFields() }],
        },
      ],
    },
    {
      key: "trustees",
      title: "Other trustees",
      sections: [
        {
          key: "trustees",
          title: "Other trustees",
          description: `Add up to ${rules.maxAdditionalTrustees} more trustees. Each needs the same details and documents.`,
          fields: [
            {
              type: "group",
              key: "otherTrustees",
              label: "Trustees",
              repeat: { min: 0, max: rules.maxAdditionalTrustees, itemLabel: "Trustee", addLabel: "Add a trustee" },
              fields: trusteeFields(),
            },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
