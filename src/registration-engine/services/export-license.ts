import {
  addressLine,
  bvnField,
  dateOfBirthField,
  document,
  emailField,
  fullNameField,
  imagesOnly,
  ninField,
  pdfOnly,
  phoneField,
} from "../fields";
import type { ServiceDefinition } from "../types";

export const exportLicenseDefinition = {
  slug: "export-license",
  version: 2,
  title: "Export License (Limited Company)",
  intro: "Export registration with the Nigerian Export Promotion Council (NEPC) for a limited company.",
  steps: [
    {
      key: "company",
      title: "Company documents",
      sections: [
        {
          key: "company",
          title: "Company",
          fields: [
            addressLine("companyAddress", "Company address"),
            document("certificateOfIncorporation", "Certificate of incorporation", {
              documentType: "certificate_of_incorporation",
            }),
            document("statusReport", "Status report", { documentType: "status_report" }),
            document("memorandum", "Memorandum of Association", { documentType: "memorandum_of_association" }),
          ],
        },
        {
          key: "resolution",
          title: "Board resolution",
          fields: [
            document("boardResolutionLetter", "Board resolution letter on company letterhead", {
              documentType: "board_resolution_letter",
              description: "Signed by the directors, on the company's letterhead.",
            }),
            document("boardResolutionPdf", "Board resolution (PDF)", {
              documentType: "board_resolution_pdf",
              kinds: pdfOnly,
            }),
            document("directorSignatures", "Director signatures", {
              documentType: "director_signature",
              maxFiles: 10,
              description: "One file per director: signature on plain white paper.",
            }),
            document("companySeal", "Company stamp or seal", {
              documentType: "company_seal",
              kinds: [...imagesOnly, "pdf"],
              description: "A clear impression of the stamp or seal on white paper.",
            }),
          ],
        },
      ],
    },
    {
      key: "signatory",
      title: "Contact person",
      description: "The director applying on the company's behalf.",
      sections: [
        {
          key: "signatory",
          title: "Contact person",
          fields: [fullNameField(), emailField(), phoneField(), dateOfBirthField(), ninField(), bvnField()],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
