import { connection } from "next/server";

import { getEnv } from "@/lib/env";
import { buildOpenApiDocument } from "@/lib/openapi/document";

let cached: string | undefined;

/** The OpenAPI 3.1 document, generated from the routes' own Zod contracts. Public: it contains no data. */
export async function GET() {
  // The server URL comes from the runtime environment, so this is built per deployment, not at build time.
  await connection();
  cached ??= JSON.stringify(buildOpenApiDocument(getEnv().APP_BASE_URL));
  return new Response(cached, {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
