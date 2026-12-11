# SME GEAR

Business registration and regulatory consultancy platform for Nigerian individuals, SMEs, companies,
NGOs, religious organizations, manufacturers and exporters.

Covers SCUML, NGO/church/mosque/association (incorporated trustees), trademark, export licence,
NAFDAC, CAC business name and CAC company registration.

## Requirements

- Node.js 24+
- PostgreSQL 14+

## Setup

```bash
npm install                  # also generates the Prisma client
cp .env.example .env.local   # fill in values; see comments in the file
npm run db:migrate           # once DATABASE_URL is set: create the tables
npm run db:seed              # roles, permissions and services (no accounts)
npm run admin:create         # first staff account (prompts for email, name, role, password)
npm run dev
```

The marketing site and all tests run without a database server (tests use in-process PGlite).

### Scheduled jobs

Call each with `Authorization: Bearer <CRON_SECRET>` (`GET` for Vercel Cron, `POST` for other schedulers):

| Path | How often | What it does |
| --- | --- | --- |
| `/api/cron/process-outbox` | every 5 minutes | Sends queued emails, retries failures |
| `/api/cron/cleanup-uploads` | hourly | Removes expired, failed and deleted files from storage |
| `/api/cron/purge-expired` | daily | Deletes old sessions, used tokens and other expired security records |

### Security

For production, follow [`docs/deployment.md`](docs/deployment.md) (section 13 covers Vercel with Neon step by step). See `docs/security.md` for the security checklist: headers and CSP, rate limits, encryption, data
rights (download and deletion requests) and retention.

In production, cap query time on the application's database role so no request can hold a
connection indefinitely:

```sql
ALTER ROLE <app_role> SET statement_timeout = '30s';
```

### Staff portal

Sign in at `/admin/login` (password, then an emailed code). The first account comes from
`npm run admin:create`; everyone after that is invited from **Staff** in the portal and sets their own
password through a one-time emailed link (valid 48 hours). What each person sees depends on their role
and overrides; see `docs/architecture.md` §6.5.

### Email (SMTP)

Only your work mailbox and its SMTP password are needed. Set these in `.env.local`:

| Variable | Example | Notes |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.gmail.com`, `smtp.office365.com`, `mail.yourdomain.com` | Your provider's SMTP server |
| `SMTP_PORT` / `SMTP_SECURE` | `587` / `false`, or `465` / `true` | 587 upgrades with STARTTLS; 465 is TLS from the start |
| `SMTP_USER` / `SMTP_PASS` | `info@yourdomain.com` / app password | Gmail and Microsoft 365 need an app password when 2-step verification is on |
| `MAIL_FROM` / `MAIL_FROM_NAME` | `info@yourdomain.com` / `SME GEAR` | The sender; usually the same mailbox as `SMTP_USER` |

Then run `npm run mail:verify` to check the connection and login, or
`npm run mail:verify -- --send you@example.com` to also send a test email.

Without SMTP settings, development emails are written to `.mail/` instead of being sent.
Production refuses to start without SMTP.

Application notifications (received, under review, action required, approved, rejected, completed,
cancelled) are queued in the database and sent right after each change. Have a scheduler call
`GET` or `POST /api/cron/process-outbox` with `Authorization: Bearer <CRON_SECRET>` every 5 minutes.
It retries failed emails with backoff and deletes old delivery records. Staff with the
`notifications.manage` permission can see delivery status and retry failed emails through
`/api/v1/admin/emails`.

### Document storage (Cloudinary)

Uploaded documents are stored privately in Cloudinary. To set it up:

1. In the Cloudinary console, open **Settings → API Keys** and copy the cloud name, API key and API secret.
2. Put them in `.env.local` as `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`.
   Optionally set `CLOUDINARY_FOLDER` (default `smegear`). These are server-only; never prefix them with `NEXT_PUBLIC_`.
3. Nothing else is needed in the console. Files are stored with `authenticated` delivery, so they have no
   public URL. The app hands out download links that are signed and expire after
   `SIGNED_URL_TTL_SECONDS` (default 300), and only after checking who is asking.

Files are kept under `<folder>/applications/<reference>/<document type>/`, or `<folder>/staging/<document type>/`
for files uploaded before an application exists. Without Cloudinary settings, development still runs,
but uploads answer 503. Production refuses to start without them.

### Scheduled cleanup

Unsubmitted uploads expire after `STAGED_UPLOAD_TTL_HOURS` (default 24). Have a scheduler call
`GET` or `POST /api/cron/cleanup-uploads` with `Authorization: Bearer <CRON_SECRET>` every hour.
On Vercel, add a cron entry for that path. Each call deletes expired, failed and pending-deletion
files from Cloudinary. It is safe to run repeatedly.

On machines with little free memory, run the tests one file at a time: `npx vitest run --maxWorkers=1`
and `npx playwright test --workers=1`.

The home page's image-sequence frames are generated from the photos with
`node scripts/build-image-sequence.mjs` (rerun it after changing those photos).

On Windows, run Vitest from a path that starts with an upper-case drive letter (`C:\...`);
a lower-case `c:\` working directory makes Vitest fail to load its config.

### API documentation

The REST API is documented at `/api/docs` (Swagger UI) and `/api/v1/openapi.json` (OpenAPI 3.1),
both generated from the code. Partners authenticate with `Authorization: Bearer <key>`; issue keys
from `POST /api/v1/admin/api-keys` as a staff member with the `api_keys.manage` permission. The full
key is shown once. Swagger UI's files are copied from `swagger-ui-dist` into `public/swagger-ui/`
by `npm run dev` and `npm run build`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm test` | Unit and integration tests (Vitest; database tests use in-process PGlite) |
| `npm run db:migrate` / `db:seed` | Apply migrations / load reference data (needs `DATABASE_URL`) |
| `npm run db:migrate:dev` | Create a migration while developing |
| `npm run admin:create` | Create a staff account (there are no default credentials) |
| `npm run mail:verify` | Check the SMTP settings (add `-- --send you@example.com` for a test email) |
| `npm run vercel-build` | Vercel build command: migrations, reference data, query timeout and first super admin (production builds only), then `next build` |
| `npm run keys:generate` | Print a fresh set of secrets and keys in `.env` format (nothing is written to disk) |
| `npm run crypto:rotate` | Re-encrypt stored data after changing `ENCRYPTION_KEY` (`-- --dry-run` to preview, `-- --blind-index` after changing `BLIND_INDEX_KEY`) |
| `npm run test:e2e` | End-to-end tests (Playwright; builds, then starts the app with an in-memory database and mail catcher) |

## Documentation

- [Architecture](docs/architecture.md): stack, structure, authentication, API, registration engine, roadmap
- [Database](docs/database.md): entity design and migration practice
- [API guide](docs/api.md): authentication, API keys and scopes, errors, pagination, idempotency, partner integration
- [Security checklist](docs/security.md): each security requirement, its implementation and its test
- [Deployment guide](docs/deployment.md): hosting, configuration, first deployment, admin bootstrap, scheduled jobs, backups, secret rotation, go-live checklist
