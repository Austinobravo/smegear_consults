import { expect } from "@playwright/test";

import { E2E_PORTS } from "./constants";

type Captured = { to: string; subject: string; text: string; receivedAt: string };

async function messages(): Promise<Captured[]> {
  const response = await fetch(`http://127.0.0.1:${E2E_PORTS.mailbox}/messages`);
  return (await response.json()) as Captured[];
}

/** Waits for the newest email to an address whose subject matches, sent after `since`. */
export async function waitForMail(to: string, subject: RegExp, since: Date): Promise<Captured> {
  let found: Captured | undefined;
  await expect
    .poll(
      async () => {
        found = (await messages())
          .filter((m) => m.to === to.toLowerCase() && subject.test(m.subject) && new Date(m.receivedAt) >= since)
          .at(-1);
        return Boolean(found);
      },
      { timeout: 15_000, message: `email to ${to} matching ${subject}` },
    )
    .toBe(true);
  return found!;
}

export function linkFrom(mail: Captured): string {
  const match = /https?:\/\/\S+token=[A-Za-z0-9_-]+/.exec(mail.text);
  if (!match) throw new Error("No link in email");
  return match[0];
}

export function codeFrom(mail: Captured): string {
  const match = /code is (\d{6})/.exec(mail.text);
  if (!match) throw new Error("No code in email");
  return match[1]!;
}
