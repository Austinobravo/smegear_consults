/**
 * Creates a staff account: `npm run admin:create`.
 *
 * Use it once to create the first super admin; later staff are invited from
 * the staff portal. The password is typed interactively (hidden), never passed
 * as an argument or environment variable, so it cannot end up in shell history.
 */
import { stdin, stdout } from "node:process";
import { createInterface, type Interface } from "node:readline";

import { config as loadEnv } from "dotenv";

loadEnv({ path: [".env.local", ".env"], quiet: true });

function ask(rl: Interface, question: string): Promise<string> {
  return new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
}

/** Reads a line without echoing it. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error("Run this command in an interactive terminal so the password can be typed privately."));
      return;
    }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (char: string) => {
      switch (char) {
        case "\r":
        case "\n":
        case "\u0004":
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          break;
        case "\u0003":
          stdout.write("\n");
          process.exit(130);
          break;
        case "\u007f":
        case "\b":
          value = value.slice(0, -1);
          break;
        default:
          value += char;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const [{ emailSchema, newPasswordSchema }, { SYSTEM_ROLES }, { createAdminAccount, StaffAccountError }, { getDb }] =
    await Promise.all([
      import("../src/modules/authentication/auth.schema"),
      import("../src/lib/rbac/permissions"),
      import("../src/modules/administration/staff.service"),
      import("../src/lib/db/client"),
    ]);

  console.log("\nCreate an SME GEAR staff account\n");
  const rl = createInterface({ input: stdin, output: stdout });
  const email = emailSchema.safeParse(await ask(rl, "Work email: "));
  if (!email.success) throw new StaffAccountError("That email address is not valid.");
  const fullName = await ask(rl, "Full name: ");
  if (fullName.length < 2) throw new StaffAccountError("Enter the person's full name.");

  console.log("\nRoles:");
  SYSTEM_ROLES.forEach((role, index) => console.log(`  ${index + 1}. ${role.name}: ${role.description}`));
  const choice = (await ask(rl, "Role number [1 = Super admin]: ")) || "1";
  const role = SYSTEM_ROLES[Number(choice) - 1];
  if (!role) throw new StaffAccountError("Choose one of the listed role numbers.");
  rl.close();

  const password = await askHidden("Password (hidden, at least 10 characters): ");
  const check = newPasswordSchema.safeParse(password);
  if (!check.success) throw new StaffAccountError(check.error.issues[0]!.message);
  if ((await askHidden("Type the password again: ")) !== password) {
    throw new StaffAccountError("The passwords do not match.");
  }

  const { id } = await createAdminAccount({ email: email.data, fullName, roleKey: role.key, password });
  console.log(`\nCreated ${role.name} ${email.data} (id ${id}).`);
  console.log("Sign in at /admin/login. A one-time code will be emailed to this address each time.");
  await getDb().$disconnect();
}

/**
 * Prints why the command failed. Messages from our own checks (input, settings)
 * are shown in full; they name settings, never their values. Database errors
 * are reduced to their code, so nothing typed (such as the password) is echoed.
 */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return "Could not create the account.";
  const name = error.constructor.name;
  if (name === "StaffAccountError" || name === "Error") return error.message;
  if (name === "EnvValidationError") {
    return `${error.message}\nFix these in .env.local (see .env.example for the expected format), then run the command again.`;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string") {
    return `Could not create the account: database error ${code}. Check DATABASE_URL and that \`npm run db:migrate\` and \`npm run db:seed\` have been run.`;
  }
  return `Could not create the account (${name}). Check DATABASE_URL and that the database is running.`;
}

main().catch((error: unknown) => {
  console.error(`\n${describeFailure(error)}`);
  process.exit(1);
});
