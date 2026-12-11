import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { buildOpenApiDocument, OPERATIONS } from "@/lib/openapi/document";
import { createRegistrationBody } from "@/modules/registrations/contracts";
import { validateSubmission } from "@/modules/registrations/validation";
import { SERVICE_SLUGS } from "@/registration-engine/catalogue";

const API_ROOT = join(process.cwd(), "src", "app", "api", "v1");
const doc = buildOpenApiDocument("https://example.test") as unknown as {
  openapi: string;
  paths: Record<string, Record<string, { requestBody?: { content: Record<string, { examples?: Record<string, { value: unknown }> }> } }>>;
  components: Record<string, Record<string, unknown>>;
};

/** Every (method, path) that a route file under /api/v1 actually exports. */
function implementedOperations(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "route.ts") {
        const route = relative(API_ROOT, dir).split(sep).join("/");
        if (route === "openapi.json") continue; // The document itself is not documented.
        const path = `/${route}`.replace(/\[(\w+)\]/g, "{$1}");
        const source = readFileSync(full, "utf8");
        for (const [, method] of source.matchAll(/export (?:const|async function) (GET|POST|PUT|PATCH|DELETE)\b/g)) {
          found.push(`${method!.toLowerCase()} ${path}`);
        }
      }
    }
  };
  walk(API_ROOT);
  return found.sort();
}

type RouteConfigSummary = { auth: string[] | "public"; scope?: string; permission?: string };

/** The defineRoute config of every exported handler, read from the route source. */
function implementedConfigs(): Map<string, RouteConfigSummary> {
  const configs = new Map<string, RouteConfigSummary>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "route.ts") {
        const route = relative(API_ROOT, dir).split(sep).join("/");
        if (route === "openapi.json") continue;
        const path = `/${route}`.replace(/\[(\w+)\]/g, "{$1}");
        const source = readFileSync(full, "utf8");
        const handlers = [...source.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = defineRoute\(\s*(\{[^}]*\})/g)];
        handlers.forEach((match, index) => {
          const [, method, config] = match;
          const body = source.slice(match.index, handlers[index + 1]?.index ?? source.length);
          const auth = /auth:\s*(\[[^\]]*\]|"public")/.exec(config!)![1]!;
          // A handler that rejects everyone but staff with 403 is documented as staff-only.
          const staffOnly = /if \(actor\.kind !== "admin"\) throw forbidden/.test(body);
          configs.set(`${method!.toLowerCase()} ${path}`, {
            auth: auth === '"public"' ? "public" : staffOnly ? ["admin"] : [...auth.matchAll(/"(\w+)"/g)].map((m) => m[1]!),
            scope: /scope:\s*"(\w+)"/.exec(config!)?.[1],
            permission: /permission:\s*"([\w.]+)"/.exec(config!)?.[1],
          });
        });
      }
    }
  };
  walk(API_ROOT);
  return configs;
}

describe("OpenAPI document", () => {
  it("documents each endpoint's real access rules: who may call, scope and staff permission", () => {
    const configs = implementedConfigs();
    for (const op of OPERATIONS) {
      const key = `${op.method} ${op.path}`;
      const config = configs.get(key);
      expect(config, `${key} has a defineRoute config`).toBeDefined();
      expect({ auth: op.auth === "public" ? "public" : [...op.auth], scope: op.scope, permission: op.permission }, key).toEqual(config);
    }
  });

  it("documents exactly the endpoints that exist", () => {
    const documented = OPERATIONS.map((op) => `${op.method} ${op.path}`).sort();
    expect(new Set(documented).size).toBe(documented.length);
    expect(documented).toEqual(implementedOperations());
    const inDoc = Object.entries(doc.paths).flatMap(([path, item]) => Object.keys(item).map((m) => `${m} ${path}`)).sort();
    expect(inDoc).toEqual(documented);
  });

  it("is OpenAPI 3.1 and every $ref resolves", () => {
    expect(doc.openapi).toBe("3.1.0");
    const refs = new Set<string>();
    const visit = (node: unknown) => {
      if (Array.isArray(node)) node.forEach(visit);
      else if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
          if (key === "$ref" && typeof value === "string") refs.add(value);
          else visit(value);
        }
      }
    };
    visit(doc);
    expect(refs.size).toBeGreaterThan(10);
    for (const ref of refs) {
      const [, section, name] = ref.match(/^#\/components\/(\w+)\/(.+)$/) ?? [];
      expect(doc.components[section!]?.[name!], ref).toBeDefined();
    }
  });

  it("ships a valid, complete registration example for every service", () => {
    const examples = doc.paths["/registrations"]!.post!.requestBody!.content["application/json"]!.examples!;
    expect(Object.keys(examples).sort()).toEqual([...SERVICE_SLUGS].sort());
    for (const slug of SERVICE_SLUGS) {
      const body = createRegistrationBody.parse(examples[slug]!.value);
      const result = validateSubmission(slug, body.data);
      expect(result.ok ? [] : result.issues, slug).toEqual([]);
    }
  });

  it("never offers query-string API keys and marks admin routes staff-only", () => {
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/"in":"query","name":"(api_key|apiKey|key|token|access_token)"/);
    for (const op of OPERATIONS.filter((o) => o.path.startsWith("/admin"))) {
      expect(op.auth, `${op.method} ${op.path}`).toEqual(["admin"]);
    }
  });
});
