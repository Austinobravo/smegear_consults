/**
 * Registration service catalogue: the public description of each service.
 *
 * Isomorphic (safe for client and server). This is the single source of truth
 * for service identity (slug, code) and marketing copy. Phase 5 attaches the
 * field and document definitions to these entries, and the database seed
 * creates one `RegistrationService` row per entry.
 */

export const SERVICE_SLUGS = [
  "cac-business-name",
  "cac-company",
  "ngo-church-mosque-association",
  "scuml",
  "trademark",
  "nafdac",
  "export-license",
  "tin-registration",
] as const;

export type ServiceSlug = (typeof SERVICE_SLUGS)[number];

export type ServiceIcon =
  | "store"
  | "building"
  | "hand-heart"
  | "shield-check"
  | "badge-check"
  | "flask"
  | "ship"
  | "receipt";

export type RequirementGroup = {
  title: string;
  items: readonly string[];
};

export type ServiceCatalogueEntry = {
  slug: ServiceSlug;
  /** Three-letter code used in application references, e.g. SMG-BNR-2612-7KQ4M9. */
  code: string;
  name: string;
  /** Regulator that issues the registration. */
  agency: string;
  icon: ServiceIcon;
  summary: string;
  description: readonly string[];
  idealFor: readonly string[];
  requirements: readonly RequirementGroup[];
};

export const serviceCatalogue: readonly ServiceCatalogueEntry[] = [
  {
    slug: "cac-business-name",
    code: "BNR",
    name: "CAC Business Name Registration",
    agency: "Corporate Affairs Commission (CAC)",
    icon: "store",
    summary:
      "Register a business name for a sole proprietorship or partnership and trade under it legally.",
    description: [
      "A registered business name lets you open a business bank account, issue invoices in your trading name and build customer trust.",
      "We check your proposed names, prepare the filing with the Corporate Affairs Commission and keep you updated until your certificate is issued.",
    ],
    idealFor: ["Sole traders", "Freelancers and consultants", "Small partnerships", "Online sellers"],
    requirements: [
      {
        title: "Your details",
        items: [
          "Surname, first name and other name",
          "Date of birth, gender and phone number",
          "Residential address (state, LGA, city/town, house number, street)",
        ],
      },
      {
        title: "Business details",
        items: [
          "Nature of business",
          "Two proposed business names",
          "Business address and a functional email address",
        ],
      },
      {
        title: "Documents",
        items: ["NIN slip", "Passport photograph", "Signature photograph"],
      },
    ],
  },
  {
    slug: "cac-company",
    code: "COY",
    name: "CAC Company Registration",
    agency: "Corporate Affairs Commission (CAC)",
    icon: "building",
    summary:
      "Incorporate a private limited company with directors, shareholders and a registered address.",
    description: [
      "A limited liability company is a separate legal entity. It protects owners' personal assets and is often required for contracts, investment and government licences.",
      "We handle name availability, director and shareholder details, share allotment and the incorporation filing with the Corporate Affairs Commission.",
    ],
    idealFor: ["Growing SMEs", "Businesses raising investment", "Government and corporate contractors", "Joint ventures"],
    requirements: [
      {
        title: "Directors",
        items: [
          "Full name, date of birth, gender and nationality",
          "Phone, email and home address",
          "ID card and signature",
        ],
      },
      {
        title: "Shareholders",
        items: [
          "Full name, date of birth, gender and nationality",
          "Means of identification and signature",
          "Number of shares allotted to each shareholder",
        ],
      },
      {
        title: "Company and witness",
        items: [
          "Proposed name, nature and objectives of business",
          "Business address and functional email address",
          "Witness details, ID number, address and signature",
        ],
      },
    ],
  },
  {
    slug: "ngo-church-mosque-association",
    code: "NGO",
    name: "NGO, Church, Mosque & Association Registration",
    agency: "Corporate Affairs Commission (CAC): Incorporated Trustees",
    icon: "hand-heart",
    summary:
      "Register an NGO, church, mosque, club or association as incorporated trustees.",
    description: [
      "Registration as incorporated trustees gives your organisation legal recognition, the ability to own property and open bank accounts in its name, and credibility with donors and members.",
      "We help you prepare your proposed names, aims and objectives and the details and documents of every trustee.",
    ],
    idealFor: ["Non-governmental organisations", "Churches and ministries", "Mosques and Islamic societies", "Associations, clubs and foundations"],
    requirements: [
      {
        title: "Organisation",
        items: [
          "At least three proposed names",
          "Office address",
          "Aims and objectives",
        ],
      },
      {
        title: "Chairman, secretary and other trustees",
        items: [
          "Full name, NIN, date of birth, phone and email",
          "Residential address",
          "ID card, passport photograph and signature on plain white paper",
        ],
      },
    ],
  },
  {
    slug: "scuml",
    code: "SCU",
    name: "SCUML Certificate",
    agency: "Special Control Unit against Money Laundering (SCUML), EFCC",
    icon: "shield-check",
    summary:
      "Obtain the SCUML certificate required for designated non-financial businesses and professions.",
    description: [
      "Designated non-financial businesses and professions, such as dealers in real estate, vehicles, precious stones and metals, hotels and consultancies, are required to register with SCUML. Banks commonly request the certificate to operate corporate accounts.",
      "We compile your company, identity and banking information and manage the registration on your behalf.",
    ],
    idealFor: ["Real estate and estate agents", "Car dealers", "Hotels and hospitality", "Consultancies and NGOs"],
    requirements: [
      {
        title: "Company",
        items: ["CAC documents and RC number", "Tax Identification Number (TIN)", "Company address"],
      },
      {
        title: "Contact person",
        items: ["NIN, BVN and date of birth", "Phone number and email address"],
      },
      {
        title: "Bank",
        items: ["Bank name", "Account number and account name"],
      },
    ],
  },
  {
    slug: "trademark",
    code: "TMK",
    name: "Trademark Registration",
    agency: "Trademarks, Patents and Designs Registry (Federal Ministry of Industry, Trade and Investment)",
    icon: "badge-check",
    summary:
      "Protect your brand name and logo so competitors cannot use them.",
    description: [
      "A registered trademark gives you exclusive rights to your brand in your class of goods or services and the legal basis to act against imitation.",
      "We prepare your application and submit it to the Trademarks Registry.",
    ],
    idealFor: ["Product brands", "Restaurants and retail", "Manufacturers", "Tech and service companies"],
    requirements: [
      {
        title: "Mark",
        items: ["Proposed trademark name", "Logo, if your mark includes one"],
      },
      {
        title: "Owner",
        items: ["CAC documents", "Email address and phone number", "Company contact address"],
      },
    ],
  },
  {
    slug: "nafdac",
    code: "NAF",
    name: "NAFDAC Product Registration",
    agency: "National Agency for Food and Drug Administration and Control (NAFDAC)",
    icon: "flask",
    summary:
      "Register food, drinks, cosmetics and other regulated products, with several products in one application.",
    description: [
      "Regulated products must carry a NAFDAC registration number before they can be manufactured, imported, advertised, sold or distributed in Nigeria.",
      "We organise your company documents, standard operating procedures, laboratory analysis and the label information for every product, and guide you through the process.",
    ],
    idealFor: ["Food and beverage producers", "Cosmetics and personal care brands", "Water and juice factories", "Importers and distributors"],
    requirements: [
      {
        title: "Company documents",
        items: [
          "CAC certificate, TIN and trademark registration",
          "Application letter naming the product(s)",
          "Company organogram and production flow chart",
          "Production manager documents",
        ],
      },
      {
        title: "Procedures and certificates",
        items: [
          "SOPs for production, distribution, recall, quality assurance and customer complaints",
          "Laboratory analysis",
          "Fumigation certificate and food handler / medical fitness certificate",
        ],
      },
      {
        title: "For each product",
        items: [
          "Coloured artwork/label and images of different product views",
          "Ingredients in descending order of proportion",
          "Net content, batch number, directions for use and storage conditions",
          "Manufacturing and best-before dates, factory address and disposal information",
        ],
      },
    ],
  },
  {
    slug: "export-license",
    code: "EXP",
    name: "Export License (Limited Company)",
    agency: "Nigerian Export Promotion Council (NEPC)",
    icon: "ship",
    summary:
      "Register your limited company as an exporter and obtain the NEPC exporter's certificate.",
    description: [
      "Companies that export goods from Nigeria need the NEPC exporter's certificate to export formally and to access export incentives.",
      "We review your incorporation documents and board resolution and submit a complete application.",
    ],
    idealFor: ["Agro-commodity exporters", "Manufacturers selling abroad", "Solid minerals traders", "Trading companies"],
    requirements: [
      {
        title: "Company documents",
        items: [
          "Certificate of incorporation, status report and Memorandum of Association",
          "Board resolution on company letterhead, signed by directors and stamped with the company seal (PDF)",
        ],
      },
      {
        title: "Contact director",
        items: ["NIN, BVN and date of birth", "Email and phone number", "Company address"],
      },
    ],
  },
  {
    slug: "tin-registration",
    code: "TIN",
    name: "Tax Identification Number (TIN) Registration",
    agency: "Nigeria Revenue Service (NRS), formerly FIRS",
    icon: "receipt",
    summary: "Get a Tax Identification Number for your organisation or for yourself.",
    description: [
      "A TIN is needed to open a corporate bank account, bid for contracts, file tax returns and obtain many licences, including SCUML and NAFDAC registration.",
      "We register the TIN for your business, company or NGO from its CAC documents, or for you as an individual from your NIN, and send you the number when it is issued.",
    ],
    idealFor: ["Newly registered businesses and companies", "NGOs and associations", "Contractors and suppliers", "Individuals who need a TIN"],
    requirements: [
      {
        title: "For an organisation",
        items: ["CAC documents (certificate and status report)"],
      },
      {
        title: "For an individual",
        items: ["Full name and phone number", "NIN", "State of residence"],
      },
    ],
  },
];

export function getServiceBySlug(slug: string): ServiceCatalogueEntry | undefined {
  return serviceCatalogue.find((service) => service.slug === slug);
}
