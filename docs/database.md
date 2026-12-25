# SME GEAR — Database Design

Status: implemented in Phase 3: `prisma/schema.prisma` and `prisma/migrations/20261209000000_init`.
Where the implementation refines the original design, section 10 records it.

Conventions:
- PostgreSQL 14+.
- Primary keys are `String @id @default(uuid(7))`: time-ordered, so index locality is good, and not guessable.
- Every table has `createdAt`/`updatedAt`.
- Soft deletion (`deletedAt`) applies only where records must survive for audit: users, admins, applications, API clients.
- Enums are Prisma enums.
- Columns marked 🔒 hold AES-256-GCM ciphertext. Columns marked `#` are HMAC blind indexes.

## 1. Entity relationships

```mermaid
erDiagram
  User ||--o{ UserSession : has
  User ||--o{ VerificationToken : has
  User ||--o{ RegistrationApplication : owns
  User ||--o{ Notification : receives
  User ||--o{ ConsentRecord : gives

  AdminUser }o--|| AdminRole : "has role"
  AdminRole ||--o{ AdminRolePermission : grants
  AdminPermission ||--o{ AdminRolePermission : ""
  AdminUser ||--o{ AdminPermissionOverride : "grant/deny"
  AdminUser ||--o{ AdminSession : has
  AdminUser ||--o{ AdminLoginChallenge : has

  ApiClient ||--o{ ApiKey : issues
  ApiClient ||--o{ RegistrationApplication : submits

  RegistrationService ||--o{ ServiceDefinitionVersion : versions
  RegistrationService ||--o{ RegistrationApplication : "applied for"
  RegistrationApplication }o--|| ServiceDefinitionVersion : "submitted under"

  RegistrationApplication ||--o| GuestApplicant : "guest contact"
  RegistrationApplication ||--o| BusinessDetail : has
  BusinessDetail ||--o{ ProposedName : ranks
  RegistrationApplication ||--o| BankAccount : has
  RegistrationApplication ||--o{ Address : has
  RegistrationApplication ||--o{ Person : lists
  Person ||--o| Trustee : "acts as"
  Person ||--o| Director : "acts as"
  Person ||--o| Shareholder : "acts as"
  Person ||--o| Witness : "acts as"
  Person }o--o| Address : "lives at"
  RegistrationApplication ||--o{ Product : has
  Product ||--o{ ProductIngredient : contains
  RegistrationApplication ||--o{ RegistrationResponse : answers

  RegistrationApplication ||--o{ RegistrationDocument : has
  RegistrationDocument }o--|| Upload : "stored as"
  RegistrationDocument }o--o| Person : "belongs to"
  RegistrationDocument }o--o| Product : "belongs to"

  RegistrationApplication ||--o{ RegistrationStatusHistory : transitions
  RegistrationApplication ||--o{ CorrectionRequest : requests
  CorrectionRequest ||--o{ CorrectionItem : lists
  RegistrationApplication ||--o{ ApplicationNote : "internal notes"
  RegistrationApplication ||--o{ ConsentRecord : records
```

## 2. Identity and access

**User** (customer): `email` (unique, stored lower-cased), `passwordHash` (Argon2id), `fullName`,
`phone`, `emailVerifiedAt`, `failedLoginCount`, `lockedUntil`, `deletedAt`.

**UserSession**: `userId`, `expiresAt`, `lastSeenAt`, `revokedAt`, `ipHash`, `userAgent`. Index `(userId, revokedAt)`.

**VerificationToken**: `userId`, `purpose` (`EMAIL_VERIFICATION | PASSWORD_RESET`), `tokenHash`
(unique, HMAC), `expiresAt`, `consumedAt`. Single use, enforced with a conditional update.

**AdminUser**: `email` (unique), `passwordHash`, `fullName`, `roleId`, `isActive`, `failedLoginCount`,
`lockedUntil`, `lastLoginAt`, `createdById`, `deletedAt`.

**AdminRole**: `key` (unique: `SUPER_ADMIN | ADMIN | REGISTRATION_OFFICER | REVIEWER | SUPPORT`), `name`, `description`, `isSystem`.

**AdminPermission**: `key` (unique, e.g. `registrations.read`, `registrations.update`,
`registrations.delete`, `registrations.transition`, `registrations.create_on_behalf`,
`registrations.export`, `documents.read`, `documents.review`, `notes.write`, `staff.manage`,
`api_keys.manage`, `services.manage`, `audit.read`, `analytics.read`).

**AdminRolePermission**: composite PK `(roleId, permissionId)`.

**AdminPermissionOverride**: `(adminUserId, permissionId)` unique, `effect` (`GRANT | DENY`).
Effective permissions = role permissions + grants − denies.

**AdminSession**: `adminUserId`, `expiresAt` (≤ 8h), `lastSeenAt`, `revokedAt`, `revokedById`, `ipHash`, `userAgent`.

**AdminLoginChallenge**: `adminUserId`, `codeHash`, `expiresAt`, `attempts`, `maxAttempts`,
`lastSentAt`, `sendCount`, `consumedAt`, `ipHash`. Index `(adminUserId, createdAt)`.

**AdminPasswordToken** (Phase 10): `adminUserId`, `tokenHash` (unique, HMAC), `expiresAt` (48 hours), `consumedAt`.
A one-time link for an invited staff member to set their password, or for a reset sent by a staff manager.
Single use, enforced with a conditional update. Table `admin_password_tokens`.

**ApiClient**: `name`, `contactEmail`, `isActive`, `createdById`, `deletedAt`.

**ApiKey**: `apiClientId`, `name`, `prefix` (unique), `secretHash`, `scopes ApiScope[]`, `ipAllowlist String[]`,
`expiresAt`, `revokedAt`, `revokedById`, `lastUsedAt`, `lastUsedIpHash`, `usageCount BigInt`, `rateLimitPerMinute`, `createdById`.

**Issued documents and registration numbers** (2026-12-15): `RegistrationDocument.source` (`APPLICANT | ISSUED`,
default `APPLICANT`) and `issuedById` mark the documents SME GEAR delivers on completion; their types come from
`src/registration-engine/issued.ts`. Withdrawing one deletes its upload, which hides it everywhere.
`RegistrationApplication.registrationNumber` holds the number the agency assigned (BN, RC, IT…), required on
completion. Migration `20261215000000_issued_documents`.

**ApiRequestLog** (2026-12-14): `apiClientId`, `apiKeyId` (null once the key is deleted), `method`, `path` (no query
string), `status`, `errorCode`, `errorFields String[]` (paths of fields that failed validation, never their values),
`requestId`, `durationMs`. One row per request made with a recognised key, successful or not, so staff can see what
a partner is doing on `/admin/api-keys/{id}`. No bodies, headers or IP addresses. Indexes `(apiClientId, createdAt)`
and `(createdAt)`. Deleted after 30 days. Table `api_request_logs`.

## 3. Catalogue

**RegistrationService**: `slug` (unique: `scuml`, `ngo-church-mosque-association`, `trademark`,
`export-license`, `nafdac`, `cac-business-name`, `cac-company`, `tin-registration`), `code` (3 letters, used in references),
`name`, `summary`, `description`, `isActive`, `displayOrder`, `currentVersion`. Pricing columns are added
later without touching the engine.

**ServiceDefinitionVersion**: `(serviceId, version)` unique, `definition Json` (an immutable snapshot of the
code definition). An application records the version it was submitted under, so later definition changes
never change how an old application is displayed. This is JSON because it is a versioned configuration
document, not relational data.

## 4. Applications

**RegistrationApplication**
- `reference` (unique, e.g. `SMG-CAC-2612-7KQ4M9`: random base32, retried on collision), `serviceId`, `definitionVersionId`.
- `status ApplicationStatus`, `version Int` (optimistic concurrency).
- Ownership: `applicantUserId?`, `apiClientId?`, `externalReference?`. Unique `(apiClientId, externalReference)`.
- Admin creation: `createdByAdminId?`, `onBehalfOfName/Email` (the applicant is a `User` or a `GuestApplicant`).
- `draftData String?` 🔒 (encrypted JSON, cleared at submission), `draftSavedAt`.
- `submittedAt`, `decidedAt`, `completedAt`, `deletedAt`.
- Indexes: `(applicantUserId, createdAt)`, `(apiClientId, createdAt)`, `(status, createdAt)`, `(serviceId, status)`.

**GuestApplicant** (applications from API clients or admins without an account): `applicationId` (unique),
`fullName`, `email`, `phone`.

**BusinessDetail** (1:1): `organizationName`, `rcNumber`, `tin` 🔒, `natureOfBusiness`,
`objectives` (aims and objectives), `functionalEmail`, `trademarkName`, `companyPhone`, `companyEmail`.

**ProposedName**: `businessDetailId`, `rank` (1..n), `name`. Unique `(businessDetailId, rank)`.

**BankAccount** (SCUML, 1:1): `bankName`, `accountName`, `accountNumber` 🔒, `accountNumberLast4`.

**Address**: `applicationId`, `kind` (`BUSINESS | OFFICE | COMPANY | FACTORY | RESIDENTIAL | CONTACT`),
`houseNumber`, `streetName`, `city`, `lga`, `state`, `country` (default `NG`), `freeform` (for services
that capture a single address line). One table replaces separate `BusinessAddress` and
`ResidentialAddress` tables: they had identical columns, and `kind` distinguishes them.

**Person** (natural persons named in an application): `applicationId`, `surname`, `firstName`, `otherName`,
`fullName` (for services that capture one name field), `gender`, `nationality`, `dateOfBirth` 🔒,
`nin` 🔒 / `ninIndex` #, `bvn` 🔒 / `bvnIndex` #, `idNumber` 🔒, `phone`, `email`, `residentialAddressId?`,
`position` (order in the form).
Unique `(applicationId, ninIndex)` enforces distinct NINs within one application.

Role tables (1:1 with `Person`, so one person can be both a director and a shareholder):
- **Trustee**: `personId` (unique), `role` (`CHAIRMAN | SECRETARY | MEMBER`). A partial unique index allows
  only one chairman and one secretary per application. Prisma cannot express it, so it is written in raw SQL in the migration.
- **Director**: `personId` (unique).
- **Shareholder**: `personId` (unique), `sharesAllotted Int` (> 0, CHECK constraint).
- **Witness**: `personId` (unique).
- Business-name proprietors and SCUML/export signatories are `Person` rows with a
  `partyRole` on the person (`PROPRIETOR | SIGNATORY`), since they carry no extra attributes.

**Product** (NAFDAC): `applicationId`, `position`, `name`, `manufacturerName`, `factoryAddressId`,
`netContent`, `batchNumber`, `directionsForUse`, `manufacturingDate`, `bestBeforeDate`,
`nafdacNumber?` (optional for first-time registration), `storageConditions`, `wasteDisposalInfo`.
CHECK `bestBeforeDate > manufacturingDate`.

**ProductIngredient**: `productId`, `position` (descending order of proportion), `name`, `proportion Decimal?`.
Unique `(productId, position)`.

**RegistrationResponse**: `applicationId`, `fieldKey`, `value` (text), `isEncrypted`. Unique
`(applicationId, fieldKey)`. Used only for service-specific scalar answers with no natural relational home
(for example confirmation checkboxes and "has a logo" flags). The drift test lists which keys may land here,
so this cannot quietly turn into a catch-all.

## 5. Documents

**Upload** (`UploadMetadata`): `cloudinaryPublicId` (unique), `resourceType` (`image | raw`),
`deliveryType` (`authenticated`), `format`, `bytes`, `sha256`, `detectedMime`, `originalFilename`
(sanitized), `status` (`STAGED | ATTACHED | DELETED | FAILED`), owner (`ownerUserId? | ownerAdminId? | ownerApiClientId?`),
`applicationId?` and `documentType?` (Phase 6: the draft and document type the file was uploaded for; it can only be
attached there), `expiresAt` (for staged uploads), `deletedAt` (set once the file is removed from storage; `DELETED`
with no `deletedAt` means removal is pending). Indexes `(status, expiresAt)` for cleanup and `(applicationId)`.

**RegistrationDocument**: `applicationId`, `documentType` (key from the service definition, e.g.
`cac_certificate`, `trustee_passport`), `personId?`, `productId?`, `uploadId` (unique), `reviewStatus`
(`PENDING | ACCEPTED | REJECTED`), `reviewNote`, `reviewedById`, `reviewedAt`, `supersededById?` (set when a
correction replaces the document; history is kept).

## 6. Workflow, audit and messaging

**RegistrationStatusHistory**: `applicationId`, `fromStatus?`, `toStatus`, `changedByUserId? | changedByAdminId? | changedByApiClientId?`,
`reason` (customer-facing), `internalNote` (admin-only), `createdAt`. Index `(applicationId, createdAt)`.

**CorrectionRequest**: `applicationId`, `requestedById`, `message` (customer-facing), `status` (`OPEN | RESOLVED | CANCELLED`), `resolvedAt`.
**CorrectionItem**: `correctionRequestId`, `kind` (`FIELD | DOCUMENT`), `target` (field path or document type), `note`.

**ApplicationNote**: `applicationId`, `authorId` (admin), `body`. Internal only; never exposed to customers.

**AuditLog** (append-only; the application's database role has no UPDATE/DELETE grant on it in production):
`actorType` (`USER | ADMIN | API_CLIENT | SYSTEM`), `actorId`, `action` (e.g. `admin.login.otp_failed`,
`registration.status_changed`), `entityType`, `entityId`, `ipHash`, `userAgent`, `requestId`,
`metadata Json` (redacted before writing), `createdAt`. Indexes: `(entityType, entityId, createdAt)`, `(actorType, actorId, createdAt)`, `(action, createdAt)`.
*AdminActivity* is the `AuditLog` filtered to `actorType = ADMIN`. It is a repository query, not a second
table, so events are never recorded twice.

**Notification** (in-app): `userId?` (a customer) or `adminId?` (a staff member), exactly one (CHECK constraint);
`applicationId?`, `type`, `title`, `body`, `readAt`, `dedupeKey?` (unique; set on notices produced by a domain event, so
handling an event twice never notifies twice). Indexes `(userId, readAt, createdAt)` and `(adminId, readAt, createdAt)`.

**Assignment** (2026-12-19). `RegistrationApplication.assignedAdminId?` (null: the unassigned queue) and `assignedAt?`.
**ApplicationAssignment** is the history: `applicationId`, `adminId?` (null: unassigned), `previousAdminId?`,
`assignedById?` (null: done by the system), `reason` (`assigned | reassigned | unassigned | staff_deactivated |
access_removed`), `note?`, `createdAt`. Append-only: a trigger refuses every update except the database clearing a
deleted staff member's id; rows go with their application. Indexes `(applicationId, createdAt)`, `(adminId, createdAt)`.

**Waiting on.** `RegistrationApplication.waitingOn` (`NONE | STAFF | CUSTOMER | AUTHORITY`) and `waitingOnSince?`, set
from the status on every change (`src/modules/events/waiting-on.ts`); the time restarts only when it becomes someone
else's move. Index `(waitingOn, waitingOnSince)`. Follow-up and SLA clocks (Phase 5) read these.

**Conversation**: one per application (`applicationId` unique), `status` (`OPEN | RESOLVED`), `priority`,
`awaiting` (`NONE | STAFF | CUSTOMER`: `STAFF` after a customer message, `CUSTOMER` after a customer-visible staff
reply, `NONE` when resolved; notes do not change it), `assignedAdminId?` (kept equal to the application's),
`lastMessageAt`, `lastCustomerMessageAt`, `lastStaffMessageAt` (customer-visible staff replies only), `resolvedAt`.
Index `(awaiting, lastCustomerMessageAt)` for the "needs reply" queue.
**ConversationMessage**: `conversationId`, `channel` (`PORTAL | WHATSAPP | EMAIL | SYSTEM`), `authorType`
(`CUSTOMER | STAFF | SYSTEM`) with `authorUserId?` / `authorAdminId?`, `visibility` (`CUSTOMER | INTERNAL`), `body`
(**encrypted**, AES-256-GCM with the row id bound in, covered by key rotation), `deliveryStatus?`, `providerMessageId?`
(unique per channel), `failureCode?`, `clientKey?` (unique per conversation: a retried send is stored once). CHECK
constraints: a customer never writes as staff or writes an internal note; an internal note is never delivered on any
channel. Index `(conversationId, createdAt, id)` for cursor pagination.
**ConversationReadState**: `conversationId`, `userId?` or `adminId?` (exactly one), `lastReadAt` (never moves back).
**MessageAttachment**: `messageId`, `uploadId` (unique). The file is an `Upload` of `documentType`
`message_attachment`, stored under `applications/{reference}/messages/`, private (signed links only). It is staged,
stored, then attached in the transaction that stores the message; a failed or duplicate send leaves it to the upload
cleanup job.

**NotificationRule**: an admin's change to an email rule: `event`, `audience` (`APPLICANT | TEAM_MAILBOX`), `channel`
(`IN_APP | EMAIL | WHATSAPP`; email only so far), `enabled`, `updatedById?`. Unique `(event, audience, channel)`. Rules
not stored use their default from `src/modules/notifications/rules.ts`.
**NotificationPreference**: a person's optional notification choice: `userId?` or `adminId?` (exactly one, CHECK),
`topic`, `channel`, `enabled`. Unique per owner, topic and channel; missing rows mean the topic's default.

**DomainEvent** (event outbox): `type` (e.g. `application.status_changed`), `eventKey` (unique per occurrence),
`applicationId?`, `actorType`, `actorId?`, `payload Json` (ids, statuses and labels only), `correlationId?` (the request
id), `status` (`PENDING | PROCESSING | DONE | FAILED | DEAD`), `attempts`, `nextAttemptAt`, `lockedAt`, `lockedBy`,
`lastError` (error class only), `processedAt`. Written in the business transaction; claimed by workers with a
conditional update like the email outbox. Handled rows are deleted after 30 days, abandoned ones after 90.

**EmailOutbox**: `template`, `toEmail`, `payload Json` (non-sensitive template variables only, validated
per template), `status` (`PENDING | SENDING | SENT | FAILED | DEAD`), `attempts`, `nextAttemptAt`,
`lockedAt`, `lockedBy`, `lastError` (sanitized), `sentAt`, `messageId`, `dedupeKey` (unique, so retried
transactions never queue an email twice). Index `(status, nextAttemptAt)`. Workers claim each row with a
conditional update on its status and attempt count, so concurrent workers never send a row twice. Sent rows
are deleted after 30 days and abandoned (`DEAD`) rows after 90. Emails carrying sign-in codes or one-time
links are sent directly and never written here.

**IdempotencyRecord**: `(scopeType, scopeId, key)` unique, `requestHash`, `state` (`IN_PROGRESS | COMPLETED`),
`responseStatus`, `responseBody Json` (the DTO already returned, so it is already redacted),
`applicationId?`, `expiresAt` (24h).

**WhatsAppContact**: a WhatsApp number: `phone` (encrypted), `phoneIndex` (keyed blind index, unique), `profileName?`
(encrypted), `userId?` (unique, set only by a verified code), `verifiedAt?`, `optedOutAt?`, `lastInboundAt?` (opens the
24-hour window). **WhatsAppLinkCode**: `userId`, `codeHash` (unique), `expiresAt`, `usedAt?`; deleted 30 days after
expiry. **WhatsAppWebhookEvent**: one signed delivery from Meta: `bodyHash` (unique, so a repeat is stored once),
`payload` (encrypted), outbox-style `status`, `attempts`, `nextAttemptAt`, `lockedAt/By`, `lastError` (code only);
deleted 30 days after processing. **WhatsAppMessage**: each message in or out: `direction`, `kind`, `contactId`,
`applicationId?`, `conversationMessageId?` (unique), `templateId?`, `purpose?`, `content?` (encrypted, only when not
already in a conversation), `uploadId?`, `providerMessageId?` (unique), `status` (outgoing only, CHECK), `failureCode`,
attempts and timestamps (`sentAt`, `deliveredAt`, `readAt`, `failedAt`), `dedupeKey` (unique), `dismissedAt?`, `linkedAt?`.
**WhatsAppTemplate**: `purpose`, `name` + `language` (unique), `category`, `status` (`DRAFT | SUBMITTED | APPROVED |
REJECTED | ACTIVE | ARCHIVED`; one `ACTIVE` per purpose, partial unique index), `body` (named variables), Meta's id,
status and rejection reason, `updatedById?`. Added by `20261222000000_whatsapp` (additive; rollback in its header).

**FollowUpTask**: `applicationId`, `kind`, `status` (`PENDING | IN_PROGRESS | WAITING_FOR_CUSTOMER |
WAITING_FOR_EXTERNAL_PARTY | OVERDUE | COMPLETED | CANCELLED`), `priority`, `reason`, `assignedAdminId?` (the owner),
`createdById?`, `sourceEventId?`, `startedAt` (unique with application and kind), `dueAt`, `nextCheckAt?`, `lockedAt?`,
`escalationLevel` (0 to 3, CHECK), `attempts`, `lastReminderAt?`, `acknowledgedAt/ById?`, `completedAt/ById?`,
`resolution?` (closed rows must have `completedAt`, CHECK). One open automatic follow-up per application and kind
(partial unique index). **FollowUpAttempt**: each reminder or notice: `channel`, `audience`, `outcome`, `level`,
`recipientAdminId?`, `dedupeKey` (unique). **Escalation**: `taskId` + `level` (unique), `reason`, `trigger`,
`recipients`, acknowledged and resolved times. **SlaPolicy**: timings per kind for all services (`serviceId` null) or
one (partial unique indexes), with CHECKs on the values. **BusinessCalendar** (one row, `default`): work days and
opening, closing and quiet minutes (CHECK). **BusinessHoliday**: `date`, `name`, `recurring` (recurring ones stored
in year 2000). **WaitingPeriod**: `applicationId`, `party` (`STAFF | CUSTOMER | AUTHORITY`), `startedAt`, `endedAt?`;
one open period per application (partial unique index). `RegistrationApplication` gains `authorityName?` and
`authorityExpectedAt?`. Added by `20261223000000_follow_ups` (additive, with a backfill of open waiting periods;
rollback in its header).

**ManagementRecipient**: `name`, `email?`, `phone?` (encrypted), `phoneIndex?` (keyed hash; unique when set),
`contactId?` (unique, the confirmed WhatsApp contact), `phoneVerifiedAt?`, `codeHash?` (unique) and `codeExpiresAt?`,
`alerts` (array of `ManagementAlertType`), `immediate`, `summary` (`NONE | DAILY | WEEKLY`), `summaryHour`,
`lastSummaryKey?`, `active`. CHECK: an email or a number; number and index together; hour 0 to 23.
**ManagementAlert**: `type`, `status` (`PENDING_APPROVAL | REJECTED | SENT | NO_RECIPIENTS`), `applicationId?`,
`reason` (at most 600 characters), `level?` (1 to 3), author, decider, decision time and note, `sentAt?`,
`recipients`, `dedupeKey` (unique). CHECK: a staff escalation leaves `PENDING_APPROVAL` only with a decision.
**JobRun**: one row per cron job (`name` PK) with last start, finish, success, error class, duration and run count.
Added by `20261224000000_management_alerts` (additive; rollback in its header).
: `key` (PK, e.g. `login:ip:<hash>`), `windowStart`, `count`. Updated with an atomic upsert and purged periodically.

## 7. Privacy (NDPA)

**ConsentRecord**: `applicationId?`, `userId?`, `purpose`, `policyVersion`, `grantedAt`, `withdrawnAt`, `ipHash`.

**DataSubjectRequest**: `userId? / email`, `type` (`ACCESS | RECTIFICATION | DELETION`), `status`,
`handledById`, `completedAt`, `notes`. Since Phase 11, customers open `DELETION` requests from their
account and staff complete or decline them (see `docs/security.md` §6). Access is self-service (a JSON
download), so `ACCESS` rows are not created; `RECTIFICATION` is reserved.

Retention (implemented): expired or revoked sessions and used tokens are deleted after 30 days,
idempotency records when they expire, idle rate-limit counters after a day, sent emails after 30 days and
failed ones after 90, API request log rows after 30 days, handled domain events after 30 days and abandoned ones after
90; encrypted answer snapshots are erased at the final decision. Conversation messages are kept with their application.

Retention (not yet automated): anonymising applications in a final state once the legal retention period
has passed (null the encrypted fields, delete the documents from Cloudinary, keep reference, service,
status history and audit entries). The period must be confirmed with the business before a job is added.

## 8. Mapping to the brief's model list

| Brief | Implemented as |
| --- | --- |
| User, AdminUser, AdminRole, AdminPermission | Same names, plus `AdminRolePermission` and `AdminPermissionOverride` |
| RegistrationService, RegistrationSection/ServiceDefinition | `RegistrationService` + `ServiceDefinitionVersion` (sections live in the versioned definition) |
| RegistrationApplication, RegistrationResponse, RegistrationDocument, RegistrationStatusHistory | Same names |
| Trustee, Director, Shareholder, Witness | Role tables over a shared `Person` |
| Product, ProductIngredient | Same names |
| BusinessAddress, ResidentialAddress | `Address` with `kind` |
| ApiKey | `ApiKey` + owning `ApiClient` |
| EmailVerificationToken/OTP | `VerificationToken` (customers) + `AdminLoginChallenge` (admin OTP) |
| AuditLog, AdminActivity | `AuditLog`; AdminActivity is a filtered view |
| Notification, EmailOutbox | Same names |
| UploadMetadata | `Upload` |
| (additional) | `UserSession`, `AdminSession`, `GuestApplicant`, `BusinessDetail`, `ProposedName`, `BankAccount`, `CorrectionRequest/Item`, `ApplicationNote`, `IdempotencyRecord`, `RateLimitBucket`, `ConsentRecord`, `DataSubjectRequest` |

`20261225000000_hardening_indexes` (communications Phase 8) adds indexes for the deliveries page (`email_outbox`
by `createdAt` and `(status, createdAt)`; `whatsapp_messages` by `(direction, createdAt)` and
`(direction, status, createdAt)`), notice lists (`notifications` by `(userId, createdAt)` and `(adminId, createdAt)`),
the closed follow-ups view (`follow_up_tasks.completedAt`), and two partial indexes: webhook deliveries still to
handle (`receivedAt WHERE status <> 'DONE'`) and locked follow-ups (`lockedAt WHERE lockedAt IS NOT NULL`). It drops
`domain_events(type, createdAt)`, which nothing reads. No data changes; rollback in its header.

`20261226000000_password_breach_flag` adds `users.passwordBreachedAt` (nullable): set at sign-in when the
customer's password appears in a known data breach, cleared when they reset it, and used only for the "please
change your password" notice. The password itself is checked in memory and never stored. Additive; rollback in
its header.

## 9. Migration practice

- `prisma migrate dev` locally. `prisma migrate deploy` in CI/CD; never `db push` against shared databases.
- Raw SQL for partial unique indexes and CHECK constraints is appended to the generated migration and covered by tests.
- CI runs `prisma validate`, applies all migrations to an empty database and runs `prisma migrate diff` against the schema to fail on drift.
- Destructive changes use expand → migrate data → contract across releases.

## 10. Implementation notes (Phase 3)

- **Tables:** 41 tables, mapped to snake_case names (`@@map`). Column names keep Prisma's camelCase.
- **Trustees** carry a denormalised `applicationId`, so two things can be enforced in the database:
  - A partial unique index allows one chairman and one secretary per application.
  - A composite foreign key `(personId, applicationId) → persons(id, applicationId)` keeps a trustee in its own person's application.
- **Raw SQL** appended to the migration, below the `Constraints Prisma cannot express` marker:
  - CHECK constraints: lower-case emails; positive share allotments; product dates in order; ingredient proportions between 0 and 100; exactly one upload owner; SHA-256 format; at least one application owner; at most one actor per status change; a consent record must have a subject.
  - Partial indexes for open OTP challenges and outbox emails that are due.
  - Triggers that reject UPDATE, DELETE and TRUNCATE on `audit_logs`, and UPDATE on `service_definition_versions`.
- **Encryption:**
  - Encrypted columns hold `v1.<keyId>.<iv>.<ciphertext>.<tag>` envelopes (AES-256-GCM).
  - Each envelope is bound to `table.column:rowId` as additional authenticated data, so a ciphertext copied into another row or column fails to decrypt.
  - Implementation: `src/lib/crypto/encryption.ts`.
- **Blind indexes:** HMAC-SHA256 over digits-only identity numbers, separated by domain (`nin`, `bvn`).
- **Seed** (`prisma/seed.ts`): permissions, system roles and the eight services, each with its current definition version.
  - It is idempotent.
  - It creates no users and no credentials.
- **Testing without a database server:** `tests/integration/db` uses PGlite (PostgreSQL compiled to WebAssembly, running in the test process). It:
  - applies every migration;
  - checks each constraint;
  - fails if `schema.prisma` and the migrations drift apart;
  - runs the real seed through Prisma's pg adapter, via `@electric-sql/pglite-socket`.

### Commands

| Command | Needs `DATABASE_URL` | Purpose |
| --- | --- | --- |
| `npm run db:validate` / `db:generate` | No | Validate the schema / generate the client (also runs on `npm install`) |
| `npm run db:migrate:dev` | Yes | Create a new migration while developing |
| `npm run db:migrate` | Yes | Apply migrations (`prisma migrate deploy`) |
| `npm run db:seed` | Yes | Load reference data |
| `npm run test:integration` | No | Migration, constraint, drift and seed tests on PGlite |

New migrations: run `prisma migrate dev --create-only`, then append any raw SQL. Once there is a second migration,
extend the drift test so it diffs from the migrations directory.
