import { addressLine, document, imagesOnly, LIMITS } from "../fields";
import { YES_NO_OPTIONS } from "../nigeria";
import { REGISTRATION_RULES } from "../rules";
import type { ServiceDefinition } from "../types";

const rules = REGISTRATION_RULES.nafdac;

const sop = (key: string, label: string, documentType: string) =>
  document(key, `SOP for ${label}`, { documentType, description: "Standard operating procedure (PDF or images)." });

export const nafdacDefinition = {
  slug: "nafdac",
  version: 2,
  title: "NAFDAC Product Registration",
  intro:
    "Product registration with NAFDAC. You can register several products in one application; each product has its own label details, ingredients and documents.",
  steps: [
    {
      key: "company",
      title: "Company documents",
      sections: [
        {
          key: "general",
          title: "General requirements",
          fields: [
            document("cacCertificate", "CAC certificate", { documentType: "cac_certificate" }),
            document("tinRegistration", "TIN registration", { documentType: "tin_registration" }),
            document("applicationLetter", "Application letter", {
              documentType: "application_letter",
              description: "On company letterhead, naming each product to be registered.",
            }),
            document("trademarkRegistration", "Trademark registration", { documentType: "trademark_registration" }),
            document("productionManagerDocuments", "Production manager's documents", {
              documentType: "production_manager_documents",
              maxFiles: 5,
              description: "CV, qualifications and appointment letter of the production manager.",
            }),
            document("organogram", "Company organogram", { documentType: "organogram" }),
            document("productionFlowChart", "Production flow chart", { documentType: "production_flow_chart" }),
          ],
        },
        {
          key: "sops",
          title: "Standard operating procedures",
          fields: [
            sop("sopProduction", "production", "sop_production"),
            sop("sopDistribution", "distribution", "sop_distribution"),
            sop("sopRecall", "product recall", "sop_recall"),
            sop("sopQualityAssurance", "quality assurance", "sop_quality_assurance"),
            sop("sopComplaints", "customer complaints", "sop_customer_complaints"),
          ],
        },
        {
          key: "additional",
          title: "Additional requirements",
          fields: [
            document("fumigationCertificate", "Fumigation certificate", { documentType: "fumigation_certificate" }),
            document("medicalCertificate", "Medical certificate of fitness or food handler's certificate", {
              documentType: "medical_certificate",
              maxFiles: 5,
              description: "For staff who handle the product.",
            }),
          ],
        },
      ],
    },
    {
      key: "products",
      title: "Products",
      sections: [
        {
          key: "products",
          title: "Products",
          fields: [
            {
              type: "group",
              key: "products",
              label: "Products",
              repeat: { min: 1, max: rules.maxProducts, itemLabel: "Product", addLabel: "Add another product" },
              fields: [
                { type: "text", key: "name", label: "Product name", required: true, maxLength: LIMITS.orgName },
                {
                  type: "text",
                  key: "manufacturerName",
                  label: "Manufacturer name",
                  required: true,
                  maxLength: LIMITS.orgName,
                  description: "Exactly as it appears on your CAC documents.",
                },
                addressLine("factoryAddress", "Factory address"),
                {
                  type: "group",
                  key: "ingredients",
                  label: "Ingredients",
                  description: "In descending order of proportion: the largest ingredient first.",
                  repeat: { min: 1, max: rules.maxIngredients, itemLabel: "Ingredient", addLabel: "Add an ingredient" },
                  fields: [
                    { type: "text", key: "name", label: "Ingredient", required: true, maxLength: 120 },
                    {
                      type: "number",
                      key: "proportion",
                      label: "Proportion (%)",
                      min: 0,
                      max: 100,
                      description: "Optional. Percentage of the product by weight or volume.",
                    },
                  ],
                },
                {
                  type: "text",
                  key: "netContent",
                  label: "Net content or weight",
                  required: true,
                  maxLength: 40,
                  example: "500 g",
                },
                { type: "text", key: "batchNumber", label: "Batch number", required: true, maxLength: 40 },
                {
                  type: "textarea",
                  key: "directionsForUse",
                  label: "Directions for use",
                  required: true,
                  maxLength: LIMITS.paragraph,
                },
                { type: "date", key: "manufacturingDate", label: "Manufacturing date", required: true, notFuture: true },
                {
                  type: "date",
                  key: "bestBeforeDate",
                  label: "Best-before date",
                  required: true,
                  after: "manufacturingDate",
                },
                {
                  type: "radio",
                  key: "firstTimeRegistration",
                  label: "Is this the product's first NAFDAC registration?",
                  required: true,
                  options: YES_NO_OPTIONS,
                },
                {
                  type: "text",
                  key: "nafdacNumber",
                  label: "NAFDAC registration number",
                  required: true,
                  maxLength: 20,
                  example: "A1-1234",
                  description: "For renewals and variations only. First-time products do not have one yet.",
                  visibleWhen: { field: "firstTimeRegistration", equals: "no" },
                },
                {
                  type: "textarea",
                  key: "storageConditions",
                  label: "Storage conditions",
                  required: true,
                  maxLength: 500,
                  example: "Store in a cool, dry place away from direct sunlight.",
                },
                {
                  type: "textarea",
                  key: "wasteDisposalInfo",
                  label: "Waste disposal information or signage",
                  required: true,
                  maxLength: 500,
                },
                document("artwork", "Coloured product artwork or label", {
                  documentType: "product_artwork",
                  kinds: [...imagesOnly, "pdf"],
                  maxFiles: 3,
                }),
                document("productImages", "Images of the product from different views", {
                  documentType: "product_image",
                  kinds: imagesOnly,
                  maxFiles: rules.maxProductImages,
                  description: "Front, back and sides of the finished, labelled product.",
                }),
                document("labAnalysis", "Laboratory analysis", { documentType: "laboratory_analysis", maxFiles: 3 }),
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;
