/**
 * Marketing copy shared across pages. Statements about the platform describe
 * capabilities that are part of the product specification; no figures,
 * testimonials or partner claims are invented.
 */

export const processSteps = [
  {
    title: "Choose your registration",
    body: "Pick the service you need and review exactly which details and documents are required before you start.",
  },
  {
    title: "Complete your application",
    body: "Fill in a guided form, upload your documents securely and save your progress to finish later.",
  },
  {
    title: "We review and file",
    body: "Our consultants check everything for completeness. If anything is missing, we tell you exactly what to fix.",
  },
  {
    title: "Track until completion",
    body: "Follow every status update with your application reference, and receive email notifications along the way.",
  },
] as const;

export const benefits = [
  {
    icon: "layers",
    title: "Every registration in one place",
    body: "CAC, incorporated trustees, SCUML, NAFDAC, trademarks and export registration, handled by one team.",
  },
  {
    icon: "list-checks",
    title: "Clear requirements upfront",
    body: "Each service lists required and optional documents, with explanations and examples for complicated fields.",
  },
  {
    icon: "lock",
    title: "Your data stays protected",
    body: "Identity numbers are encrypted and documents are stored privately, accessible only through short-lived secure links.",
  },
  {
    icon: "activity",
    title: "Transparent progress",
    body: "See where your application stands at every stage, from submission and review to approval and completion.",
  },
  {
    icon: "refresh",
    title: "Corrections without starting over",
    body: "If we need more information, you update only what was requested and resubmit.",
  },
  {
    icon: "headset",
    title: "Real consultants behind it",
    body: "Experienced people review your application and guide you through each agency's process.",
  },
] as const;

export type BenefitIcon = (typeof benefits)[number]["icon"];

export const trustPoints = [
  {
    title: "Nigeria Data Protection Act aligned",
    body: "We collect only what each registration requires, record your consent and honour access and deletion requests.",
  },
  {
    title: "Encrypted sensitive information",
    body: "NIN, BVN, bank account numbers and dates of birth are encrypted before they are stored.",
  },
  {
    title: "Private document storage",
    body: "Uploaded IDs, signatures and certificates are never public. Every download is permission-checked.",
  },
  {
    title: "Full audit trail",
    body: "Every status change and administrative action is recorded, so your application history is always accountable.",
  },
] as const;

export const faqs = [
  {
    question: "What is the difference between a business name and a company?",
    answer:
      "A business name is a trading name for a sole proprietor or partnership. The owners are personally responsible for the business's debts. A limited company is a separate legal entity. It can own property and sign contracts in its own name, and shareholders' personal assets are protected.",
  },
  {
    question: "How long does registration take?",
    answer:
      "Timelines depend on the agency and on how complete your documents are. After we review your application we give you an estimate and keep you updated at every stage.",
  },
  {
    question: "Which documents do I need?",
    answer:
      "Each service page lists the details and documents required, and marks which are optional. The application form shows a checklist so you always know what is outstanding.",
  },
  {
    question: "Is my personal information safe?",
    answer:
      "Yes. Sensitive identifiers such as NIN and BVN are encrypted, documents are stored privately and opened only through short-lived secure links, and we never send identity details by email.",
  },
  {
    question: "Can I save my application and continue later?",
    answer:
      "Yes. Your progress is saved as a draft, and you can return to it at any time before you submit.",
  },
  {
    question: "What happens if something is missing or incorrect?",
    answer:
      "Your application moves to “Action required” and we explain exactly what is needed. You update only those items and resubmit. There is no need to start again.",
  },
  {
    question: "Can I register several NAFDAC products in one application?",
    answer:
      "Yes. You can add multiple products to one NAFDAC application, each with its own ingredients, label information and images.",
  },
] as const;
