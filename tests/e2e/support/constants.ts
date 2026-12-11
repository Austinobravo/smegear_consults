/** Shared by the e2e server and the specs. These accounts exist only in the in-memory e2e database. */
export const E2E_PORTS = { app: 3100, database: 55433, smtp: 2526, mailbox: 3199, storage: 3198 } as const;

/** One staff account per Playwright project, so parallel projects never cancel each other's sign-in codes. */
export const E2E_PROJECTS = ["desktop", "mobile"] as const;

/** Each spec signs in its own staff account, so specs running side by side never cancel each other's codes. */
export const E2E_ADMIN_PURPOSES = ["signin", "review", "portal"] as const;

export function e2eAdmin(project: string, purpose: (typeof E2E_ADMIN_PURPOSES)[number] = "signin") {
  return {
    email: `e2e.admin.${project}${purpose === "signin" ? "" : `.${purpose}`}@smegear.test`,
    fullName: "Test Admin",
    password: "e2e only staff passphrase",
  };
}
