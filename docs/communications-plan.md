# Communications, WhatsApp and follow-up: Phase 0 audit

Status: Phase 0 (this audit) and Phases 1 to 6 are done; Phase 7 (optional AI assistance) is deferred until there is real traffic; Phase 8 (hardening) is done. This report compares the communications
brief with the code as it stood on 19 December 2026 and proposes how to build it without duplicating what already
exists. Decisions taken: section 4 recommendations accepted; WhatsApp messages only to people who applied on
smegear.com (partners message their own customers); configurable rules through admin screens, no workflow builder.

## Progress

| Phase | State | What shipped |
|---|---|---|
| 0. Audit | Done | This document. |
| 1. Core | Done (2026-12-19) | Application assignment with history and the unassigned queue; `waitingOn`; conversation and message tables with the data layer (encrypted bodies, internal notes, cursor paging, read state); the domain event outbox and its worker; staff in-app notices with a header bell. Migration `20261219000000_assignment_conversations_events`, permission `registrations.assign`. Details: `docs/architecture.md` §6.7. |
| 2. Inbox and portal chat | Done (2026-12-20) | The staff inbox (`/admin/communications`, tabs: open, needs reply, mine, unassigned, unread, waiting on applicant, resolved; search) and conversation page (reply, internal notes, one file per message, resolve/reopen, priority, assignment); the customer's messages (`/account/messages`, a thread per application, opened from the application page). Polling every 10 seconds while the page is visible. New permissions `conversations.reply` and `conversations.read_all`. Applicants with an account only: partner and guest applications take internal notes. Migration `20261220000000_conversation_inbox`. Details: `docs/architecture.md` §6.8. |
| 3. Notification rules | Done (2026-12-21) | Notification settings (`/admin/settings/notifications`, permission `notifications.settings`): which events email applicants and the team mailbox, with essential emails locked on. Personal email copies of staff notices (`/admin/notifications/preferences`), including "every new application" for managers. Customers' notification page with optional reply emails (`/account/notifications`). Deliveries page (`/admin/deliveries`): email queue, mail-server check, failed events with retry. Migration `20261221000000_notification_settings`. Details: `docs/architecture.md` §6.9. Quiet hours wait for WhatsApp (Phase 4) and reminders (Phase 5), the channels they apply to. |
| 4. WhatsApp | Done (2026-12-22) | WhatsApp Cloud API (official, Graph v26.0), off until configured (`WHATSAPP_ENABLED`), with a mock mode for development and tests. Customers connect a number by sending a one-time code from it (`/account/notifications`); STOP and START are honoured. Application updates and "new message" alerts as approved templates; staff reply on WhatsApp inside the 24-hour window from the conversation page; incoming WhatsApp messages and files land in the application's conversation, unmatched ones on `/admin/communications/whatsapp`. Signed, deduplicated webhook stored encrypted and processed from a queue. Template management and a test send on `/admin/settings/whatsapp`; WhatsApp rules on the notification settings; WhatsApp deliveries with retry. Only smegear.com applicants with an account, never partner applications. Migration `20261222000000_whatsapp`. Details: `docs/architecture.md` §6.10. Deferred: management WhatsApp alerts and quiet hours (Phases 5 and 6). |
| 5. Follow-ups and SLAs | Done (2026-12-23) | Automatic follow-ups for unassigned applications, reviews waiting, unanswered messages, idle applications, action needed, unanswered staff questions, unfinished drafts and agency waits; manual follow-ups. Applicant reminders (dashboard, email, WhatsApp) with quiet hours and a limit; escalation owner → admins → super admins, once per level, ending at level 3. Business calendar (Lagos hours, weekends, fixed Nigerian holidays, Easter, holidays added by admins) and separate staff, customer and agency clocks. Pages: `/admin/follow-ups` (mine, overdue, escalations, all, unassigned, waiting on applicant, with an agency, closed) and `/admin/settings/follow-ups` (timings per service, calendar, holidays); a follow-ups card, clocks and "with an agency" on the application page. Permissions `followups.manage` and `followups.settings`. Runs from the `process-outbox` cron. Migration `20261223000000_follow_ups`. Details: `docs/architecture.md` §6.11. Deferred to Phase 6: management WhatsApp alerts, daily and weekly summaries, approval of sensitive escalation messages. |
| 6. Management dashboard | Done (2026-12-24) | `/admin/operations` (permission `analytics.read`): applications, communication (first response and resolution in working hours, WhatsApp delivery rate, failed notifications, applicant response rate), follow-ups and escalations by level, and a staff table (workload, completions, time with our team, first response, handed on; leave is not recorded), filtered by dates, service, staff member, status, channel and priority. Health tab: email and WhatsApp queues, failed events, and each scheduled job's last run (new `job_runs`, late or failed flagged). Management alerts: recipients with email, a WhatsApp number confirmed by a code sent from it, or both (`/admin/settings/management`, new permission `management.alerts`, super admins only); alerts for level-3 escalations, the unassigned queue reaching admins, failing deliveries (3 or more in 24 hours, once a day), escalations raised by staff and, if wanted, every new or completed application; daily or weekly summaries. Staff escalations wait for someone else with `management.approve` ("Alerts to management" tab) before anything is sent; text with long numbers is refused, and automatic reasons have numbers removed. Two new WhatsApp templates (`smegear_management_alert`, `smegear_management_summary`). Runs from the `process-outbox` cron. Migration `20261224000000_management_alerts`. Details: `docs/architecture.md` §6.12. |
| 7. AI assistance (optional) | Deferred (2026-12-24) | Not built yet, by decision: at launch volumes it saves little, and it needs a paid provider, a data-processing agreement and redaction before any customer text leaves SME GEAR. Revisit when the operations page shows rising first-response times or many open conversations per person. Nothing depends on it. |
| 8. Hardening | Done (2026-12-25) | Security, reliability and database reviews of phases 1 to 6, with fixes and tests. **Background work:** each stage of the 5-minute job is isolated and time-boxed (`maxDuration` 60 s, no new work after 35 s), so one failing or slow stage never stops sending; rows that keep killing their worker end as dead instead of blocking their queue; a run the platform stopped shows as failed on the Health tab; management alerts and summaries are queued in the same transaction as their records; follow-up escalations stop if the follow-up closed meanwhile; WhatsApp sends that may have gone through (timeouts, unreadable answers) are not repeated automatically; out-of-date status updates are dropped; delivery states never move back. **Security:** files in chat need `documents.read`; WhatsApp messages filed by staff are staff-only notes; a number moving to another account cancels what was queued for the old one and tells its holder; application messages go only to the applicant's own number; staff email copies are redacted and clipped; rate limits on customer messages (30 per 10 minutes) and on messages kept per WhatsApp number (60 per hour); media downloads stop at the size limit. **Database:** indexes for the deliveries page, notice lists, the closed follow-ups view and the webhook and lock queries (migration `20261225000000_hardening_indexes`); the inbox "unread" view and the first-response report read only what they need; old purges moved to the daily job; read notices deleted after 180 days and WhatsApp message contents cleared after 30. |

## 1. What the codebase already has

| Brief asks for | What exists today | Verdict |
|---|---|---|
| NextAuth authentication | Auth.js 5 (`next-auth` 5.0.0-beta.32): two separate instances, customer (`src/lib/auth/customer.ts`) and staff (`src/lib/auth/admin.ts`), each with its own secret and cookie names. Staff sign-in uses a password plus an email OTP. | Reuse. No new login. |
| Roles and permissions | 5 seeded roles (`SUPER_ADMIN`, `ADMIN`, `REGISTRATION_OFFICER`, `REVIEWER`, `SUPPORT`), 18 permissions, per-staff overrides (`src/lib/rbac/permissions.ts`). The seed re-syncs role permissions on every deploy. | Extend with new permission keys in the existing `area.action` style. |
| API conventions | `defineRoute` wrapper in `src/lib/api/route.ts`: auth, scopes, permissions, CSRF origin check, Zod, the `success`/`failure` envelope, request IDs, idempotency. Routes live under `/api/v1/...`. | Every new endpoint uses `defineRoute` under `/api/v1`. The brief's `/api/conversations` becomes `/api/v1/conversations`, and so on. |
| Application statuses and transition matrix | `ApplicationStatus`: DRAFT, SUBMITTED, UNDER_REVIEW, ACTION_REQUIRED, RESUBMITTED, APPROVED, REJECTED, COMPLETED, CANCELLED. Explicit matrix in `src/registration-engine/status.ts`, with optimistic `version` locking. | Keep the enum (see decision 2). |
| Status history | `RegistrationStatusHistory`: from, to, actor, reason shown to the customer, internal note. | Reuse as the application timeline. |
| Transactional outbox | `EmailOutbox`: written inside the business transaction, deduped by `dedupeKey`, retried with backoff, `MAX_ATTEMPTS`, staff retry screen, `after()` for immediate delivery and a cron for retries (`src/modules/notifications/outbox.ts`). | Generalise the pattern, keep the email pipeline (see section 3). |
| In-app notifications | `Notification` table, customers only (`userId` is required). Written by `queueApplicationEmails`. | Extend to staff recipients. |
| Email | Nodemailer (`src/lib/mailer`), branded HTML layout, typed templates with payload checks and redaction (`redactSensitive`). Staging prefix already supported. | Add templates; do not add a second mailer. |
| Audit | `AuditLog`: append-only (a database trigger blocks UPDATE and DELETE), metadata redacted, request ID used as correlation ID. | Reuse. Add new action names only. |
| Internal notes | `ApplicationNote` (staff only, never exposed). | Reuse for application notes. Conversation internal notes become a message type (see section 3). |
| Missing documents | `CorrectionRequest` and `CorrectionItem` (field or document, open or resolved). | This is the "outstanding requirements" source of truth for follow-ups. |
| Consent | `ConsentRecord` (purpose, policy version, granted, withdrawn). | Reuse for WhatsApp service and marketing consent. |
| Rate limiting | Database-backed `RateLimitBucket` (`src/lib/rate-limit`). | Reuse. |
| Uploads | Cloudinary behind a storage interface. MIME and magic-byte checks (`file-type`), STAGED → ATTACHED flow, signed short-lived downloads. | Reuse for chat attachments and WhatsApp media. |
| Phone numbers | `normalizePhone` with Nigerian formats (`src/modules/registrations/schemas/common.ts`). `User.phone` and `GuestApplicant.phone` are optional and not verified. | Reuse, normalised to E.164 for WhatsApp matching. |
| Scheduling | Vercel cron (daily, `vercel.json`) plus cron-job.org calling `/api/cron/process-outbox`, `cleanup-uploads` and `purge-expired` with `CRON_SECRET`. | Extend with the same pattern (see decision 4). |
| Tests | Vitest unit and integration tests (42 files) on PGlite, so no live database is needed. Playwright e2e (7 specs) with axe checks. | Same conventions, one worker. |
| Logging | Structured logger `src/lib/log.ts` that never logs secrets. No Sentry. | Reuse. Sentry stays optional. |
| Charts | None installed. | Plain CSS and SVG bars. No new chart dependency. |

## 2. Gaps the brief depends on

1. **Applications have no assigned staff member.** No `assignedTo` column, assignment history or unassigned queue exists. Conversation ownership, staff reminders, SLA clocks and escalations all depend on this, so it is the first thing to build.
2. **No message or conversation model.** Customers can only respond to correction requests. Staff talk to customers only through status-change reasons and emails.
3. **Staff have no in-app notifications.** `Notification.userId` points only at customers.
4. **Guest and partner applicants have no portal access.** People who apply through a partner (for example MarketFlow) or through staff get emails but cannot sign in. `/track` only explains the process. A signed, revocable, short-lived link is needed if they are to read and reply to messages.
5. **No record of what the application is waiting on.** Nothing separates "waiting for staff", "waiting for the customer" and "waiting for CAC/SCUML/NAFDAC", so SLA clocks cannot be fair.
6. **No business calendar.** No working hours or Nigerian public holidays.
7. **No WhatsApp integration and no generic channel interface.** Email is the only delivery channel.

## 3. Proposed design (fitted to the existing code)

**Event outbox.** Add one `DomainEvent` table, written in the same transaction as the business change, with a unique `eventKey`. Application services already call `queueApplicationEmails(tx, …)` at the right moments; those call sites become `publishEvent(tx, …)`. A dispatcher reads events and, per configured rule, writes:

- rows to the existing `EmailOutbox` (unchanged, so current email delivery and its tests stay as they are);
- in-app notifications for customers and staff;
- rows to a new `OutboundMessage` queue for WhatsApp.

Delivery happens outside any transaction. Each channel sits behind a `ChannelProvider` interface; Meta is one adapter.

**Conversations.** Use one thread per application, plus unlinked threads for unknown WhatsApp senders. The models are:

- `Conversation`: status, priority, assignee, waiting-on, last customer and staff activity.
- `ConversationMessage`: direction, channel (PORTAL, WHATSAPP, EMAIL, SYSTEM), visibility (CUSTOMER or INTERNAL), body, provider message ID unique per channel, idempotency key.
- `MessageDelivery`: status history mapped from the provider.
- `ConversationReadState`: per participant.
- `ConversationAssignment`: history.

Internal notes are messages with `visibility = INTERNAL`, filtered out of every customer query and DTO and covered by tests. Message history uses cursor pagination.

**Assignment.** Add `RegistrationApplication.assignedAdminId` plus an `ApplicationAssignment` history. The conversation follows the application's assignee. When a staff member is deactivated, their applications and conversations move to the unassigned queue in the same transaction, with an audit entry.

**Waiting-on.** Add `RegistrationApplication.waitingOn` (STAFF, CUSTOMER, AUTHORITY, NONE) and `authoritySubmittedAt`. These are set automatically from status changes; ACTION_REQUIRED means waiting on the customer. Staff can set AUTHORITY while an application is UNDER_REVIEW or APPROVED. The status enum stays the same.

**Follow-ups and SLAs.** The models are:

- `SlaPolicy`: thresholds per service, with defaults from the brief's table, editable by admins.
- `FollowUpTask`: unique on (application, purpose) while active, so duplicates are impossible.
- `Escalation`: level 1 to 3, acknowledgement, cooldown.
- `BusinessCalendar`: working hours and holidays.

A cron-driven evaluator computes what is overdue from timestamps the database already holds, so there are no timers. It cancels tasks when an application completes or is cancelled, and re-checks them when the customer replies.

**WhatsApp (Meta Cloud API, direct).**

- Calls use `fetch` and need no SDK.
- The webhook is at `/api/webhooks/whatsapp`. It verifies `X-Hub-Signature-256` with HMAC-SHA256 over the raw body using `timingSafeEqual`.
- Webhook payloads are stored with a unique provider ID, then processed inline in small batches; anything not finished is picked up by cron.
- Status updates only ever move a message forward: an older "sent" never overwrites "read".
- The 24-hour customer-service window is computed from the last inbound message. Outside it, only an approved template can be sent; otherwise the message is held for staff.
- STOP and similar replies withdraw consent.
- Unknown numbers create an unlinked conversation that staff must link by hand; a phone match never grants account access.
- Inbound media is downloaded with the token and stored through the existing Cloudinary storage.
- Tests mock Meta at the `fetch` boundary.

**Real-time.** Use polling while the tab is visible (about 10 s in an open conversation, about 60 s for unread badges), with backoff and an ETag/`since` cursor. It sits behind a small interface so Server-Sent Events or a managed service can replace it later. Vercel functions cannot host WebSockets.

**AI.** This is Phase 7 and optional. It needs a provider interface and an on/off switch, sends only redacted fields, and only ever produces suggestions labelled as AI for staff to edit. No earlier phase depends on it.

## 4. Decisions needed before Phase 1

1. **Who assigns applications?** Recommended: an unassigned queue, with admins assigning by hand. Optional later: auto-assign to the officer with the fewest open applications.
2. **Status model.** Recommended: keep the current 9 statuses and add `waitingOn`. New statuses such as RECEIVED, ASSIGNED, AWAITING_EXTERNAL_AUTHORITY or PROCESSING would change the public API that partners such as MarketFlow already parse.
3. **Meta account readiness.** Building and testing need no Meta credentials (mocked). Going live needs a verified Meta Business portfolio, a phone number not registered on the WhatsApp app, approved templates and a permanent system-user token. Meta's per-message charges are separate from hosting; check current rates on Meta's pricing page before launch.
4. **Background jobs.** Recommended: keep cron-job.org plus database-backed queues. It is free, already in use, runs every minute if needed, and pending work stays in Postgres if the scheduler is down. Inngest or Trigger.dev would add a vendor and an account without solving a problem the outbox pattern does not already solve here. Rejected for now, documented as a later option.
5. **Messaging partner applicants.** People who applied through a partner have a phone number in `GuestApplicant`. Earlier you said you handle partner customers yourselves; confirm whether SME GEAR may message them directly on WhatsApp, or only customers who applied on smegear.com.
6. **Scope of "configurable workflows".** Recommended: configurable rules (which event goes to which channel, recipients, quiet hours, SLA thresholds per service, escalation intervals) edited through admin screens, not a general workflow-builder. A builder is a large project of its own and most of its value is covered by the rules.

## 5. Risks and deployment notes

- **Vercel plan.** The daily-only crons suggest the Hobby plan, which Vercel limits to non-commercial use. A business handling customer data should be on Pro. This also matters for function duration and log retention.
- **Vercel body limit (4.5 MB).** Webhooks are unaffected because media is fetched by ID. Chat attachments follow the existing upload limits.
- **Phone numbers are not verified.** Matching an incoming WhatsApp number to a customer is a hint for staff, never proof of identity.
- **Retention.** Messages, delivery records and webhook payloads need retention periods added to `retention.service.ts` and `docs/security.md`. Raw webhook payloads are kept 30 days.
- **Migrations are additive only.** New tables and nullable columns; no existing data is changed or deleted. Each migration's rollback is to drop the new objects.
- **Size.** The eight phases are several weeks of work. Each phase ends with type-check, lint, the affected Vitest suites, a production build and the affected Playwright specs, run with one worker on this machine.

## 6. New dependencies

None required. Meta's API is called with `fetch`. HMAC uses `node:crypto`. Messages are plain text, so DOMPurify is not needed: React escapes output and emails use the existing `escapeHtml`. `libphonenumber-js` is optional, only if numbers from outside Nigeria must be supported.
