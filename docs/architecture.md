# SME GEAR — Architecture

Status: Phase 1 baseline (2026-12-09). Each phase updates this document; decisions
that change later are recorded in the decision log at the end rather than erased.

## 1. Repository baseline

| Item | Finding |
| --- | --- |
| Framework | Next.js 16.5.1 (App Router, Turbopack), React 19.3.1 |
| Config | `cacheComponents: true`, `partialPrefetching: true`, Tailwind 4.3 loaded through the `@tailwindcss/turbopack` loader (no PostCSS config) |
| Language | TypeScript 5, `strict: true` |
| Runtime | Node.js 24.11 (local). Prisma 7 requires `^20.19 \|\| ^22.12 \|\| >=24` |
| Database | PostgreSQL 14 running locally as a Windows service. Docker is installed but its daemon is not running |
| Existing code | Create Next App scaffold only; no auth, UI, data layer, tests or env configuration |

Next.js 16 has changes that shape this design (read from `node_modules/next/dist/docs/`):

- **Middleware is now `proxy.ts`.** Next.js documents it for optimistic checks only, not as an authorization layer. Authorization happens in route handlers, Server Actions and the data access layer.
- **Cache Components.** Data is dynamic by default. Reading cookies/headers must happen behind `<Suspense>`. Session reads use `use cache: private` or no cache. `use cache` is reserved for public data (the service catalogue). Cache keys and tags are stored in plain text, so they never contain personal data.
- **Async request APIs.** `params`, `searchParams`, `cookies()` and `headers()` are all async. Route params are typed with the generated `RouteContext<'/path/[id]'>` helper.
- **Proxy body buffering.** When proxy runs on a request, Next.js buffers at most 10 MB of the body and truncates the rest. Upload routes are excluded from the proxy matcher, and the file limit is capped at 9 MB (default 8 MB).
- **Server Action body limit.** Server Actions accept 1 MB by default, so files never travel through Server Actions. They go to the upload route handler.

## 2. Dependency choices

| Concern | Package (pinned) | Note |
| --- | --- | --- |
| Auth (browser) | `next-auth@5.0.0-beta.32` (Auth.js v5) | v5 is the App Router API and has no stable tag yet; v4 (`latest`) uses the legacy API. Pinned exactly. |
| ORM | `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg` | npm `latest` points to 8.0 RC; the stable 7.x line is used. Prisma 7 needs `prisma.config.ts` plus a driver adapter. |
| Validation | `zod@4.6.7` | Single source for request, env, and registration schemas. |
| OpenAPI | `@asteasolutions/zod-to-openapi@9.1.0` | Generates the spec from the same Zod schemas so docs cannot drift. |
| Password/OTP hashing | `@node-rs/argon2` | Argon2id with prebuilt binaries (no node-gyp on Windows/CI). |
| Storage | `cloudinary@2` | Authenticated delivery and signed, expiring URLs. |
| Mail | `nodemailer@10.6.5` | Forced via `overrides`: Auth.js declares an optional peer `^7 \|\| ^8`, which made npm resolve a version with 15 published advisories. Auth.js's email provider is not used. |
| File sniffing | `file-type` | Magic-byte detection; the client MIME type is never trusted. |
| UI | `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react` | shadcn/ui component conventions over Radix primitives. |
| Tests | `vitest@5`, `@playwright/test` | Vitest in the `node` environment for server code; Playwright for UI. |

`effect` (a transitive dependency of the Prisma CLI only) is overridden to `^3.22.1` for a ReDoS advisory. `npm audit` reports 0 vulnerabilities.

Added in later phases when first used: `isomorphic-dompurify` (Phase 11, only where admin-authored HTML is permitted), `swagger-ui-dist` (Phase 7).

## 3. Project structure

```
src/
  app/
    (site)/                marketing pages, customer sign-in and account
    (customer)/            account, dashboard, applications, apply/[service]
    admin/                 admin portal (login, otp, dashboard, registrations, staff, api-keys)
    api/
      auth/[...nextauth]/  customer Auth.js instance
      admin-auth/          admin Auth.js instance + login/OTP challenge routes
      v1/                  versioned REST API
      docs/                Swagger UI page (/api/docs)
  components/
    ui/                    design-system primitives (button, input, dialog, table, ...)
    shared/                site header/footer, empty/error states
    forms/                 registration engine renderer (steps, fields, repeaters)
    uploads/               upload field with progress
    dashboard/             stat cards, timeline, charts
  modules/                 feature modules: domain logic, server-only
    authentication/  registrations/  services/  documents/  administration/
    api-keys/  notifications/  audit/  applicants/
      <module>.schema.ts      Zod schemas (shared by API, actions, OpenAPI)
      <module>.service.ts     use cases; owns transactions
      <module>.repository.ts  Prisma access; the only layer that imports the client
      <module>.policy.ts      authorization decisions (actor x resource x action)
      <module>.dto.ts         response mappers with redaction
  lib/
    env/        prisma/     auth/       crypto/      api/
    cloudinary/ mailer/     rate-limit/ security/    logger/
  registration-engine/     service definitions + engine types (isomorphic, no secrets)
  instrumentation.ts       fail-fast env validation at server start
  proxy.ts                 optimistic redirects, security headers
prisma/  schema.prisma  migrations/  seed.ts
tests/   unit/  integration/  e2e/  support/
docs/    architecture.md  database.md  api.md  security.md  deployment.md
```

Deviation from the suggested structure: there is no separate `src/server/{repositories,services,policies}`
tree. Each feature module holds its own repository, service and policy, so the code for one
feature lives in one place and nothing is duplicated across two parallel trees. Server-only modules
import `server-only`, so importing them into a client component fails the build.

Dependency direction: `app` → `modules` → `lib`. Modules may call other modules' services, never
their repositories. `registration-engine` is imported by both client and server and holds no secrets.

## 4. Authentication and authorization

Three independent authentication contexts resolve to one typed `Actor`:

```ts
type Actor =
  | { kind: "customer"; userId: string; sessionId: string }
  | { kind: "admin"; adminId: string; sessionId: string; permissions: ReadonlySet<Permission> }
  | { kind: "apiClient"; clientId: string; keyId: string; scopes: ReadonlySet<ApiScope> };
```

Every route handler and Server Action starts with `requireActor(request, { allow: [...] })`.
Every data access goes through a policy function. Nothing reads role information from the client.

### 4.1 Customers: Auth.js instance A

- Base path `/api/auth`, cookie prefix `smegear.customer`, secret `AUTH_SECRET`.
- Credentials provider (email + password, Argon2id). An email-verification token is required before an application can be submitted.
- Auth.js credentials sessions use JWTs. To make them revocable, each JWT carries a `sid` that points to a `UserSession` row. The `jwt` callback rejects sessions that are revoked, expired or idle. Password changes and "sign out everywhere" revoke the rows.
- Login is rate limited per IP and per account (PostgreSQL fixed windows). After 5 consecutive failures the account locks with exponential backoff (1 minute, doubling, capped at 1 hour).
- Customer sessions last at most 7 days and end after 3 idle days; staff sessions last at most 24 hours and end after 8 idle hours. Registration, password reset and resend responses never reveal whether an address has an account; a registration for an existing address emails its owner instead.

### 4.2 Administrators: Auth.js instance B, mandatory email OTP

- Separate base path `/api/admin-auth`, cookie prefix `smegear.admin`, secret `ADMIN_AUTH_SECRET`, maximum session age 24 hours. A customer token cannot validate as an admin token: the secret and cookie differ.
- Step 1, a Server Action (`src/app/admin/actions.ts`): checks email and password. On success it creates an `AdminLoginChallenge` and emails a 6-digit OTP. The OTP is stored as an HMAC-SHA256 with `TOKEN_PEPPER`, expires after 10 minutes and allows at most 5 attempts. Resends have a 60-second cooldown and are capped at 3 sends per challenge. The response is identical for unknown emails and wrong passwords. The challenge id travels in an `HttpOnly`, `SameSite=Strict` cookie scoped to `/admin`, never in the URL.
- Step 2, Auth.js credentials provider `admin-otp`: takes `{challengeId, code}`. It counts the attempt atomically before comparing, compares the code in constant time, and consumes the challenge with an atomic `updateMany ... where consumedAt is null` (single use, safe under concurrent requests). It then creates an `AdminSession` row. An admin session can be minted only through this provider.
- Lockout: repeated password or OTP failures lock the account with exponential backoff. Every attempt is written to `AuditLog`.
- Roles and permissions are rows (`AdminRole`, `AdminPermission`, joins plus per-user grant/deny overrides). Permission keys are a TypeScript union, seeded into the database, so a typo fails compilation. Permissions are resolved from the database on each request, never from the token.
- Two Auth.js instances in one app work as designed (Phase 4): separate `basePath`, secret and cookie names, verified by the e2e suite (a customer session is redirected away from `/admin`). The hand-rolled fallback was not needed.
- Admin sessions: 24 hours maximum, 8 hours idle. Permissions are reloaded with the session on every request.
- A browser can hold a staff and a customer session at once. API routes that accept both use the staff session, unless the page sends `x-smegear-session: customer` or `staff` (`src/lib/api/session-header.ts`). The browser API client sends it from the page's path: pages under `/admin` act as staff, all others as the customer. The header only chooses between sessions the browser already holds, so it grants nothing.
- There are no default staff credentials. The first super admin is created on the server with `npm run admin:create`.

### 4.3 External API clients: API keys

- Format `smg_live_<8-char prefix>_<32-byte base64url secret>`. The database stores the prefix (indexed, unique) and `HMAC-SHA256(API_KEY_PEPPER, secret)`. HMAC is used instead of Argon2 because the secret has 256 bits of entropy. The full key is shown once at creation.
- Accepted only as `Authorization: Bearer ...`. Keys in query strings are rejected with 400.
- Keys belong to an `ApiClient` (a partner organization). Scopes: `services:read`, `registrations:create`, `registrations:read`, `documents:write`. A key can read only applications whose `apiClientId` matches its client, and only with `registrations:read`. Being able to create does not imply being able to read.
- Optional per-key CIDR allowlist, expiry, revocation, per-key rate limit, `lastUsedAt`, usage counters, and audit history.
- API keys can never reach `/api/v1/admin/*`. The admin guard accepts only the admin actor kind.

### 4.4 Implementation notes (Phase 4)

- Code: `src/lib/auth/` (Auth.js instances, the session data access layer `session.ts`), `src/modules/authentication/` (services, schemas, lockout), `src/modules/api-keys/`, `src/modules/audit/`, `src/lib/rate-limit/`, `src/lib/mailer/`.
- `src/proxy.ts` only redirects visitors who have no session cookie at all. Real checks happen in `getCustomer` / `getAdmin` / `requirePermission` on every request.
- Session lookups call `await io()` first, so they never run during a prerender (including runtime prerenders for prefetching). Auth.js re-encrypts the token with a random IV, and the lookup hits the database.
- Without SMTP settings, outside production, emails are written to `.mail/` (git-ignored) and only the file name is logged. Production refuses to start without SMTP.
- Audit metadata is redacted by key (passwords, tokens, codes, secrets, NIN/BVN, account numbers); IP addresses are stored hashed.
- Known follow-ups for Phase 11: the client IP is read from `X-Forwarded-For` (first entry), which is only trustworthy behind a proxy that overwrites it; Host-header hardening.

### 4.5 CSRF

- Auth.js endpoints use Auth.js's double-submit CSRF token.
- Session cookies are `HttpOnly`, `Secure` (production) and `SameSite=Lax`.
- Cookie-authenticated mutating API requests must send an `Origin` header that matches `APP_BASE_URL`. Bearer-token requests are exempt because browsers never attach them automatically.
- Server Actions use Next.js's built-in origin check.

## 5. REST API architecture

Implemented in Phase 7. The live reference is Swagger UI at `/api/docs`; the raw OpenAPI 3.1 document is `/api/v1/openapi.json`.

- **Versioned under `/api/v1`, thin handlers.** Every route is `defineRoute(config, handler)` (`src/lib/api/route.ts`). The config declares who may call (`public`, or any of `customer`, `apiClient`, `admin`), the API-key scope, the staff permission and a Zod schema for path params. The wrapper resolves the actor, validates params (an invalid id is 404, so ids are not probed) and runs the handler. It maps errors to the envelope.
- **Actor resolution.**
  - A key in the query string is refused with 400 before anything else.
  - An `Authorization` header is only accepted where API clients are allowed; elsewhere it is 403 `API_KEY_NOT_ALLOWED`, so a key never reaches staff endpoints.
  - Otherwise the staff session is tried first (where staff are allowed), then the customer session.
  - Cookie-authenticated writes must be same-origin (403 `INVALID_ORIGIN`).
  - Staff need the route's permission (403 `FORBIDDEN`).
- **Body parsing never throws to the framework.** `readJson(request, schema)`:
  - A wrong `Content-Type` is 415. A missing or whitespace-only body is 400 `EMPTY_BODY`.
  - The body is read with a 512 KB cap (413); malformed JSON or invalid UTF-8 is 400 `MALFORMED_JSON`.
  - A schema failure is 422 `VALIDATION_FAILED` with field paths.
  - Every request schema is strict, so unknown fields are 422.
  - `readQuery` does the same for query strings (repeated keys become arrays).
  - Multipart uploads use the Phase 6 reader.
- **Envelope.** Success responses are `{ success: true, message, data, meta?, requestId }`; `204` has no body. Failures are `{ success: false, message, code, errors?, requestId }`. Stable codes are listed in the OpenAPI `Error` schema description. Prisma P2002 maps to 409 and P2025 to 404. Anything else is logged as the error class and request id only, and returned as a generic 500.
- **Pagination.** `page` (1–10 000), `pageSize` (1–100, default 20) and `sort` from an allow-list (`-field` for descending), plus typed filters. Lists carry `meta: { page, pageSize, total, totalPages }`.
- **Rate limiting.** PostgreSQL fixed windows (Phase 4) per API key (`rateLimitPerMinute`), per actor for uploads and signed links, and per IP for authentication. API-key responses carry `RateLimit-Remaining`; 429s carry `Retry-After`.
- **Idempotency.** `Idempotency-Key` (8–255 of `A-Z a-z 0-9 _ - : .`) is required on `POST /registrations` from API clients and optional for customers and on `/submit`.
  - Keys are scoped per actor, store a SHA-256 of the canonical body, and last 24 hours.
  - The same body replays the stored response with `Idempotent-Replayed: true`, including client errors (4xx).
  - A different body under the same key is 409 `IDEMPOTENCY_KEY_REUSED`; a key still in progress is 409. A server error releases the key.
- **One-step submission for partners.** `POST /registrations` with `submit: true` validates the whole form before creating anything, so an invalid request leaves no record. It then creates the draft and submits it. If the submit fails (for example unowned files), the new draft is discarded.
  - API clients must send `applicant` (the business owner the client acts for) and may send a unique `externalReference`.
  - Customers cannot send either field; they apply as themselves.
  - Consent to the current privacy policy version is required and recorded.
- **Who may change what.**
  - Customers and API clients edit their own drafts (`GET/PUT /registrations/{id}/draft`), upload to them (`POST /registrations/{id}/documents`), submit and cancel.
  - Only staff can `PATCH` (status transitions, with `registrations.transition`) or `DELETE` (soft delete, with `registrations.delete`). Everyone else gets 403.
  - Owners see only their own applications. Another owner's id is 404, never 403.
- **DTOs only.** Responses are built from explicit `select`s in `src/modules/registrations/dto.ts` and the admin service; no Prisma model is returned.
  - NIN, BVN, ID numbers and TIN are decrypted only to be masked.
  - Bank accounts show the last four digits.
  - Dates of birth become a birth year.
  - Encrypted form answers are never included.
  - Internal notes appear only in staff responses.
- **Caching.** Every API response is `private, no-store` except `openapi.json` and `/api/docs`, which are public for 5 minutes. The OpenAPI document is built at request time because its server URL comes from `APP_BASE_URL`.
- **OpenAPI from code.** `src/lib/openapi/document.ts` lists every operation and points at the same Zod contracts the handlers use; `@asteasolutions/zod-to-openapi` turns them into JSON Schema.
  - Each service's form schema is generated from its registration definition (`definition-schema.ts`) and published as a component (for example `CacCompanyData`), with a complete example per service.
  - A unit test fails if a route file exports a method that is not documented, or the reverse. The same test checks that every `$ref` resolves and that every example passes the real submission validator.
- **Swagger UI** is served from our own origin: `scripts/copy-swagger-ui.mjs` (run by `predev`/`prebuild`) copies `swagger-ui-dist` into `public/swagger-ui/`, which is git-ignored. The page sends a strict CSP with no CDN and no inline script.
- **Deferred.** Resubmission after `ACTION_REQUIRED` is Phase 9. Staff edits to application data and staff-created applications arrived in Phase 10 (§6.5). Status-change emails go through the outbox (§6.3).

## 6. Registration engine

Two artifacts per service, kept in sync by tests:

1. **Service definition** (`src/registration-engine/services/<slug>.ts`, isomorphic). It holds steps, sections and fields: text, textarea, email, phone, number, date, select, radio, checkbox, file and repeating groups. It also defines conditional visibility (`visibleWhen`), help text, examples, document requirements (required/optional, accepted types, the person or product they attach to), repeater limits and a `version`. The React renderer in `components/forms` works only from this.
2. **Server schema** (`src/modules/registrations/schemas/<slug>.ts`, server-only). This is a hand-written, strongly typed Zod schema per service and is the authority. It normalizes values (uppercase CAC names, E.164 phones, trimming), validates NIN/BVN/phone/date bounds and cross-field rules (share totals, distinct NINs among trustees, required chairman and secretary), and validates document requirements. A matching **persister** maps the parsed result into relational rows inside one transaction.

A drift test checks every definition against its schema: field keys, required flags and document types must match. (As built in Phase 5: for each service, removing any required field must make the schema reject, removing any optional field must not, and an unknown key at any level must be rejected.) Conditional rules are expressed once, as data in the definition, and evaluated by a shared pure function on the client (visibility) and the server (requiredness), so the two cannot disagree.

Drafts are partial by nature and cannot satisfy relational constraints. They are stored as one AES-256-GCM-encrypted JSON document on the application (they contain NIN/BVN). They are validated with the schema's lenient draft variant and turned into rows only at submission. This is the one justified JSON blob. Submitted data is fully relational.

Submission orchestration (section 12 of the brief):

1. Validate the body (strict schema) and authorize.
2. Files are already staged: each was uploaded earlier to `/api/v1/uploads` (see 6.2), sniffed, stored in Cloudinary as `authenticated`, and recorded as an `Upload` with status `STAGED`, its owner and an expiry. The submission references upload ids.
3. One short `prisma.$transaction`: create the application, parties, addresses, products and ingredients. Attach uploads as `RegistrationDocument`s, but only uploads owned by the same actor and still `STAGED`. Write status history, the audit log, the notification and an `EmailOutbox` row. Record the idempotency result.
4. Commit, then nudge the outbox with `after()`. A scheduled job also drains it with retries and backoff.
5. Staged uploads that are never attached expire and are deleted from Cloudinary by the cleanup job. Nothing slow (network calls) happens inside a transaction.

### 6.1 Implementation notes (Phase 5)

- **Where things live.** The isomorphic engine is in `src/registration-engine/`:
  - `types.ts` and `conditions.ts`: visibility, pruning, required checks and progress.
  - `formats.ts`: phone (E.164), NIN, BVN, NUBAN, TIN and RC normalisers.
  - `fields.ts`: shared field builders.
  - `rules.ts`: configurable limits.
  - `services/*.ts` and `definitions.ts`: the definitions themselves.

  The server side is in `src/modules/registrations/`:
  - `schemas/*`: the authority.
  - `validation.ts`: the draft and submission pipelines.
  - `persisters/*`: relational writes.
  - `applications.service.ts`.
  - `reference.ts`.
- **Submission pipeline.**
  1. Answers to hidden questions and unknown keys are dropped (`pruneHidden`).
  2. Every visible required field is checked (`missingRequired`).
  3. The strict Zod schema decides.

  Issues come back keyed by dotted path (`directors.0.dateOfBirth`), ready for the form.
- **One transaction per submission.** It makes these changes, in order:
  1. The version-guarded status change to `SUBMITTED`, which also clears the draft.
  2. The persister rows.
  3. Upload attachment. Only uploads owned by the actor, `STAGED`, unexpired, of a format the field accepts, and not used twice qualify. They move to `ATTACHED` with a conditional update, so a file can never join two applications.
  4. `RegistrationDocument` rows linked to the person or product.
  5. Status history and audit.

  Any failure rolls everything back. A completeness check fails the transaction if a persister forgets to link a file.
- **Encryption at rest.** Sensitive columns are encrypted with the row id bound into the authenticated data: NIN, BVN, date of birth, witness ID number, TIN, account number, and the draft itself. Ids are therefore generated before insert (UUIDv7). NIN and BVN get blind indexes; the database's one-NIN-per-application constraint backs up the schema's distinct-trustee rule.
- **Published versions.** Definitions are published by the seed as immutable `ServiceDefinitionVersion` rows (version 2; version 1 held only catalogue copy). The seed refuses to run if a definition changed without a version bump. `createDraft` refuses a service whose published version differs from the code's.
- **Additions to the brief.** These keep the forms unambiguous:
  - a contact person's full name for SCUML and the export licence;
  - a "type of organisation" and "name already reserved?" choice for NGOs, with 3–5 proposed names only when not reserved;
  - a "has a logo?" choice for trademarks;
  - "first-time registration?" for NAFDAC products, which shows the NAFDAC number only for renewals.
  
  LGA is free text; the state is a list of the 36 states and the FCT.
- **Deferred.** The form renderer UI is Phase 9. Upload endpoints are Phase 6; until then nothing creates `Upload` rows outside tests. HTTP routes and idempotency are Phase 7. Submission emails go through the outbox (§6.3). Staff-wide access and review transitions are Phase 10. The transition table is already enforced.

### 6.2 Uploads and private documents (Phase 6)

- **Endpoints.** Session- or API-key-authenticated (API keys since Phase 7, with the `UPLOADS_WRITE` scope for uploads and `REGISTRATIONS_READ` for document links).
  - `POST /api/v1/uploads`: multipart with `file`, `documentType` and, normally, `applicationId`. Returns 201 with the upload id the form references.
  - `DELETE /api/v1/uploads/{id}`: deletes a staged file.
  - `GET /api/v1/uploads/{id}/download`: the owner's own upload.
  - `GET /api/v1/documents/{id}/download`: an application's owner, or staff with `documents.read`. Audited as `document.link_issued`.

  Downloads answer `303` to a Cloudinary signed download link valid for `SIGNED_URL_TTL_SECONDS`, with `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`. Mutations require a same-origin `Origin` header.
- **Body handling.** `readMultipart` checks the content type (415) and Content-Length (413). It counts the stream as it reads (413) and treats an empty or malformed body as 400. The cap is `UPLOAD_MAX_FILE_BYTES` plus 64 KB for the form fields. The proxy does not run on `/api`, so its 10 MB buffer does not apply.
- **File checks** (`modules/uploads/file-check.ts`):
  - The format comes from magic bytes (`file-type`), not from the name or the browser.
  - The extension and any declared MIME type must agree with the detected format, which must be one the field accepts.
  - Empty and oversized files are refused.
  - PDFs that are encrypted or contain JavaScript, launch actions, embedded files, XFA or form submission are refused. This byte scan is best-effort, because compressed object streams can hide names. Files are therefore only ever served as attachments from Cloudinary, never inline from our origin.
  - The original name is kept for display only, sanitised. Public ids are server-generated (UUIDv7).
- **Context.** An upload records its owner, its `documentType` and, when given, its `applicationId`. The application must be the actor's own and still a draft, and the document type must be one its service asks for. At submission, a file may only be attached to the application and document type it was uploaded for.
- **Ordering without a distributed transaction.**
  1. The row is written `STAGED`, with an expiry.
  2. The bytes go to Cloudinary, with overwrite disabled.
  3. If that fails, the row becomes `FAILED`.

  Deletion claims the row first (`DELETED` with `deletedAt` null, meaning "removal pending"), then removes the file, then sets `deletedAt`. The cleanup job (`/api/cron/cleanup-uploads`, `CRON_SECRET`) removes the files of expired staged rows, failed rows and pending deletions. It claims each row with a conditional update, so it never races an attach. A file in Cloudinary therefore always has a row that will remove it.
- **Limits.**
  - 60 uploads an hour per actor, counted before parsing.
  - 100 unexpired staged files per actor.
  - 300 signed links an hour per viewer.
- **Verified live.** A smoke test against the configured Cloudinary account confirmed:
  - upload works for images and PDFs, and overwrite is refused;
  - the signed link returns the exact bytes as an attachment;
  - unsigned and expired links are refused (404/401);
  - deletion works, and the file is gone afterwards.

  All test files were deleted.
- **Deferred.** The upload UI with progress is Phase 9: a single multipart request per file, whose progress `XMLHttpRequest` reports. `POST /api/v1/registrations/{id}/documents` and API-key access are Phase 7. Admin uploads for staff-created applications arrived in Phase 10 (§6.5).

Future features (pricing, invoices, payments, PDF summaries, more services) attach to `RegistrationService` and `RegistrationApplication` without touching the engine. A new service is a definition, a schema, a persister and a seed row.

### 6.3 Email and notifications (Phase 8)

- **Two delivery paths.**
  - *Direct* (`deliverNow`): admin sign-in codes, email confirmation and password-reset links, password-changed and account-exists notices, and contact-form messages. These carry a secret or a visitor's message, so they are never stored. The person is waiting, so they are sent at once with two quick retries (0.4 s, 1.5 s) on temporary failures.
  - *Outbox*: application notifications, written to `EmailOutbox` in the same transaction as the status change. A rolled-back change emails no one; a committed one always emails.
- **Templates.** `src/modules/notifications/templates.ts` defines each template's payload as a strict Zod schema. The outbox stores only the template name and that payload: first name, reference, service name, audience and staff wording. The email is rendered at send time with the shared branded layout (HTML plus plain text, every value escaped).
  - Staff wording passes through `redactSensitive`, which removes any run of 10 or more digits (NIN, BVN, account and phone numbers). The full text stays behind sign-in. Internal notes are never emailed.
  - | Event | Applicant gets | Staff inbox gets |
    | --- | --- | --- |
    | Submitted (customer, partner or staff) | `application.submitted` with the reference | `staff.new_submission` |
    | Under review, completed, cancelled (unless the application was still a draft) | `application.status_changed` | |
    | Action required | `application.action_required` with the request | |
    | Approved / rejected | `application.approved` / `application.rejected` | |
    | Submitted by staff (first submission only) | `application.created_by_staff` ("We have started your … application"), alongside the receipt | |
  - Customers get a link to their account. People a partner applied for get their reference and our contact details, because they have no account. The staff inbox is `siteConfig.contact.email`.
- **Delivery.** `processOutbox` claims due rows one at a time with a conditional update (status and attempt count), so any number of workers can run at once.
  - **Retries:** a failed attempt is retried after 1, 5, 15, 60, 240 and 720 minutes. After 7 attempts the row is marked `DEAD`.
  - **Permanent failures:** an SMTP 5xx (except a failed login, which an operator can fix) or an envelope error marks the row `DEAD` at once. So does an unreadable payload, without stopping the batch.
  - **Stalled workers:** a claim older than 10 minutes is taken over. Delivery is therefore at least once.
  - **Triggers:** after each commit, `scheduleOutboxDelivery()` runs a small batch with `after()`, once the response has been sent. `/api/cron/process-outbox` (CRON_SECRET) drains the rest and purges old rows.
- **Logging without personal data.** Errors are reduced to the Nodemailer code and SMTP status (`EAUTH 535`), which is all that is logged or stored. Logs name the outbox id and template, never the address, subject or body.
- **Operations.**
  - `npm run mail:verify` checks the SMTP connection and login, with hints for common errors; add `-- --send you@example.com` to send a test email.
  - Staff with the new `notifications.manage` permission (super admin and admin roles) can list emails with masked recipients (`GET /admin/emails`), check SMTP (`GET /admin/emails/status`) and retry failed or abandoned emails (`POST /admin/emails/{id}/retry`, audited).
- **OTP controls (Phase 4, now with delivery handling).**
  - Codes expire after 10 minutes and allow 5 attempts.
  - Resends have a 60-second cooldown and a cap.
  - If a code cannot be delivered, the challenge is cancelled, the staff member is told to try again, and `admin.login.code_failed` is audited.
  - If a confirmation email fails, the new account is kept and the customer can ask for another.
- **In-app notifications (Phase 9).** For applicants with an account, `queueApplicationEmails` also writes a `Notification` row in the same transaction (submitted, resubmitted, each status change). The dashboard shows the latest eight with an unread count. Opening an application marks its notices read.

### 6.4 Customer portal, drafts and corrections (Phase 9)

- **Pages.**
  - `/account` is the dashboard: counts, applications that need corrections first, every application with its next step, and recent updates.
  - `/account/apply/[slug]` lists the documents and steps, records consent (`ConsentRecord`, current policy version) and creates the draft, or resumes the one already open for that service.
  - `/account/applications/[id]` shows the status, the open correction request, the timeline (customer-facing reasons only), documents with signed download links, masked details and a cancel dialog.
  - `/account/applications/[id]/edit` is the form, for `DRAFT` and `ACTION_REQUIRED` only.
- **Form** (`src/components/registration/`). One renderer for every service definition: steps, then a review page.
  - Answers save 1.5 s after the last change, one save at a time, with the draft version as an optimistic lock. A version conflict (another tab) asks the person to reload instead of overwriting.
  - "Save and continue" checks the step's required fields. Submission errors from the server (422) are mapped back to their fields, with a linked error summary that jumps to the right step. Valid input is kept.
  - Uploads post straight to `/registrations/{id}/documents` with progress, retry and remove. Required and optional documents are labelled.
  - Submission needs a confirmed email address (`403 EMAIL_NOT_VERIFIED`); the form says so and links to the resend.
- **Corrections.**
  - At submission an encrypted copy of the answers is kept in `submittedData` (its own encryption context). It is the starting point when staff ask for corrections.
  - Staff move an application to `ACTION_REQUIRED` with a reason and optional items (`FIELD` path or `DOCUMENT` type, each checked against the service definition). This creates a `CorrectionRequest`. The form flags those fields and documents and lists them in a panel with links to their steps.
  - The same `/submit` endpoint resubmits. In one transaction it validates everything again, rebuilds the persons, products, addresses, business and bank rows from the new answers, and reconciles documents:
    - a kept file is re-linked to its new person or product;
    - a new file of the same document type supersedes the old one (history kept);
    - a removed file with no replacement is deleted and its upload queued for storage cleanup.
    It then resolves the open request, moves the status to `RESUBMITTED` and audits the counts of added, replaced and removed documents.
  - `submittedData` and any draft are erased at final decisions (approved, rejected, completed, cancelled) and on deletion.

### 6.5 Staff portal, review and staff-created applications (Phase 10)

- **Pages** (`src/app/admin/(portal)/`). Every page checks its permission on the server and shows a "no access" panel otherwise; the sidebar hides links the person cannot use.
  - `/admin`: stat tiles, submissions per day (30 days) and applications per service (both with a table view), recent submissions and team activity. Each part needs its permission (`analytics.read`, `registrations.read`, `audit.read`).
  - `/admin/applications`: search (reference, applicant or guest name and email, business or trademark name), status, service, date range and sort, plus a CSV export (`registrations.export`).
  - `/admin/applications/[id]`: the review page. Documents with accept / reject / undo (`documents.review`), the answers with sensitive values masked, the status panel (only the transitions the workflow allows, with a correction picker for `ACTION_REQUIRED`), internal notes, and the history including internal notes.
  - `/admin/applications/new` and `/admin/applications/[id]/edit`: apply on someone's behalf, amend submitted answers, and enter corrections. While corrections are requested on an application staff filed, staff with `registrations.create_on_behalf` and `registrations.reveal_sensitive` (not only its creator) can enter what the applicant sent, files included, and submit it: it becomes `RESUBMITTED` as if the applicant had, and goes back through review. Opening the form is audited. Applications customers or partners filed stay theirs to correct.
  - `/admin/customers`, `/admin/staff`, `/admin/api-keys`, `/admin/audit`.
  - `/admin/set-password?token=` is public (the proxy lets it through without a session) and sends no Referer.
- **Applying on someone's behalf** (`registrations.create_on_behalf`).
  - Staff choose an existing customer (by exact account email) or a person without an account (name, email, optional phone), and confirm the applicant agreed. The consent record names the customer when there is one.
  - The draft belongs to the staff member who created it until it is submitted: customers do not see staff drafts, and other staff can read but not continue them.
  - The form, validation and upload checks are exactly the applicant's. On the first submission the applicant gets the receipt and `application.created_by_staff`.
- **Amending submitted answers** (`registrations.update`, while `SUBMITTED`, `UNDER_REVIEW` or `RESUBMITTED`).
  - The form opens with the submitted answers unmasked (opening it is audited as `registration.answers_opened`). Nothing is saved until "Save changes".
  - The whole submission is validated again, and the relational rows are rebuilt in one transaction. A file can be replaced with one staff upload through `POST /admin/registrations/{id}/documents`; the old document is kept, superseded by the new one, and the audit counts the replacements. A file taken out without a replacement is refused, so staff never delete an applicant's file.
  - Audited as `registration.amended` with the changed field paths only, never values.
- **Document review.** `PATCH /admin/documents/{id}` sets `ACCEPTED`, `REJECTED` or back to `PENDING` with an optional staff-only note. A superseded document cannot be reviewed.
- **Export.** `GET /admin/registrations/export` returns up to 5,000 rows as CSV (UTF-8 BOM, CRLF). It has no identity, bank or document data. Cells starting with `= + - @`, tab or CR are prefixed with `'` against formula injection. Each export is audited with its filters and row count.
- **Staff management** (`staff.manage`).
  - Inviting creates the account with an unusable random password and emails a one-time link (48 hours, hashed at rest in `admin_password_tokens`). Nobody chooses or sees another person's password. Setting it ends every session of that account.
  - A manager can change roles, overrides and active state, revoke sessions and send a new link. Nobody can change their own account here.
  - **No escalation:** nobody can grant a role or permission they do not hold themselves.
  - **Last manager:** a change that would leave no active staff member with `staff.manage` is refused (409).
  - Deactivating revokes every session at once.
- **API keys** (`api_keys.manage`). Issue a key for a new or existing partner (scopes, expiry, IP allowlist, rate limit). The full key is shown once in the dialog. Revocation is immediate.
- **Permission matrix.** `tests/integration/api/permission-matrix.test.ts` calls every staff operation as every system role and checks the result against the role's permissions. It also checks that a deny override wins, that customers get 401 and that API keys never reach `/admin`.

### 6.6 Hardening and data rights (Phase 11)

The full requirement-by-requirement checklist, with the test behind each item, is `docs/security.md`.

- **Headers and CSP.** `src/config/security-headers.ts` (loaded by `next.config.ts`) sends HSTS, nosniff, `X-Frame-Options: DENY`, a strict referrer policy, a Permissions-Policy, COOP/CORP and a CSP on every path. API responses get `default-src 'none'`; Swagger UI its own script-only-from-self policy. Pages allow inline scripts because partial prerendering rules out nonces (decision 42).
- **Zod in the browser** runs `jitless`, configured in `src/lib/zod.ts`; ESLint forbids importing `zod` anywhere else, so no schema is defined before the setting applies.
- **Write limit.** Every API write by a signed-in customer or staff member counts against 120 per minute per person, in `defineRoute` (`429` with `Retry-After`). The OpenAPI document adds `429` to those operations automatically.
- **Database timeouts.** Connect 10 s (driver). Query duration: Prisma's transaction timeout plus `ALTER ROLE … SET statement_timeout = '30s'` in production (documented in the README).
- **Structured logging.** `src/lib/log.ts` writes JSON lines with an `event` name; fields named like personal or secret data are redacted.
- **Indexes** for the default staff list order, the dashboard's submissions per day, staff drafts and the unfiltered audit log (`20261213000000_query_indexes`).
- **Retention.** `/api/cron/purge-expired` (daily, `CRON_SECRET`) deletes sessions expired or revoked more than 30 days ago, used or expired tokens, expired idempotency records, idle rate-limit counters and API request log rows older than 30 days.
- **Partner activity (2026-12-14).** `defineRoute` records every request made with a recognised API key (including ones refused for scope, expiry, revocation, IP or rate limit) in `api_request_logs`: method, path, status, error code, the paths of invalid fields and the request id. Writing the row never fails the request. `/admin/api-keys/{id}` (`api_keys.manage`) shows the last 30 days with plain-language explanations of each error code, the partner's files not yet part of an application (file names only with `documents.read`), and its applications by status. Applications can be filtered by channel and by partner (`channel`, `partner` on `/admin/applications` and `GET /admin/registrations`).
- **Completion outputs (2026-12-15).** Staff with `registrations.issue_documents` (Super admin, Admin, Registration officer) attach the documents we deliver to an approved or completed application: `POST /admin/registrations/{id}/issued-documents`. They are `RegistrationDocument` rows with `source = ISSUED`, typed from `src/registration-engine/issued.ts` (for example `cac_certificate`, `status_report`); a new file of the same type supersedes the current one, and a mistaken one can be withdrawn (its upload is deleted, so it leaves every list). Moving to `COMPLETED` requires `registrationNumber`, which is stored on the application, emailed to the applicant and returned to owners and partners; it can be corrected later (`PUT …/registration-number`). Owners and partners list them with `GET /registrations/{id}/documents?source=issued` and download them through the usual document endpoint. Issued documents are never reviewed and never touched by form resubmission.
- **Staging (2026-12-15).** `APP_ENVIRONMENT=staging` shows a banner on every page, prefixes every email subject with `[Staging]` and sends `X-Robots-Tag: noindex`. Setup: `docs/deployment.md` §14.
- **Data rights (NDPA).**
  - `/account/privacy`: download a JSON copy of everything held about the customer (`GET /me/data-export`, 5 per hour, audited), see recorded consents, and ask for account deletion (`POST /me/deletion-request`, one open request at a time, confirmation email with a `DSR-` reference).
  - `/admin/privacy` (`privacy.manage`, super admin and admin): complete or decline within 30 days. Completing anonymises the account, erases drafts and queues their files for removal, deletes sessions, tokens and notices, keeps closed applications for the legal retention period and emails the customer. It is refused while any application is in progress. Declining emails the reason.

### 6.7 Assignment, domain events and the conversation layer (communications Phase 1, 2026-12-19)

See `docs/communications-plan.md` for the whole programme.

- **Assignment** (`src/modules/assignments`). Admins with `registrations.assign` give an application to an active staff member who can open applications, or move it to the unassigned queue (`PUT /api/v1/admin/registrations/{id}/assignee`, the Responsibility card on the application page). Conditional on the current assignee, so two admins cannot both reassign it. Closed applications keep their last assignee as a record. Deactivating a staff member, or removing their `registrations.read`, returns their open applications to the queue in the same transaction. The list filters by `assignee` (`me`, `unassigned`, a staff id) and `waitingOn`.
- **Domain events** (`src/modules/events`). `recordApplicationEvent` replaced the direct email call at submission, resubmission, cancellation and every staff transition: in the same transaction it queues the applicant's emails (unchanged), updates `waitingOn`, and publishes a `DomainEvent`. Handlers run right after the request (`after()`) and from `/api/cron/process-outbox`, before email delivery; there is no new scheduled job. Phase 1 handlers write staff notices: the new and previous assignee, and the assignee when the applicant resubmits or someone else changes the status. A notice is never sent to the person who acted, to deactivated staff, or for an assignment already undone. Failures retry with backoff (1, 5, 15, 60, 240 minutes) and are abandoned after six attempts.
- **Staff notices**: the bell in the staff header (unread count) and `/admin/notifications`; `POST /api/v1/admin/notifications/read` marks only the caller's own.
- **Conversations** (`src/modules/conversations`): the data layer the Phase 2 inbox and portal chat build on. One thread per application; bodies cleaned to plain text, at most 4,000 characters, encrypted; client keys make sends idempotent; customer reads never include internal notes and show staff by first name only; cursor pages, newest first; unread counts per participant.

### 6.8 Staff inbox and customer messages (communications Phase 2, 2026-12-20)

- **Who can talk.** Customers with an SME GEAR account, about their own submitted applications, signed in (never with an API key). Partner applications are excluded by design: partners talk to their own customers. Guests (no account) are reached by email or phone; their conversations hold internal notes only (409 `NO_CUSTOMER_CHANNEL` on a reply).
- **Who sees what** (`src/modules/conversations/messaging.service.ts`). Staff need `registrations.read`; they see conversations on applications assigned to them, or all of them with `conversations.read_all` (support, admin, super admin). Replying and resolving need `conversations.reply` (every role); internal notes also need `notes.write`. Anything else is a 404, so ids cannot be probed. Customers never receive internal notes, nor files attached to them.
- **Sending.** JSON, or multipart with one file (PDF, JPEG, PNG or WebP, checked by signature). A client key makes a retry return the stored message; a key reused by someone else is a 409. Staff sends are audited without the text. Each message publishes `conversation.message_created`.
- **Notifications** (event handler). A customer message tells the assignee in the staff portal, once until they read it. A staff reply gives the customer a dashboard notice and, for the first reply they have not read, a `conversation.staff_replied` email that never contains the text ("sign in to read it"). Opening the conversation marks those notices read.
- **Screens.** `/admin/communications` (inbox with tab counts) and `/admin/communications/{id}` (thread, applicant contact details without identity numbers, assignment, resolve/reopen, priority); "Messages" on the staff application page; `/account/messages` and `/account/applications/{id}/messages`. Threads poll every 10 seconds only while the page is visible, with an `after` cursor; sends are optimistic with retry.
- **Data rights.** The customer's data export includes their conversations (without internal notes).

### 6.9 Notification settings and deliveries (communications Phase 3, 2026-12-21)

- **Rules** (`src/modules/notifications/rules.ts`, `settings.service.ts`). A catalogue in code lists every automatic email with its default; admins with `notifications.settings` switch rules on `/admin/settings/notifications`, and only their changes are stored (`NotificationRule`), so new rules need no seeding. Essential emails (receipt, applied on your behalf, action needed, not approved, completed) are locked on. `queueApplicationEmails` and the message handler consult the rules when queueing; applicants' dashboard notices and staff portal notices are always written. Changes are audited.
- **Preferences** (`NotificationPreference`, one owner, CHECK). Customers can turn off optional emails (reply notifications) on `/account/notifications`; status emails are service emails. Staff choose email copies of their portal notices on `/admin/notifications/preferences`: assignments, applicant messages, corrections and status changes, and every new application. That opt-in replaces a fixed management recipient list; it reaches only active staff who can open applications. Copies use the `staff.notice` template (title, service and reference, a link inside `/admin`) and share the notice's dedupe key.
- **Deliveries** (`/admin/deliveries`, `notifications.manage`). Email queue counts and list with retry, an on-demand mail-server check, and domain events that failed or were abandoned, with retry (`POST /api/v1/admin/events/{id}/retry`, audited; handlers are idempotent so nobody is notified twice). "Sent" means accepted by the mail server, not read.
- **Customer notices API**: `GET /api/v1/me/notifications`, `POST /api/v1/me/notifications/read`, `GET`/`PUT /api/v1/me/notification-preferences`.

### 6.10 WhatsApp (communications Phase 4, 2026-12-22)

- **Provider** (`src/lib/whatsapp/`). Meta's WhatsApp Cloud API only, through `fetch` (no unofficial libraries). `config.ts` decides whether WhatsApp is ready and names missing variables (never values). `provider.ts` holds the Meta adapter (10-second timeout; errors classified in `errors.ts` as retryable or final) and a mock (`WHATSAPP_MODE=mock`, refused in production) used by tests, development and the admin "simulate" form. Ordinary tests never call Meta.
- **Who.** Only applicants with a smegear.com account. Partner (API key) and guest applications never get WhatsApp: partners message their own customers. A number is connected only when the customer sends a one-time code (8 characters, hashed, 30 minutes, rate limited) from it; knowing a number gives nothing. Consent is recorded (`whatsapp_updates`); STOP/START and "Disconnect" are honoured at once and cancel queued messages.
- **Webhook** (`/api/webhooks/whatsapp`). GET answers Meta's verification with `WHATSAPP_VERIFY_TOKEN`. POST reads at most 1 MB, checks `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET` before parsing, stores the body encrypted (deduplicated by its hash) and answers 200; processing runs after the response and from the cron, so Meta never waits and a crash loses nothing. Ids inside the payload are never trusted to pick an account: a message is matched through the connected contact, then the quoted message, the last WhatsApp thread or the customer's latest own application. Unmatched messages wait for staff, encrypted.
- **Outbox** (`WhatsAppMessage`). Every outgoing message is a row queued in the business transaction (dedupe key unique, so nothing is queued twice) and sent afterwards by `processWhatsAppOutbox` (after the request and every 5 minutes): backoff 1, 5, 15, 60, 240 minutes, at most 6 attempts, expired after 48 hours. A row interrupted mid-send is marked failed rather than resent blindly. Statuses from Meta only move forward (sent, delivered, read; failed only before delivered) and are mirrored to the conversation message; nothing is "delivered" without Meta saying so. WhatsApp failures never affect submissions or emails.
- **The 24-hour window.** Free-form replies only within 24 hours of the customer's last WhatsApp message; staff see when it closes and the option is disabled outside it. Otherwise the reply stays in the portal and the "new message" template tells the customer. Updates outside the window always use templates.
- **Templates** (`WhatsAppTemplate`). One active template per purpose (partial unique index). Staff write bodies with named variables (`{{customerName}}`, `{{serviceName}}`, `{{applicationReference}}`), which become Meta's numbered ones; drafts are submitted to Meta, synced, and an approved one becomes active if none is. Bodies carry no identity numbers. `npm run db:seed` adds drafts for the default purposes.
- **Rules.** The notification settings gain WhatsApp rules per event (none locked; resubmitted and cancelled off by default). The staff-reply alert also follows the customer's choice by connecting.
- **Admin.** `/admin/settings/whatsapp` (`notifications.settings`): readiness, templates, test send (a customer template in use with example values; Meta's `hello_world` only before any is in use, since Meta sends it only from its test numbers), and "Switch on incoming messages" (subscribes the app to the WhatsApp Business Account's webhooks with `subscribed_apps`; without it Meta verifies the webhook address but sends nothing). `/admin/communications/whatsapp` (`conversations.read_all`): file or dismiss unmatched messages. `/admin/deliveries`: WhatsApp messages with retry (`notifications.manage`). Numbers are masked everywhere outside the customer's own data export.

### 6.11 Follow-ups, SLAs and escalation (communications Phase 5, 2026-12-23)

- **Engine** (`src/modules/follow-ups/engine.ts`). No timers. `reassessApplication` compares an application's state (`conditions.ts`, pure) with its open follow-ups after every relevant domain event and before every step: it closes those whose situation ended (completed) or whose application closed or kind was switched off (cancelled), opens missing ones and keeps owners and agency dates in step. `runFollowUps` runs from `/api/cron/process-outbox` every 5 minutes: a bounded sweep opens what is missing, then each due follow-up is claimed with a conditional update and taken one step. Errors put one follow-up back 15 minutes and never stop the run.
- **One per situation.** A partial unique index allows one open automatic follow-up per application and kind, and `(applicationId, kind, startedAt)` is unique, so an episode closed by hand (or while its kind was off) is not reopened. Reminders, notices and attempts carry unique dedupe keys, so a re-run never sends twice.
- **Kinds** (`kinds.ts`): unassigned, review pending, unanswered message, application idle, action needed, waiting for the applicant's reply, unfinished draft, agency check, and manual. Defaults live in code; admins change timings, reminder count and escalation for all services or one (`SlaPolicy`). Switching a kind off closes its open follow-ups at once.
- **Steps.** Applicant kinds first remind the applicant (dashboard notice; email when the rule and their "reminders" choice allow; WhatsApp when connected), never during quiet hours, at most the configured number of times, and only for smegear.com account holders (never partner or staff-created applications). The owner hears at the first reminder. Then: owner (level 1), admins with `followups.manage` (level 2), super admins (level 3); an empty level is skipped; nothing after level 3 or when escalation is off. Each escalation records its reason and trigger. "On it" acknowledges and holds off the next level.
- **Calendar** (`calendar.ts`, pure). Lagos time (UTC+1, no daylight saving). Staff kinds count working minutes (default Monday to Friday, 08:00 to 17:00) skipping fixed Nigerian holidays (seeded), Good Friday and Easter Monday (computed) and holidays admins add (Eid, Maulud, moved days). Applicant kinds count calendar time. Quiet hours (default 20:00 to 08:00) hold applicant reminders.
- **Clocks** (`waiting.ts`). Every change of `waitingOn` closes a `WaitingPeriod` and opens the next, so time with our team, the applicant and an agency are measured apart. Staff mark an application "with an agency" (name, expected date); the agency check fires on that date and the applicant sees a notice. When the agency answers, the idle check starts again.

### 6.12 Operations report and management alerts (communications Phase 6, 2026-12-24)

- **Report** (`src/modules/operations/metrics.service.ts`, `GET /api/v1/admin/operations`, page `/admin/operations`, permission `analytics.read`). Counts over a Lagos date range (default 30 days, at most 366) with filters for service, staff member, status, channel and priority. Response and staff times are working minutes on the business calendar (§6.11); time with our team comes from STAFF waiting periods, so applicant and agency waits never count against staff. Staff are not ranked by messages sent. Charts reuse `components/admin/charts.tsx`; no charting dependency.
- **Health** (`GET /api/v1/admin/operations/health`). Email and WhatsApp queues, failures in the last 24 hours, failed events, waiting webhooks and approvals, and each cron job's last run: `recordJobRun` (`operations/jobs.ts`) wraps the three cron routes and stores start, finish, success and the error class only. A job is late after 30 minutes (outbox) or 26 hours (daily jobs).
- **Recipients** (`management/recipients.service.ts`, permission `management.alerts`). Name, email and/or WhatsApp number (encrypted, indexed by keyed hash, unique). A number receives nothing until its holder sends the one-time code from that number to the business number (7 days, single use); a code from any other number is refused. STOP and START work as for applicants. No customer account is linked.
- **Alerts** (`management/alerts.service.ts`). `raiseAlert` records an alert once per dedupe key and sends it to active recipients who want its type now: email (`management.alert`) and, for confirmed numbers when WhatsApp is ready, the `management.alert` template. Raised by the follow-up engine at level 3 (or level 2 for the unassigned queue), by domain events for new and completed applications (only when someone wants them), and by the delivery check (3 or more failed applicant deliveries in 24 hours, once a Lagos day). Long digit runs are removed from reasons when stored. With no recipient the alert is kept as `NO_RECIPIENTS`.
- **Escalations by staff.** Anyone with `registrations.read` can ask from the application page; the request is `PENDING_APPROVAL` and approvers (`management.approve`, not the author) are told. Rejected ones are never sent; approved ones go out once; the author is told either way. A CHECK requires a decision before a staff escalation leaves that state. Text that looks like an identity, account or phone number is refused.
- **Summaries** (`management/summary.service.ts`). Daily or weekly (Mondays) at the recipient's Lagos hour, from `/api/cron/process-outbox`. The period's key is claimed on the recipient before anything is queued, so each goes once.


```
DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → COMPLETED
                         │  ▲          
                         ▼  │          
                  ACTION_REQUIRED → RESUBMITTED → UNDER_REVIEW
UNDER_REVIEW | RESUBMITTED → REJECTED
DRAFT | SUBMITTED | ACTION_REQUIRED → CANCELLED
```

Transitions are a typed table; anything else returns 409 `INVALID_STATUS_TRANSITION`. Each
transition records the previous and new status, the actor, the time, a customer-facing reason and an
internal note. The internal note is never included in customer DTOs. Status changes and their history
row are written in the same transaction with an optimistic version check, so concurrent reviewers
cannot both transition from the same state.

## 8. Sensitive data

- AES-256-GCM field encryption with a key id prefix (`v1.<keyId>.<iv>.<tag>.<ct>`), so keys can be rotated: decryption checks the current key and then `ENCRYPTION_KEYS_PREVIOUS`. Applies to NIN, BVN, TIN, account numbers, dates of birth and draft payloads.
- Blind indexes (`HMAC(BLIND_INDEX_KEY, normalized value)`) allow duplicate detection without decryption. A `last4` column supports masked display (`*******1234`).
- Documents use Cloudinary `authenticated` delivery only. Downloads go through an authorized route that issues a 5-minute signed URL with `Cache-Control: no-store`.
- Logs go through a structured logger with a redaction list. Emails contain references and status only, never identity data.
- NDPA: consent is captured per application (`ConsentRecord`, policy version). Data-subject access and deletion requests are tracked as `DataSubjectRequest`. Retention jobs anonymize records after the configured period.

## 9. Testing strategy

- Unit (Vitest, node): validation schemas for all eight services, crypto, transitions, policies, DTO redaction, body parser edge cases.
- Integration (Vitest + PGlite, an in-process PostgreSQL; no Docker, no database server): every migration is applied to a fresh database per file, then services and route handlers run against it. SMTP is replaced by an in-memory transport; Cloudinary by a test double. Tests use a pool of one connection because PGlite serves one query at a time.
- E2E (Playwright against `next build && next start`): `tests/e2e/support/server.ts` starts PGlite (migrated and seeded, with throwaway staff accounts that exist only in that memory database), a local SMTP catcher whose messages the tests read, and the production server on port 3100 (set `E2E_APP_PORT` and `E2E_SMTP_PORT` when another project already uses 3100 or 2526). A stand-in for Cloudinary's upload API keeps files in memory: the SDK reads `CLOUDINARY_URL` with an `upload_prefix` pointing at it, so the application code is unchanged. Covers the marketing site, registration with email confirmation, sign-in and sign-out, staff sign-in with the emailed code, and a full application: apply with an upload, staff request corrections, correct and resubmit, signed download.
- CI (GitHub Actions with a Postgres service): lint, typecheck, `prisma validate`, migration drift check, unit, integration, build.

## 10. Roadmap

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| 1 | Inspection, architecture, dependencies, database design | Docs; toolchain green; env validation tested ✅ |
| 2 | Design system, landing page, navigation, catalogue | Responsive pages, a11y checks, Playwright smoke tests ✅ |
| 3 | Prisma schema, migrations, seed, crypto | Migration applies to an empty DB; repository tests ✅ |
| 4 | Customer auth, admin auth + OTP, RBAC, API keys | Security test suite (replay, brute force, lockout, revocation) ✅ |
| 5 | Registration engine + seven services | Schema tests per service; drift tests ✅ |
| 6 | Cloudinary uploads, signed access, cleanup | Upload validation and failure tests ✅ |
| 7 | REST API, contracts, OpenAPI, Swagger | Integration tests per endpoint; spec generated from code ✅ |
| 8 | Mailer, templates, outbox | Retry/failure tests; no sensitive data in templates ✅ |
| 9 | Customer dashboard, drafts, corrections | E2E apply → correct → resubmit ✅ |
| 10 | Admin dashboard, review, admin-created registrations | Permission matrix tests; E2E review ✅ |
| 11 | Hardening: CSP, headers, rate limits, a11y, performance | Security checklist complete ✅ (`docs/security.md`) |
| 12 | CI, deployment docs, final verification | Full pipeline green ✅ (`docs/deployment.md`, `docs/api.md`) |

## 11. Design system and marketing site (Phase 2)

- Tokens live in `src/app/globals.css` (`@theme`): `brand-*` (700 = #1e2c87) and `accent-*` (500 = #eb9a0a).
  Contrast is verified: accent is never used as text on white (2.3:1); accent buttons carry navy text (5.2:1).
- Primitives in `src/components/ui`: button, input/textarea/select/checkbox/radio, field and fieldset (label,
  help, example, error and ARIA wiring), card, badge/status badge, alert, dialog, table, stepper, toast,
  skeleton/empty state. Upload field in `src/components/uploads`. Native `<select>` and `<details>` are used
  where they are the most accessible option.
- Marketing routes are in `src/app/(site)` and are fully prerendered. Under Cache Components, the active-link
  nav reads `usePathname` inside `<Suspense>` with a static fallback, and the copyright year uses `use cache`
  with `cacheLife('max')`, as the framework requires.
- Copy is in `src/config/content.ts`; contact channels and launch flags are in `src/config/site.ts`. Calls to
  action check `features.*` so the site never links to a route that does not exist yet. Empty contact
  fields are not rendered.
- Photography: slots in `src/config/imagery.ts`. Each slot takes a licensed photo with its credit and licence.
  Web copies (max 2000px, mozjpeg q78) live in `public/images/photos/`; originals stay outside `public/`
  in `assets/photo-originals/` (git-ignored). The logo comes from the company artwork (`assets/brand/`),
  cleaned, trimmed and made transparent into `public/images/brand/` (normal, inverse for dark backgrounds,
  and the gear mark used for the favicon).
- Motion (GSAP 3.15, `src/components/motion/`). Every effect runs only under
  `(prefers-reduced-motion: no-preference)`, never hides content without a CSS failsafe, and keeps real text
  available to screen readers:
  - `site-loader.tsx`: welcome screen on a full page load; lifts with a curved edge and fires
    `LOADER_DONE`, which page entrances (`intro.tsx`) wait for. Cleared by CSS after 4s if the script fails.
  - `route-transition.tsx`: curve-swipe overlay for internal links; navigation is left to `<Link>`.
  - `bento-gallery.tsx`: Flip-based scroll-scrubbed bento grid; the centre photo grows to fill the screen.
  - `image-sequence.tsx`: pinned canvas scrubbing 64 frames from `scripts/build-image-sequence.mjs`.
  - `horizontal-text.tsx`, `line-reveal.tsx` (responsive SplitText line masks), `hover-card.tsx`
    (orchestrated hover timeline whose reverse uses `easeReverse`), `text-swap.tsx` (animated label
    replacement, used by the contact form's send button).
- Contact form (`src/app/(site)/contact`, `src/modules/contact`): validated server action that emails the
  business inbox with the visitor as reply-to. Honeypot, 5 messages per IP per hour, nothing stored or logged.

## 12. Decision log

| # | Date | Decision |
| --- | --- | --- |
| 1 | 2026-12-09 | Source moved to `src/`; alias `@/*` → `src/*`. |
| 2 | 2026-12-09 | Auth.js v5 beta pinned exactly; two instances (customer and admin) with separate secrets and cookies. |
| 3 | 2026-12-09 | Prisma 7.10.1 stable rather than 8.0 RC. |
| 4 | 2026-12-09 | nodemailer forced to 10.6.5 through `overrides` (security advisories). |
| 5 | 2026-12-09 | Files are uploaded through a route handler (not direct-to-Cloudinary) so magic bytes are verified before storage; 8 MB default cap, below the proxy buffer. |
| 6 | 2026-12-09 | Rate limiting and idempotency are stored in PostgreSQL behind interfaces; no Redis dependency at launch. |
| 7 | 2026-12-09 | Drafts are stored as encrypted JSON and normalized into relational rows at submission. |
| 8 | 2026-12-09 | Feature modules contain repository, service and policy; no parallel `src/server` tree. |
| 9 | 2026-12-09 | No Docker and no live database in tests (owner's instruction). Persistence tests use fakes at the repository/Prisma boundary; Prisma is validated without a connection. |
| 10 | 2026-12-09 | Development startup warns (by variable name) on invalid env instead of exiting; production still fails fast. |
| 11 | 2026-12-09 | Local e2e runs against `next dev` with route warm-up; CI will run against a production server with a complete test environment. |
| 12 | 2026-12-09 | Database tests use PGlite (in-process PostgreSQL) through `@electric-sql/pglite-socket`, replacing the fakes of decision 9: real SQL, constraints and triggers, still without Docker or a server. |
| 13 | 2026-12-09 | E2E runs against a production build with PGlite and a local SMTP catcher (supersedes the dev-server part of decision 11). |
| 14 | 2026-12-09 | Admin step 1 is a Server Action, not a custom route; the challenge id is kept in a strict, `/admin`-scoped cookie. |
| 15 | 2026-12-09 | Staff accounts are created only with `npm run admin:create` (interactive, hidden password prompt); there are no seeded or default credentials. |
| 16 | 2026-12-09 | `MAIL_FROM` accepts a bare address or `"Name" <address>`; only the address is kept and the display name comes from `MAIL_FROM_NAME`. |
| 17 | 2026-12-09 | The e2e server runs Node with `--no-wasm-tier-up`, so PGlite's WebAssembly compiles with V8's low-memory baseline tier (it ran out of memory on an 8 GB machine). |
| 18 | 2026-12-09 | Definitions are published by the seed as immutable versions; the seed fails on a changed definition with an unchanged version, and new drafts require the published version to match the code. |
| 19 | 2026-12-09 | Conditional requiredness is enforced twice: by the shared `missingRequired` on pruned values, and by each schema's own refinements, so the schema stays the authority on its own. |
| 20 | 2026-12-09 | Answers with no relational column (organisation type, yes/no choices) are kept as `RegistrationResponse` rows rather than widening tables. |
| 21 | 2026-12-10 | Uploads record their application and document type, and are attached only there; Cloudinary folders follow `<folder>/applications/<reference>/<document type>/`. |
| 22 | 2026-12-10 | Storage is behind a `DocumentStorage` interface (Cloudinary in production, an in-memory double in tests); without credentials, development runs and uploads return 503. |
| 23 | 2026-12-10 | The migration drift test compares the structure of a database built from `schema.prisma` with the migrated one, so it works for any number of migrations. |
| 24 | 2026-12-10 | Every route goes through `defineRoute`, which owns authentication, origin checks, permissions, param validation and error mapping; handlers cannot forget them. |
| 25 | 2026-12-10 | API keys are refused outright on routes that do not list API clients (403), rather than falling back to cookies, so a key can never act as staff. |
| 26 | 2026-12-10 | One-step partner submissions validate fully before creating a draft, so a rejected request leaves nothing behind; idempotent replays include stored 4xx answers. |
| 27 | 2026-12-10 | The OpenAPI document is generated from the handlers' own Zod contracts and an explicit operation list that a test keeps in step with the route files. |
| 28 | 2026-12-10 | Emails with codes, one-time links or visitors' messages are sent directly (with quick retries) and never stored; only notification emails use the outbox. |
| 29 | 2026-12-10 | Outbox payloads are strict per-template schemas and emails are rendered at send time, so stored data is minimal and template fixes apply to queued mail. |
| 30 | 2026-12-10 | Staff wording is emailed only after digit runs of 10+ are removed; internal notes are never emailed. |
| 31 | 2026-12-10 | Mail errors are reduced to code and SMTP status everywhere they are logged or stored, because SMTP replies quote addresses. |
| 32 | 2026-12-10 | Corrections start from an encrypted snapshot of the submitted answers (`submittedData`), erased at the final decision, rather than rebuilding answers from the relational rows. |
| 33 | 2026-12-10 | Resubmission rebuilds the submitted rows and reconciles documents in one transaction; one `/submit` endpoint serves both submit and resubmit. |
| 34 | 2026-12-10 | Submitting needs a confirmed email address, so status emails reach the applicant. Drafts do not. |
| 35 | 2026-12-10 | E2E uploads use a local Cloudinary stand-in via `CLOUDINARY_URL`'s `upload_prefix`, with no test switch in application code. |
| 36 | 2026-12-10 | A staff-created draft is owned by its creator until submission; customers see it only once it is submitted. |
| 37 | 2026-12-10 | New staff set their own password through an emailed one-time link. Managers never choose passwords, and there are no default credentials. |
| 38 | 2026-12-10 | Nobody can grant permissions they do not hold, change their own access, or remove the last active staff manager. |
| 39 | 2026-12-10 | Staff amendments re-run full validation and cannot change files; file problems go back to the applicant as a correction request. (Superseded by 58.) |
| 40 | 2026-12-10 | The CSV export carries no identity, bank or document data and neutralises spreadsheet formulas. |
| 41 | 2026-12-10 | Pages that reuse the registration form key it by status (or version), because Next keeps visited pages mounted and a form left mid-submit would otherwise come back disabled. |
| 42 | 2026-12-10 | Page CSP allows inline scripts: Cache Components' static shell carries React's inline streaming scripts and cannot hold a per-request nonce. Every other directive is locked to our origin, and no component renders untrusted HTML. |
| 43 | 2026-12-10 | Deletion requests are completed by staff, not instantly: active applications must finish first, and filed applications are kept for the legal retention period while the account itself is anonymised. |
| 44 | 2026-12-10 | Customers export their own data self-service (including their unmasked answers, since they are the data subject); the export is rate-limited and audited. |
| 45 | 2026-12-10 | Key rotation re-encrypts in place with conditional writes (a value changed meanwhile is left alone) and reports failures by row id only; old keys are retired only after a run finds nothing under them. |
| 46 | 2026-12-10 | CI needs no secrets: integration tests use in-process PostgreSQL and e2e runs a production build with random throwaway keys, an in-memory database and a mail catcher. |
| 47 | 2026-12-11 | Full identity and bank numbers are shown to staff only on request, behind their own permission (`registrations.reveal_sensitive`), because filing with CAC needs them but most staff roles do not. Each reveal is audited without values; amending answers needs the same permission because the form carries the full values. |
| 48 | 2026-12-14 | Partner requests are logged per request without bodies, so staff can follow up on failed integrations without storing personal data; invalid fields are logged by path only, and the log is kept for 30 days. |
| 49 | 2026-12-15 | Delivered certificates are documents with `source = ISSUED` on the same table as the applicant's, so owners and partners use one list and one download endpoint; completion requires the agency's registration number so every completed registration says what was registered. Staging is a separate deployment with its own empty database and keys, never a copy of production data. |
| 50 | 2026-12-19 | Communications are driven by a domain event outbox written in the business transaction, so no channel outage can lose a notification or roll back a status change. The existing email outbox stays as the email channel. Scheduling stays on the existing cron endpoint plus database queues rather than a workflow vendor. The status enum is unchanged (partners parse it); whose move it is lives in a separate `waitingOn` column. |
| 51 | 2026-12-20 | Portal messages poll (every 10 s, visible pages only) instead of WebSockets or server-sent events: Vercel functions are short-lived, the volume is small, and polling needs no new service. Message emails never carry the text, so a forwarded or compromised mailbox does not leak the conversation. Only customers with an account can be messaged; partners keep their own channel to their customers. |
| 52 | 2026-12-21 | Notification rules are a catalogue in code with stored overrides, not a table of seeded rows or a workflow builder: defaults ship with the code, admins change only what they need, and essential service emails cannot be switched off. Management alerts are a personal opt-in rather than a hardcoded address. |
| 53 | 2026-12-21 | Staff enter corrections on applications staff filed (an applicant without an account cannot), through the applicant's own draft and resubmission path rather than a new staff-only transition, so validation, file handling, history and notifications stay the same. Customer and partner applications remain theirs to correct. |
| 54 | 2026-12-25 | Breached passwords are checked with Have I Been Pwned's free k-anonymity range API (only a 5-character SHA-1 prefix leaves the server) instead of shipping a local list (tens of GB) or a paid service. New breached passwords are refused; at sign-in customers are flagged and asked to change, while staff (who can see identity data) must set a new one through the existing emailed link before they get a code. The check fails open, so a third-party outage never blocks sign-up or sign-in. |
| 55 | 2026-12-29 | Applications staff file for someone without an account move into that person's account once they confirm the same email (on confirming, on a password reset and at each later sign-in), never on sign-up alone: anyone can register any address, only its owner can confirm it. Partner applications are never moved. |
| 56 | 2026-12-29 | Public tracking needs the reference and the applicant's email, and returns only the service, status and status dates: references appear on emails and documents, so alone they are not enough, and names, business details and staff notes stay behind sign-in. Lookups are rate limited per visitor and per reference, and a wrong reference or email give the same answer. Partner applications and drafts are not tracked publicly. |
| 57 | 2026-12-30 | Form files are previewed through `GET /registrations/{id}/files/{uploadId}`, which checks access and streams the file from this origin, instead of linking to storage: the page's image policy allows only this origin, and views of attached files are audited like download links. |
| 58 | 2026-12-30 | Staff amending submitted answers may replace a file (registrations.update), never remove one: the old document stays as superseded history. Asked for by the owner, as going back to the applicant for a better scan was slow. |
