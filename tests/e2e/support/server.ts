/**
 * End-to-end test server: `tsx tests/e2e/support/server.ts` (started by playwright.config.ts).
 *
 * Starts, in one process:
 * - PostgreSQL (PGlite, in memory) with every migration and the seed applied,
 *   plus one staff account that exists only in this throwaway database;
 * - an SMTP sink that captures every email, readable at http://127.0.0.1:<MAILBOX_PORT>/messages;
 * - a stand-in for Cloudinary's upload API on http://127.0.0.1:<STORAGE_PORT>, keeping files in memory;
 * - the production build (`next start`), configured to use all three.
 * Nothing touches a real database, real file storage or sends a real email.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PrismaPg } from "@prisma/adapter-pg";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

import { PrismaClient } from "../../../src/generated/prisma/client";
import { hashPassword } from "../../../src/lib/crypto/passwords";
import { applySeed } from "../../../src/lib/db/seed";
import { createMigratedDatabase, serveDatabase } from "../../support/pglite";

import { E2E_ADMIN_PURPOSES, E2E_BREACHED_PASSWORD, E2E_PORTS, E2E_PROJECTS, E2E_WHATSAPP, e2eAdmin } from "./constants";

type Captured = { to: string; subject: string; text: string; receivedAt: string };
const mailbox: Captured[] = [];

async function startDatabase() {
  const pglite: PGlite = await createMigratedDatabase();
  const server = await serveDatabase(pglite, E2E_PORTS.database);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: server.url, max: 1 }) });
  await applySeed(prisma);
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { key: "SUPER_ADMIN" } });
  for (const project of E2E_PROJECTS) {
    for (const purpose of E2E_ADMIN_PURPOSES) {
      const admin = e2eAdmin(project, purpose);
      await prisma.adminUser.create({
        data: { email: admin.email, fullName: admin.fullName, roleId: role.id, passwordHash: await hashPassword(admin.password) },
      });
    }
  }
  await prisma.$disconnect();
  return server.url;
}

function startSmtpSink() {
  const smtp = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(_auth, _session, callback) {
      callback(null, { user: "e2e" });
    },
    onData(stream, session, callback) {
      simpleParser(stream)
        .then((mail) => {
          for (const recipient of session.envelope.rcptTo) {
            mailbox.push({
              to: recipient.address.toLowerCase(),
              subject: mail.subject ?? "",
              text: mail.text ?? "",
              receivedAt: new Date().toISOString(),
            });
          }
          callback();
        })
        .catch((error: Error) => callback(error));
    },
  });
  smtp.listen(E2E_PORTS.smtp, "127.0.0.1");

  createHttpServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url?.startsWith("/messages") ? mailbox : []));
  }).listen(E2E_PORTS.mailbox, "127.0.0.1");
}

/**
 * Cloudinary's SDK reads CLOUDINARY_URL when it loads; its `upload_prefix` points every
 * upload, delete and signed download at this server instead of api.cloudinary.com, so the
 * application code under test is unchanged. Only the three calls the app makes are served.
 */
function startStorageStub() {
  const files = new Map<string, Buffer>();
  createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const field = (name: string) => {
        const text = body.toString("latin1");
        const multipart = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text);
        return multipart?.[1] ?? new URLSearchParams(text).get(name) ?? url.searchParams.get(name);
      };
      if (req.method === "POST" && url.pathname.endsWith("/upload")) {
        const publicId = field("public_id");
        if (!publicId) return json(400, { error: { message: "public_id missing" } });
        const start = body.indexOf("\r\n\r\n", body.indexOf('name="file"'));
        const end = body.lastIndexOf("\r\n--");
        files.set(publicId, start >= 0 && end > start ? body.subarray(start + 4, end) : Buffer.alloc(0));
        return json(200, { public_id: publicId, version: 1 });
      }
      if (req.method === "POST" && url.pathname.endsWith("/destroy")) {
        const publicId = field("public_id") ?? "";
        return json(200, { result: files.delete(publicId) ? "ok" : "not found" });
      }
      if (req.method === "GET" && url.pathname.endsWith("/download")) {
        const data = files.get(url.searchParams.get("public_id") ?? "");
        if (!data) return json(404, { error: { message: "not found" } });
        res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment" });
        return res.end(data);
      }
      json(404, { error: { message: "unknown call" } });
    });
  }).listen(E2E_PORTS.storage, "127.0.0.1");
}

/**
 * Stands in for Meta's Graph API (WHATSAPP_GRAPH_URL points here): accepts outgoing messages
 * and template submissions, approves submitted templates when they are listed, and shows
 * what was sent at GET /sent, so specs can check what reached "WhatsApp".
 */
function startGraphStub() {
  const sent: { id: string; to: string; type: string; text: string | null; template: string | null }[] = [];
  const templates: { id: string; name: string; language: string; category: string }[] = [];
  createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (url.pathname === "/sent") return json(200, sent);
      // Stand-in for the breach service's range API (PASSWORD_BREACH_API_URL points here).
      if (url.pathname.startsWith("/range/")) {
        const hash = createHash("sha1").update(E2E_BREACHED_PASSWORD).digest("hex").toUpperCase();
        const prefix = url.pathname.slice("/range/".length).toUpperCase();
        const lines = ["0018A45C4D1DEF81644B54AB7F969B88D65:0"];
        if (hash.startsWith(prefix)) lines.push(`${hash.slice(5)}:42`);
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(lines.join("\r\n"));
      }
      if (req.headers.authorization !== "Bearer e2e-whatsapp-token") return json(401, { error: { code: 190, message: "bad token" } });
      type GraphBody = {
        to?: string;
        type?: string;
        name?: string;
        language?: string;
        category?: string;
        text?: { body?: string };
        image?: { caption?: string };
        document?: { caption?: string };
        template?: { name?: string };
      };
      const body = (chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}) as GraphBody;
      if (req.method === "POST" && url.pathname.endsWith(`/${E2E_WHATSAPP.phoneNumberId}/messages`)) {
        const id = `wamid.e2e.${sent.length + 1}`;
        sent.push({ id, to: String(body.to), type: String(body.type), text: body.text?.body ?? body.image?.caption ?? body.document?.caption ?? null, template: body.template?.name ?? null });
        return json(200, { messaging_product: "whatsapp", contacts: [{ wa_id: body.to }], messages: [{ id }] });
      }
      if (url.pathname.endsWith(`/${E2E_WHATSAPP.businessAccountId}/message_templates`)) {
        if (req.method === "POST") {
          const id = `tmpl-${templates.length + 1}`;
          templates.push({ id, name: String(body.name), language: String(body.language), category: String(body.category) });
          return json(200, { id, status: "PENDING", category: body.category });
        }
        return json(200, { data: templates.map((t) => ({ ...t, status: "APPROVED" })) });
      }
      json(404, { error: { code: 100, message: "unknown call" } });
    });
  }).listen(E2E_PORTS.graph, "127.0.0.1");
}

async function main() {
  const databaseUrl = await startDatabase();
  startSmtpSink();
  startStorageStub();
  startGraphStub();

  const nextBin = path.resolve(__dirname, "../../../node_modules/next/dist/bin/next");
  const app = spawn(process.execPath, [nextBin, "start", "--port", String(E2E_PORTS.app)], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      DATABASE_POOL_MAX: "1",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(E2E_PORTS.smtp),
      SMTP_SECURE: "false",
      SMTP_USER: "e2e",
      SMTP_PASS: "e2e",
      MAIL_FROM: "no-reply@smegear.test",
      CLOUDINARY_URL: `cloudinary://e2e:e2e@e2e?upload_prefix=http://127.0.0.1:${E2E_PORTS.storage}`,
      PASSWORD_BREACH_API_URL: `http://127.0.0.1:${E2E_PORTS.graph}`,
      WHATSAPP_ENABLED: "true",
      WHATSAPP_MODE: "live",
      WHATSAPP_ACCESS_TOKEN: "e2e-whatsapp-token",
      WHATSAPP_PHONE_NUMBER_ID: E2E_WHATSAPP.phoneNumberId,
      WHATSAPP_BUSINESS_ACCOUNT_ID: E2E_WHATSAPP.businessAccountId,
      WHATSAPP_APP_SECRET: E2E_WHATSAPP.appSecret,
      WHATSAPP_VERIFY_TOKEN: E2E_WHATSAPP.verifyToken,
      WHATSAPP_BUSINESS_NUMBER: E2E_WHATSAPP.businessNumber,
      WHATSAPP_GRAPH_URL: `http://127.0.0.1:${E2E_PORTS.graph}`,
    },
  });
  const stop = () => app.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  app.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((error: unknown) => {
  console.error("E2E server failed to start:", error);
  process.exit(1);
});
