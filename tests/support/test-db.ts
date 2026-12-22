import { createServer } from "node:net";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import { applySeed } from "@/lib/db/seed";
import { type MailMessage, setMailTransport } from "@/lib/mailer";

import { createMigratedDatabase, serveDatabase } from "./pglite";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export type SentMail = MailMessage & { from: string };

/**
 * A migrated, seeded PostgreSQL (PGlite) for one test file, reached through the
 * application's own Prisma client, plus an in-memory mailbox.
 */
export function setupTestDatabase() {
  const state: { pglite?: PGlite; stop?: () => Promise<void>; prisma?: PrismaClient } = {};
  const outbox: SentMail[] = [];
  const capture = {
    async send(message: SentMail) {
      outbox.push(message);
      return { messageId: `test-${outbox.length}` };
    },
    async verify() {},
  };

  beforeAll(async () => {
    state.pglite = await createMigratedDatabase();
    const server = await serveDatabase(state.pglite, await freePort());
    state.stop = server.stop;
    process.env.DATABASE_URL = server.url;
    // PGlite's socket server interleaves protocol messages from parallel connections, which a real
    // PostgreSQL never does. One pooled connection keeps it faithful; concurrency safety comes from the
    // conditional updates under test, which behave the same however requests are scheduled.
    process.env.DATABASE_POOL_MAX = "1";
    state.prisma = getDb();
    await applySeed(state.prisma);
    setMailTransport(capture);
  }, 120_000);

  afterAll(async () => {
    setMailTransport(null);
    await state.prisma?.$disconnect();
    await state.stop?.();
    await state.pglite?.close();
  });

  return {
    get prisma() {
      return state.prisma!;
    },
    outbox,
    /** Replaces the mailbox with a custom send (e.g. one that fails); `restoreMail()` puts the capturing one back. */
    useMail(send: (message: SentMail) => Promise<{ messageId?: string }>) {
      setMailTransport({ send, verify: async () => {} });
    },
    restoreMail() {
      setMailTransport(capture);
    },
    /** The most recent email sent to an address. */
    lastMailTo(address: string): SentMail {
      const mail = outbox.findLast((m) => m.to === address);
      if (!mail) throw new Error(`No email was sent to ${address}`);
      return mail;
    },
  };
}

let ipCounter = 0;
/** A distinct client per test, so IP-based rate limits never leak between tests. */
export function uniqueMeta() {
  ipCounter += 1;
  return { ip: `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`, userAgent: "vitest" };
}

let emailCounter = 0;
export function uniqueEmail(prefix = "user") {
  emailCounter += 1;
  return `${prefix}${emailCounter}-${Date.now()}@example.com`;
}

export function tokenFrom(mail: SentMail): string {
  const match = /[?&]token=([A-Za-z0-9_-]+)/.exec(mail.text);
  if (!match) throw new Error("No token link in email");
  return match[1]!;
}

export function codeFrom(mail: SentMail): string {
  const match = /code is (\d{6})/.exec(mail.text);
  if (!match) throw new Error("No code in email");
  return match[1]!;
}
