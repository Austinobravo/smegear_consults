import type { ServiceSlug } from "@/registration-engine/catalogue";

/**
 * Photography for the marketing site.
 *
 * Every photo is a web-sized copy in `public/images/photos/` (max 2000px,
 * mozjpeg q78), made from a Pexels original kept outside `public/` in
 * `assets/photo-originals/`. The Pexels licence allows free commercial use
 * without attribution. Credits are recorded here for our own records, keyed
 * by the Pexels photo id in each original's file name.
 *
 * A slot set to `null` falls back to an original branded illustration.
 */

export type Photo = {
  src: `/images/${string}`;
  alt: string;
  width: number;
  height: number;
  /** CSS object-position used when the photo is cropped to fit its frame. */
  position?: string;
  credit: { author: string; source: string; license: "Pexels License" };
};

function pexels(id: number, author: string): Photo["credit"] {
  return {
    author,
    source: `https://www.pexels.com/photo/${id}/`,
    license: "Pexels License",
  };
}

const photos = {
  bookkeeping: {
    src: "/images/photos/business-owner-bookkeeping.jpg",
    alt: "A business owner writing figures beside a calculator and laptop",
    width: 1333,
    height: 2000,
    position: "50% 60%",
    credit: pexels(16282306, "Mohamed Hamdi"),
  },
  handshake: {
    src: "/images/photos/partnership-handshake.jpg",
    alt: "Two people shaking hands across a desk covered in business reports",
    width: 2000,
    height: 1333,
    credit: pexels(7109292, "Tiger Lily"),
  },
  register: {
    src: "/images/photos/filling-register.jpg",
    alt: "A hand filling in an official register book",
    width: 2000,
    height: 1333,
    credit: pexels(17616803, "Connor Scott McManus"),
  },
  documents: {
    src: "/images/photos/stacked-documents.jpg",
    alt: "A stack of bound documents",
    width: 2000,
    height: 1500,
    credit: pexels(159682, "Pixabay"),
  },
  thankYou: {
    src: "/images/photos/thank-you.jpg",
    alt: "Wooden blocks spelling thank you",
    width: 1333,
    height: 2000,
    position: "50% 75%",
    credit: pexels(10678400, "Ann H"),
  },
  registrationDesk: {
    src: "/images/photos/registration-desk.jpg",
    alt: "A registration desk sign",
    width: 2000,
    height: 1333,
    credit: pexels(7648027, "RDNE Stock project"),
  },
  shopShelves: {
    src: "/images/photos/shop-shelves.jpg",
    alt: "Packaged food and drinks on the shelves of a busy shop",
    width: 1331,
    height: 2000,
    position: "50% 35%",
    credit: pexels(19138180, "Joan Pinnick"),
  },
  brand: {
    src: "/images/photos/business-brand.jpg",
    alt: "A business sign on a desk beside a notebook, phone and glasses",
    width: 1333,
    height: 2000,
    position: "50% 40%",
    credit: pexels(8373986, "Darina Belonogova"),
  },
  compliance: {
    src: "/images/photos/financial-compliance.jpg",
    alt: "An accountant checking stamped financial documents with a calculator",
    width: 1333,
    height: 2000,
    credit: pexels(8297030, "Mikhail Nilov"),
  },
  signing: {
    src: "/images/photos/signing-forms.jpg",
    alt: "A person signing official application forms",
    width: 1334,
    height: 2000,
    position: "50% 65%",
    credit: pexels(8943325, "Mikhail Nilov"),
  },
  signingCounter: {
    src: "/images/photos/signing-counter.jpg",
    alt: "A client signing documents at a service counter while a consultant points to the details",
    width: 2400,
    height: 1602,
    position: "60% 50%",
    credit: pexels(8730991, "Mikhail Nilov"),
  },
  archiveFolders: {
    src: "/images/photos/archive-folders.jpg",
    alt: "A hand reaching for tied paper folders filed in an archive box",
    width: 1333,
    height: 2000,
    credit: pexels(8371710, "cottonbro studio"),
  },
  openSign: {
    src: "/images/photos/open-welcome-sign.jpg",
    alt: "A shop sign reading Open, Welcome",
    width: 1334,
    height: 2000,
    position: "50% 40%",
    credit: pexels(12100414, "Markus Winkler"),
  },
  reviewingForms: {
    src: "/images/photos/reviewing-forms.jpg",
    alt: "A hand with a pen going through printed forms line by line",
    width: 2000,
    height: 1333,
    credit: pexels(8872417, "MART PRODUCTION"),
  },
  formGuidance: {
    src: "/images/photos/form-guidance.jpg",
    alt: "A consultant pointing a pen at a section of an application form",
    width: 1500,
    height: 2000,
    position: "50% 30%",
    credit: pexels(7736072, "Mikhail Nilov"),
  },
  deskPaperwork: {
    src: "/images/photos/desk-paperwork.jpg",
    alt: "A consultant at a desk sorting paperwork beside a calculator and folders",
    width: 2000,
    height: 1333,
    credit: pexels(8297362, "Mikhail Nilov"),
  },
  lanyards: {
    src: "/images/photos/id-lanyards.jpg",
    alt: "Rows of blue lanyards with identity badges",
    width: 1335,
    height: 2000,
    position: "50% 70%",
    credit: pexels(8761297, "Pavel Danilyuk"),
  },
  appreciate: {
    src: "/images/photos/appreciate-business.jpg",
    alt: "A hand holding a card reading We appreciate your business",
    width: 1333,
    height: 2000,
    position: "50% 55%",
    credit: pexels(7563657, "RDNE Stock project"),
  },
  binders: {
    src: "/images/photos/binders.jpg",
    alt: "A person carrying a stack of black ring binders",
    width: 1333,
    height: 2000,
    credit: pexels(5668873, "Sora Shimazaki"),
  },
} as const satisfies Record<string, Photo>;

export const imagery: {
  /** Full-bleed background behind the home page hero. */
  heroBackground: Photo;
  about: Photo | null;
  howItWorks: Photo | null;
  services: Photo | null;
  contact: Photo | null;
  track: Photo | null;
  /** Customer portal: dashboard and application screens. */
  account: Photo;
  apply: Photo;
  /** Customer portal: privacy and data rights. */
  privacy: Photo;
  /** Staff portal dashboard. */
  staff: Photo;
} = {
  heroBackground: photos.signingCounter,
  about: photos.handshake,
  howItWorks: photos.register,
  services: photos.documents,
  contact: photos.thankYou,
  track: photos.registrationDesk,
  account: photos.deskPaperwork,
  apply: photos.formGuidance,
  privacy: photos.compliance,
  staff: photos.reviewingForms,
};

/**
 * One photo per service, shown on its card and its detail page. None repeats
 * the home page hero or how-it-works photo, so the home page has no duplicates.
 */
export const servicePhotos: Record<ServiceSlug, Photo> = {
  "cac-business-name": photos.openSign,
  "cac-company": photos.signing,
  "ngo-church-mosque-association": photos.handshake,
  scuml: photos.compliance,
  trademark: photos.brand,
  nafdac: photos.shopShelves,
  "export-license": photos.documents,
  "tin-registration": photos.bookkeeping,
};

/** The scroll-scrubbed bento gallery on the home page; `feature` grows to fill the screen. */
export const galleryPhotos = {
  feature: photos.deskPaperwork,
  others: [
    photos.archiveFolders,
    photos.formGuidance,
    photos.lanyards,
    photos.binders,
    photos.reviewingForms,
    photos.appreciate,
    photos.bookkeeping,
    photos.compliance,
  ],
} as const;

/**
 * Sources of the scroll-driven image sequence (frames are pre-rendered into
 * `public/images/sequence/` by `scripts/build-image-sequence.mjs`).
 */
export const sequenceStages = [
  { title: "Prepare", text: "We collect your details and documents, and check them against the agency's requirements." },
  { title: "Review", text: "A consultant reviews every page before anything is filed, and asks you to fix gaps early." },
  { title: "File", text: "We file with the agency and keep your records organised, so nothing goes missing." },
  { title: "Deliver", text: "You receive your certificate and documents, with every step recorded in your account." },
] as const;
