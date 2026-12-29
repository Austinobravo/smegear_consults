# Security checklist

Each requirement from the brief, where it is implemented, and the test that proves it. "Ops" items are
the deployer's responsibility; they are repeated in the [deployment guide](deployment.md).

Status: ✅ implemented and tested · ⚙️ ops / deployment · ⚠️ accepted trade-off (explained)

## 1. Transport, headers and browser policy

| Requirement | Status | Implementation | Proof |
| --- | --- | --- | --- |
| Secure HTTP headers | ✅ | `src/config/security-headers.ts`, applied to every path from `next.config.ts`: HSTS (2 years, subdomains), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment… off), COOP and CORP `same-origin`. `poweredByHeader: false`. | `tests/unit/config/security-headers.test.ts`, `tests/e2e/security.spec.ts` |
| Content Security Policy | ✅ ⚠️ | Pages: everything `'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `frame-src 'none'`, `form-action 'self'`, `base-uri 'self'`, no remote hosts. API responses: `default-src 'none'`. Swagger UI: no inline scripts at all. **Trade-off:** pages allow `'unsafe-inline'` scripts and styles. The app uses Cache Components (partial prerendering): the static shell is built once and contains React's inline streaming scripts, so a per-request nonce is impossible (the Next.js docs state nonces are incompatible with PPR). XSS defence therefore rests on React's output encoding, and **no component renders untrusted HTML** (`dangerouslySetInnerHTML` is not used anywhere). `'unsafe-eval'` is development-only. | E2E: no CSP violation on public, customer, staff and API-doc pages (every `expectAccessible` call also asserts zero violations) |
| No eval in the browser | ✅ | Zod's JIT probe for `new Function` is disabled in the browser (`src/lib/zod.ts`, `jitless`); ESLint forbids importing `zod` directly so the setting always applies first. | E2E CSP watcher |
| HTTPS only | ⚙️ | Terminate TLS at the host; HSTS is sent on every response. Cookies are `Secure` when `APP_BASE_URL` is https. | — |

## 2. Authentication and sessions

| Requirement | Status | Implementation | Proof |
| --- | --- | --- | --- |
| Separate customer and staff auth | ✅ | Two Auth.js instances, separate cookies (`smegear.customer.*`, `smegear.admin.*`) and session tables. | `tests/integration/auth/customer-auth.test.ts`, `admin-auth.test.ts` |
| Mandatory staff OTP | ✅ | Password, then a 6-digit emailed code: 10-minute expiry, 5 attempts, 60 s resend cooldown, cancelled if undeliverable. | `tests/integration/auth/admin-auth.test.ts`, `tests/e2e/auth.spec.ts` |
| Password storage | ✅ | Argon2id, rehash on login when parameters change. Minimum 10 characters, common-pattern checks. | `tests/unit/lib/crypto.test.ts` |
| Breached passwords | ✅ | Every new password (sign-up, reset, staff set-password link, `admin:create`) is checked against Have I Been Pwned's Pwned Passwords with the k-anonymity range API: only the first 5 characters of its SHA-1 hash are sent, never the password, the full hash or who is asking, and nothing is logged. A breached password is refused (the reset link stays usable). At sign-in, customers with a breached password are signed in and flagged with a "change your password" notice; staff are not signed in (no code is sent) and are emailed a set-password link instead. If the service is slow (2 s) or down, the password is allowed and `password_breach_check.unavailable` is logged. `PASSWORD_BREACH_CHECK=false` turns it off. | `tests/unit/lib/breached-passwords.test.ts`, `tests/integration/auth/breached-passwords.test.ts`, `tests/e2e/auth.spec.ts` |
| Sessions | ✅ | Customer sessions last at most 7 days (3 idle days); staff sessions at most 24 hours (8 idle hours). Every request re-checks the session row, so sign-out and password resets end sessions at once. | `tests/integration/auth/customer-auth.test.ts`, `tests/integration/auth/admin-auth.test.ts` |
| Linking staff-filed applications | ✅ | An application staff filed for someone without an account moves into an account with the same email only after that email is confirmed (link, reset or a later sign-in), so registering someone else's address never reveals their applications. Partner applications never move. Each move is audited (`registration.linked_to_account`). | `tests/integration/registrations/account-link-and-tracking.test.ts` |
| Public tracking | ✅ | `/track` needs the reference and the applicant's email and shows only the service, status and dates; no names, business details, notes or documents. Rate limited per IP (20 / 15 min) and per reference (10 / 15 min); unknown reference, wrong email and drafts give the same answer; each lookup is audited (`registration.tracked_publicly`). | `tests/integration/registrations/account-link-and-tracking.test.ts`, `tests/e2e/marketing.spec.ts` |
| Brute-force protection | ✅ | Per-IP and per-account limits on customer login, staff login and OTP; account lockout after repeated failures. | `tests/integration/auth/*-auth.test.ts` |
| Secure cookies | ✅ | `HttpOnly`, `SameSite=Lax` (staff challenge cookie `Strict`), `Secure` over https, `__Secure-`/`__Host-` prefix over https. | `tests/unit/lib/auth-helpers.test.ts` |
| Session revocation | ✅ | Server-side session rows checked on every request; "sign out everywhere"; staff managers can revoke a colleague's sessions; deactivation and password changes revoke all sessions. | `tests/integration/api/staff-management.test.ts` |
| No default credentials | ✅ | The seed creates no accounts; the first staff account comes from `npm run admin:create`; later staff set their own password through a one-time link (48 h, hashed at rest). | `tests/e2e/staff-portal.spec.ts` |

## 3. Authorization

| Requirement | Status | Implementation | Proof |
| --- | --- | --- | --- |
| Authorization on every resource | ✅ | `defineRoute` resolves the actor and checks permission (staff) or scope (API keys) before any handler code; ownership is enforced in every query (`ownedApplications`). Pages check again on the server. | `tests/integration/api/permission-matrix.test.ts` (every role × every staff endpoint) |
| Least privilege, no escalation | ✅ | Role permissions plus overrides (deny wins). Nobody can grant what they do not hold, change their own access, or remove the last staff manager. | staff-management tests |
| API keys never grant staff access | ✅ | A key on any `/admin` endpoint gets `403 API_KEY_NOT_ALLOWED`. Keys only in the `Authorization` header; a key in the URL is refused. | permission matrix, API-key tests |
| Customers cannot change submitted data | ✅ | `PATCH`/`DELETE /registrations/{id}` are staff-only; customers can only correct through a correction request. | registration API tests |

## 4. Input, output and request handling

| Requirement | Status | Implementation | Proof |
| --- | --- | --- | --- |
| CSRF protection | ✅ | Cookie-authenticated writes must carry our own `Origin`; server actions are protected by Next.js's own origin check. | `tests/integration/api/*` (cross-site requests refused) |
| XSS prevention | ✅ | React output encoding; no `dangerouslySetInnerHTML`; email templates escape every value; CSP as above. | template escaping tests |
| SQL injection | ✅ | Prisma query API only; the few raw queries (health check, rate-limit upsert, an advisory lock) use tagged templates, which Prisma parameterises; no `*Unsafe` raw APIs are used. | code review; no string-built SQL |
| Validation never trusts the client | ✅ | Every body, query and path parameter is parsed with Zod on the server; registration answers are re-validated against the service definition at every save, submit, resubmit and staff amendment. | engine and API tests |
| Request size limits | ✅ | JSON bodies are counted while streaming (512 KB); uploads have a per-file limit plus multipart overhead; `413` before buffering. | `tests/unit/lib/http-body.test.ts`, `api-body.test.ts`, upload tests |
| Upload safety | ✅ | File type detected from content (magic bytes), not the name or header; private Cloudinary delivery; downloads through short-lived signed links after an ownership check. | upload tests |
| Secure error handling | ✅ | Unexpected errors return a generic `500` with a request id; only the error class is logged; no stack traces to clients. | route tests |

## 5. Rate limiting

| Limit | Value | Where |
| --- | --- | --- |
| Customer login | 20 / 15 min per IP, 10 / 15 min per account | `RATE_LIMITS` in `src/lib/rate-limit` |
| Staff login / OTP | 10 / 15 min per IP, 5 / 15 min per account; OTP 20 / 15 min per IP | same |
| Registration, password reset, email resend, contact form | per IP or per account, hourly | same |
| Uploads, document links | 60 and 300 per hour per actor | same |
| **Any API write by a signed-in customer or staff member** | **120 per minute per person** (`429`, `Retry-After`, `RateLimit-Remaining`) | `defineRoute` |
| Data export | 5 per hour per customer | `/me/data-export` |
| Customer messages | 30 per 10 minutes per customer | `POST /registrations/{id}/messages` |
| WhatsApp connection codes | 10 per hour per customer | `/me/whatsapp/link` |
| Incoming WhatsApp | 60 messages kept per hour per number (more are recorded but not stored or downloaded) | WhatsApp webhook processing |
| API keys | per key per minute (default 60, configurable) | API-key authentication |

All limits are stored in Postgres (one atomic upsert), so they hold across server instances.
Proof: `tests/integration/api/hardening.test.ts`, `tests/integration/auth/*-auth.test.ts`.

## 6. Sensitive data and privacy (NDPA)

| Requirement | Status | Implementation | Proof |
| --- | --- | --- | --- |
| Field encryption | ✅ | AES-256-GCM envelopes bound to table, column and row; keys only in environment secrets; blind indexes (HMAC) for lookups. | `tests/integration/db/*`, `tests/unit/lib/crypto.test.ts` |
| Issued documents | ✅ | Only staff with `registrations.issue_documents` attach or withdraw them, only while the application is approved or completed; files are checked by content like uploads; each attach, replacement, withdrawal and number change is audited. Owners and partners download them through the same owner-checked, audited link as their own documents. | `tests/integration/api/issued-documents.test.ts` |
| Masking and reveal | ✅ | NIN, BVN, ID and account numbers, TIN and dates of birth are masked to the last 4 characters in API responses and staff views. Full values only: (1) on request, for staff holding `registrations.reveal_sensitive` (Super admin, Admin and Registration officer by default; adjustable per person), through `POST /api/v1/admin/registrations/{id}/reveal`, which is rate-limited (60 per hour), never cached, hidden again after 10 minutes on screen, and audited as `registration.sensitive_revealed` with field paths only; (2) in the staff amendment form, which needs the same permission (audited as `registration.answers_opened`); (3) in the customer's own data export. | `tests/integration/api/staff-workspace.test.ts` (reveal tests), DTO tests |
| No sensitive data in email | ✅ | Payloads hold first name, reference and service only; staff wording has digit runs of 10+ removed. | notification template tests |
| No sensitive data in logs | ✅ | Structured JSON logs (`src/lib/log.ts`) accept flat fields only and redact any field named like personal or secret data; audit metadata is redacted when written; IPs are stored as keyed hashes. | `tests/unit/config/security-headers.test.ts` (log redaction) |
| Consent capture | ✅ | A `ConsentRecord` with the policy version for every application and account; shown to the customer on their privacy page. | registration tests |
| Right of access | ✅ | `/account/privacy` → `GET /me/data-export`: account, consents, applications with answers, customer-facing history and notices (staff notes excluded). Audited. | `tests/integration/api/privacy.test.ts`, `tests/e2e/security.spec.ts` |
| Right to deletion | ✅ | The customer asks from `/account/privacy`; staff with `privacy.manage` complete or decline it on `/admin/privacy` within 30 days. Completion anonymises the account, erases drafts and queues their files for deletion, deletes sessions, tokens and notices, keeps closed applications for the legal retention period, and emails the customer. Refused while an application is in progress. Audited. | same |
| Conversation messages and staff notices | ✅ | Message bodies are encrypted at rest (AES-256-GCM, row id bound in) and included in key rotation. Internal notes are filtered out of every customer read, and the database refuses a customer-written note or a note with delivery details. Customers see staff by first name only. Staff notices go only to the staff member concerned, never to deactivated staff; each staff member can mark only their own read. Event payloads hold ids, statuses and labels, never personal data; handler errors are stored as the error class only. | `tests/integration/conversations/conversations.test.ts`, `tests/integration/api/assignment.test.ts`, `tests/integration/db/migration.test.ts` |
| Messaging access | ✅ | Customers reach only their own submitted applications, signed in (API keys are refused); staff only conversations assigned to them unless they hold `conversations.read_all`; other ids return 404. Replies need `conversations.reply`, notes also `notes.write`. Internal notes and their files never reach customers (thread, download and data export). A client key reused by another author is refused. Files are checked by signature, stored privately and downloaded through short-lived signed links, each audited. Message emails never include the text; staff sends are audited without it. The inbox shows contact details only, never identity numbers. | `tests/integration/api/messages.test.ts`, `tests/e2e/messages.spec.ts`, `tests/integration/api/privacy.test.ts` |
| Notification settings | ✅ | Only `notifications.settings` changes rules; essential service emails are locked on and a batch containing one is refused whole. Changes are audited. Preferences are per person and only the owner changes them. Staff email copies carry a title, service and reference and link only inside `/admin`; "every new application" reaches only active staff who can open applications. Failed events and emails are listed (recipients masked, errors as codes) and retried only by `notifications.manage`, audited. | `tests/integration/api/notification-settings.test.ts`, `tests/e2e/notification-settings.spec.ts` |
| WhatsApp | ✅ | Official Cloud API only; secrets only in server variables (never `NEXT_PUBLIC_`), never logged or shown (the status page names missing variables only). Webhook signature (`X-Hub-Signature-256`, constant-time) checked before parsing; 1 MB cap; each delivery stored once, encrypted, and processed from a queue. Accounts are linked only by a one-time code sent from the number itself; payload ids never select an account. Consent recorded; STOP, START and Disconnect honoured; partner and guest applicants never messaged. Templates and alerts carry first name, service and reference only. Numbers masked for staff; message content and numbers encrypted at rest; incoming files checked by signature like uploads. Webhooks and used link codes deleted after 30 days; unfiled incoming files expire after 30 days. Mock mode refused in production. A message from an unknown number that staff file under an application becomes a staff-only note marked as unconfirmed, never a customer message. Application messages go only to the applicant's own linked number; when a number is linked to another account, what was queued for the old account is cancelled and its holder told. Over 60 incoming messages an hour from one number are recorded but not stored. Sends that may have gone through (timeouts, unreadable answers) are never repeated automatically. | `tests/integration/api/whatsapp.test.ts`, `tests/unit/lib/whatsapp.test.ts` |
| Follow-ups | ✅ | Seeing others' follow-ups and escalations needs `followups.manage`; timings and the calendar need `followups.settings`; every change audited. Reminders carry service and reference only, follow the rules and the applicant's choice, respect quiet hours and a limit, and never go to partner or staff-created applications. Escalation stops at level 3; each step is sent once (unique keys). Reasons are staff-only text. | `tests/integration/api/follow-ups.test.ts`, `tests/unit/modules/follow-ups.test.ts` |
| Management alerts | ✅ | Recipients are managed by super admins only (`management.alerts`) and every change is audited; numbers are encrypted and masked, and receive nothing until confirmed by a code sent from that very number. Alerts and summaries carry service, reference, status, officer, overdue time and reason only; long digit runs are removed from automatic reasons, and staff escalations containing them are refused. Staff escalations wait for approval by someone else with `management.approve`. Routine events alert only when a recipient asked for them; escalation alerts happen once per follow-up and delivery alerts once a day. STOP is honoured. | `tests/integration/api/management.test.ts` |
| Assignment | ✅ | Only `registrations.assign` (admins and super admins) assigns; assignees must be active and able to open applications. Deactivation or loss of access returns open applications to the unassigned queue in the same transaction. Every change is audited and kept in an append-only history. | `tests/integration/api/assignment.test.ts`, permission matrix |
| Files in conversations | ✅ | Opening a file sent in a conversation needs `documents.read`, as for uploaded documents (Support reads conversations but sees file names only); the customer only gets files on messages they can see. Every link issued is audited. | `tests/integration/api/messages.test.ts`, `tests/integration/api/permission-matrix.test.ts` |
| Retention and minimisation | ✅ ⚙️ | Daily `/api/cron/purge-expired`: expired or revoked sessions and used tokens after 30 days, expired idempotency records, idle rate-limit counters, API request log rows after 30 days (the log never holds bodies or field values). Handled domain events after 30 days, abandoned ones after 90; sent emails after 30 days, failed after 90; WhatsApp webhook deliveries after 30 days; in-app notices 180 days after being read (a year if never read); what a WhatsApp message carried (template values) after 30 days. Encrypted answer snapshots erased at the final decision. Staged files never attached are deleted. **Not yet automated:** anonymising finished applications after the legal retention period, which is still to be confirmed. | `tests/integration/api/hardening.test.ts`, outbox and upload tests |
| Backups and database access | ⚙️ | Encrypted backups, restricted network access, separate credentials per environment; rotate `ENCRYPTION_KEY` with the key-id envelope (old keys stay readable), then re-encrypt with `npm run crypto:rotate`. See [deployment.md](deployment.md) §8 and §11. | `tests/integration/maintenance/key-rotation.test.ts` |

## 7. Audit and monitoring

| Requirement | Status | Implementation |
| --- | --- | --- |
| Audit logging | ✅ | Every sensitive action (sign-ins, status changes, amendments, exports, document reviews, staff and key management, privacy requests) writes an `AuditLog` row; a database trigger rejects updates and deletes. Staff read it at `/admin/audit`. |
| Health check | ✅ | `GET /api/v1/health` (database reachability). |
| Structured logs | ✅ | One JSON object per line with `level`, `event` and fields such as `requestId`. |
| Request timeouts | ✅ | Database: connect 10 s (driver), interactive transactions per Prisma's timeout, `statement_timeout` set on the production role (README). SMTP: connect 10 s, socket 20 s. Cloudinary: 60 s. |
| Alerting | ⚙️ | Forward logs to the host's log platform; alert on `level=error`, on `outbox.attempt_failed` with `gaveUp=true`, and on health-check failures. |

## 8. Accessibility (part of hardening)

Every customer and staff page tested end to end is checked with axe (WCAG 2.1 AA) on desktop and mobile
viewports; pages never scroll sideways on a phone (tables scroll in their own box). Motion respects
`prefers-reduced-motion`.
