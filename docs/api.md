# API guide

How to call the SME GEAR REST API. The complete, always-current reference for every endpoint, field and
response is generated from the code:

- **Swagger UI:** `/api/docs`
- **OpenAPI 3.1 document:** `/api/v1/openapi.json` (import it into Postman, Insomnia or a client generator)

This guide covers what the reference cannot show on its own: how to authenticate, the conventions shared
by every endpoint, and how partners should integrate.

## 1. Basics

- **Base path:** `https://<your-domain>/api/v1`. The version is in the path; breaking changes would ship
  as `/api/v2` alongside it.
- **Format:** JSON in and out (`Content-Type: application/json`). Uploads use `multipart/form-data`.
- **Caching:** every response is `Cache-Control: private, no-store`.
- **Request ids:** every response carries `X-Request-Id`. Send your own (8 to 64 letters, digits or dashes)
  to correlate logs; otherwise one is generated. Quote it when reporting a problem.

## 2. Who can call what

| Caller | How they authenticate | Typical use |
| --- | --- | --- |
| Customers | Session cookie from signing in on the website | The website itself |
| Staff | Session cookie from staff sign-in (password plus emailed code) | The staff portal |
| Partners | `Authorization: Bearer smg_live_<prefix>_<secret>` | Server-to-server integrations |

Cookie-based requests that change data must come from the site's own origin (CSRF protection).

### API keys

- Staff with the `api_keys.manage` permission issue keys in the staff portal (or
  `POST /api/v1/admin/api-keys`). **The full key is shown once**; only a hash is stored, so a lost key
  cannot be recovered. Revoke it and issue a new one.
- Send the key only in the `Authorization` header. A key in the URL (`?api_key=`, `?token=`…) is rejected
  with `400 API_KEY_IN_QUERY`, because URLs end up in logs.
- Each key has **scopes**, an optional **expiry**, an optional **IP allowlist** (addresses or CIDR ranges)
  and its own **rate limit** (default 60 requests per minute). Its last use and use count are recorded.
- An API key never grants staff permissions. Staff-only endpoints answer `403 API_KEY_NOT_ALLOWED`.
- For support, we keep a 30-day record of each call made with your key: method, path, status, error `code`,
  the names of any fields that failed validation, and the `X-Request-Id`. Request and response bodies, query
  strings and field values are never recorded. Quote the request id when you contact us.

| Scope | Allows |
| --- | --- |
| `SERVICES_READ` | `GET /services`, `GET /services/{slug}`: the services and their current forms |
| `REGISTRATIONS_READ` | List and read your own registrations, their draft, history and documents, and download documents |
| `REGISTRATIONS_WRITE` | Create registrations, save drafts, submit and cancel |
| `UPLOADS_WRITE` | Upload files, attach them to a registration, and download or delete your own unattached uploads |

A partner only ever sees the registrations it created.

## 3. Responses

Success:

```json
{ "success": true, "message": "OK", "data": { }, "meta": { }, "requestId": "…" }
```

`meta` appears on lists. Failure:

```json
{ "success": false, "message": "Human-readable explanation", "code": "VALIDATION_FAILED",
  "errors": [{ "path": "applicant.email", "message": "Enter a valid email address" }], "requestId": "…" }
```

Branch on `code`, never on `message`. `errors` is present for validation failures. Responses never contain
stack traces or database messages.

| Status | Codes you may see | Meaning |
| --- | --- | --- |
| 400 | `EMPTY_BODY`, `MALFORMED_JSON`, `API_KEY_IN_QUERY`, `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_IDEMPOTENCY_KEY` | The request itself is unusable |
| 401 | `UNAUTHENTICATED`, `INVALID_API_KEY`, `API_KEY_REVOKED`, `API_KEY_EXPIRED`, `API_CLIENT_INACTIVE` | Missing or unusable credentials |
| 403 | `FORBIDDEN`, `INSUFFICIENT_SCOPE`, `API_KEY_NOT_ALLOWED`, `IP_NOT_ALLOWED`, `INVALID_ORIGIN`, `EMAIL_NOT_VERIFIED` | Authenticated, but not allowed |
| 404 | `NOT_FOUND` | Doesn't exist, or isn't yours (the two are deliberately indistinguishable) |
| 409 | `VERSION_CONFLICT`, `INVALID_STATUS`, `INVALID_STATUS_TRANSITION`, `DUPLICATE_EXTERNAL_REFERENCE`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`, … | Conflicts with the current state |
| 413 | `PAYLOAD_TOO_LARGE` | Body or file too big |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong `Content-Type` |
| 422 | `VALIDATION_FAILED`, `INVALID_FILE`, `INVALID_UPLOADS` | Well-formed but invalid; see `errors` |
| 429 | `RATE_LIMITED` | Slow down; wait for `Retry-After` seconds |
| 503 | `UNAVAILABLE`, `STORAGE_UNAVAILABLE` | The database or document storage is unreachable; retry later |

## 4. Conventions

**Pagination.** Lists take `page` (from 1) and `pageSize` (1 to 100, default 20), and return
`meta: { page, pageSize, total, totalPages }`. Some lists take `sort` (a field name, prefixed with `-`
for descending); the reference lists the fields for each endpoint.

**Optimistic concurrency.** Registrations carry a `version`. Send the version you last read when saving a
draft, submitting or making changes; if someone else changed it first you get `409 VERSION_CONFLICT`.
Re-read, reapply your change, and try again.

**Idempotency.** `POST /registrations` and `POST /registrations/{id}/submit` accept an `Idempotency-Key`
header (8 to 255 letters, digits, `-`, `_`, `:` or `.`). **API clients must send one when creating a
registration.** Retrying with the same key and the same body within 24 hours returns the first result
instead of creating a duplicate. The same key with a different body is `409 IDEMPOTENCY_KEY_REUSED`. Use a
new random key (a UUID) for each logical operation.

- Create the key once per logical operation (for example, once per partner order) and store it **before** the
  first attempt, so every retry after a timeout, network error or `5xx` sends the same key and the same body.
- `409 IDEMPOTENCY_IN_PROGRESS` means the first attempt is still running: wait a moment and retry with the same key.
- **Uploads take no `Idempotency-Key`.** Retrying `POST /uploads` or `POST /registrations/{id}/documents`
  stores a second copy of the file. That is harmless: only the upload ids you put in the answers are
  attached, unused uploads are deleted after their `expiresAt`, and you can remove one sooner with
  `DELETE /uploads/{id}`.

**Rate limits.** Each API key has its own per-minute limit, and signed-in customers and staff may make up to
120 changes per minute. Responses include `RateLimit-Remaining`; a `429` includes `Retry-After`. Sign-in,
uploads and other sensitive actions have tighter limits (see [security.md](security.md)).

**Numbers in answers.** Number fields accept a JSON number (`1500000`) or a string, with or without
thousands separators (`"1500000"`, `"1,500,000"`). Misplaced commas (`"1,50,000"`) are refused, not guessed at.

**Sensitive fields.** Identity and bank numbers are encrypted at rest and returned **masked**: all but the last
four characters are replaced with `•`. Customers and partners can never read them back in full.

## 5. A partner integration, step by step

1. `GET /services` and `GET /services/{slug}`: fetch the service list and the form for the service you
   need. Forms are versioned; `definitionVersion` says which version is current. Each file field gives its
   `documentType` (for example `nin_slip`), which you send with the upload.
2. `POST /uploads` (multipart: one `file` plus its `documentType`): upload each required document. Files
   are checked by their content, not their name. Each form field lists the types it accepts (PDF, JPEG,
   PNG or WebP) up to the configured size (8 MB by default). **When the site is hosted on Vercel, keep each
   file under 4 MB:** Vercel refuses request bodies over about 4.5 MB before they reach the API. Keep each
   returned upload `id`.
3. `POST /registrations` with an `Idempotency-Key`, the `serviceSlug`, the applicant's name and email,
   your own `externalReference` if you have one, and the answers (file fields hold upload ids). Add
   `"submit": true` to submit in the same call; the answers are fully validated first. A file field holds a
   list of upload ids, for example `"ninSlip": ["<upload id>"]`.
4. Track progress with `GET /registrations/{id}` and `GET /registrations/{id}/history`. The applicant is
   also emailed at each step.
5. If staff ask for corrections (status `ACTION_REQUIRED`), `GET /registrations/{id}/draft`, change the
   answers, then `PUT /registrations/{id}/draft` and `POST /registrations/{id}/submit` with the current
   `version`.

A complete set of example answers for each service is shown in Swagger UI, under each operation's request
examples.

### Completion: the registration number and the final documents

When the agency has registered the business, staff mark the registration `COMPLETED`. From then on:

- `GET /registrations/{id}` has `registrationNumber`, the number the agency assigned (for example
  `BN1234567` for a business name, `RC1234567` for a company), and `completedAt`.
- `GET /registrations/{id}/documents?source=issued` lists the documents SME GEAR delivers. Each has
  `source: "issued"` and a stable `documentType`. Download it from its `downloadUrl`, a full URL such as
  `https://www.smegear.com/api/v1/documents/{id}/download`: call it with your API key and it answers `303`
  with a link to the file, valid for a few minutes. Follow the redirect (the file link needs no key) and
  store the file, not the link.

| Service | Issued `documentType` values |
| --- | --- |
| `cac-business-name` | `cac_certificate` (certificate of registration), `status_report` |
| `cac-company` | `cac_certificate` (certificate of incorporation), `status_report`, `memorandum_and_articles` |
| `ngo-church-mosque-association` | `cac_certificate`, `constitution` |
| `scuml` | `scuml_certificate` |
| `trademark` | `trademark_acknowledgement`, `trademark_certificate` |
| `nafdac` | `nafdac_certificate` |
| `export-license` | `export_certificate` |
| `tin-registration` | `tin_certificate` (certificate or confirmation) |
| Any service | `other_document` (there may be several) |

Staff can attach these as soon as a registration is `APPROVED`, so some may appear before `COMPLETED`;
treat the registration as finished only at `COMPLETED`. If staff replace a document, the list shows only
the new one (its `id` changes), so look documents up by `documentType` rather than keeping old ids. Without
`?source=issued`, the list returns the applicant's documents too, marked `source: "applicant"`.

## 6. Things the API will not do

- Customers and partners cannot change or delete a registration with `PATCH` or `DELETE`. Those methods
  are staff-only, and anyone else gets `403`. Changes go through drafts and corrections so every change is
  validated and recorded.
- There is no endpoint that returns full identity or bank numbers to customers or partners.
- Staff accounts, roles and API keys can't be managed with an API key.

## 7. Health

`GET /api/v1/health` needs no authentication and returns `{ "status": "ok", "database": "ok" }`, or `503`
when the database is unreachable. Use it for uptime monitoring.
