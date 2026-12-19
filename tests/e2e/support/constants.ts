/** Shared by the e2e server and the specs. These accounts exist only in the in-memory e2e database. */
/** E2E_APP_PORT and E2E_SMTP_PORT move the app and the mail catcher when another project on this machine already uses 3100 or 2526. */
export const E2E_PORTS = { app: Number(process.env.E2E_APP_PORT ?? 3100), database: 55433, smtp: Number(process.env.E2E_SMTP_PORT ?? 2526), mailbox: 3199, storage: 3198 } as const;

/** One staff account per Playwright project, so parallel projects never cancel each other's sign-in codes. */
export const E2E_PROJECTS = ["desktop", "mobile"] as const;

/** Each spec signs in its own staff account, so specs running side by side never cancel each other's codes. */
export const E2E_ADMIN_PURPOSES = ["signin", "review", "portal", "messages", "settings"] as const;

export function e2eAdmin(project: string, purpose: (typeof E2E_ADMIN_PURPOSES)[number] = "signin") {
  return {
    email: `e2e.admin.${project}${purpose === "signin" ? "" : `.${purpose}`}@smegear.test`,
    fullName: "Test Admin",
    password: "e2e only staff passphrase",
  };
}
