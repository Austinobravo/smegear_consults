/** Shared by the e2e server and the specs. These accounts exist only in the in-memory e2e database. */
/** E2E_APP_PORT and E2E_SMTP_PORT move the app and the mail catcher when another project on this machine already uses 3100 or 2526. */
export const E2E_PORTS = { app: Number(process.env.E2E_APP_PORT ?? 3100), database: 55433, smtp: Number(process.env.E2E_SMTP_PORT ?? 2526), mailbox: 3199, storage: 3198, graph: 3197 } as const;

/** One staff account per Playwright project, so parallel projects never cancel each other's sign-in codes. */
export const E2E_PROJECTS = ["desktop", "mobile"] as const;

/** Each spec signs in its own staff account, so specs running side by side never cancel each other's codes. */
export const E2E_ADMIN_PURPOSES = ["signin", "review", "portal", "messages", "settings", "whatsapp", "followups", "operations"] as const;

/** WhatsApp in the e2e server: live mode against a local stand-in for Meta's Graph API (mock mode is refused by production builds). */
export const E2E_WHATSAPP = {
  appSecret: "e2e-only-whatsapp-app-secret",
  verifyToken: "e2e-only-whatsapp-verify-token",
  phoneNumberId: "100200300",
  businessAccountId: "400500600",
  businessNumber: "+2348000000001",
} as const;

/** The e2e stand-in for the breach service (Have I Been Pwned's range API) lists only this password. */
export const E2E_BREACHED_PASSWORD = "e2e breached passphrase 1";

export function e2eAdmin(project: string, purpose: (typeof E2E_ADMIN_PURPOSES)[number] = "signin") {
  return {
    email: `e2e.admin.${project}${purpose === "signin" ? "" : `.${purpose}`}@smegear.test`,
    fullName: "Test Admin",
    password: "e2e only staff passphrase",
  };
}
