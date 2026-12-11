/**
 * Configurable business limits, shared by the form (repeater limits, hints)
 * and the server schemas. Change them here; definitions and schemas both read them.
 */
export const REGISTRATION_RULES = {
  ngo: {
    /** Alternatives to propose when the name has not been reserved yet. */
    minProposedNames: 3,
    maxProposedNames: 5,
    /** Trustees besides the chairman and secretary. */
    maxAdditionalTrustees: 10,
  },
  company: {
    maxDirectors: 20,
    maxShareholders: 50,
    /** Smallest total number of shares the company may allot. */
    minTotalShares: 1,
    maxSharesPerShareholder: 1_000_000_000,
  },
  nafdac: {
    maxProducts: 10,
    maxIngredients: 50,
    maxProductImages: 6,
  },
} as const;
