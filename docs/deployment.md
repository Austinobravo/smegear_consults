# Deployment guide

How to run SME GEAR in production: hosting, configuration, the first deployment, routine releases,
scheduled jobs, backups, secret rotation and the checks to make before going live.

Related: [security checklist](security.md) · [API guide](api.md) · [architecture](architecture.md) ·
[database](database.md)

## 1. What production needs

| Component | Requirement |
| --- | --- |
| Runtime | Node.js 24 or later. The app is a standard Next.js server (`npm run build`, then `npm start`) |
| Database | PostgreSQL 14 or later, reachable over TLS, with automated backups (section 8) |
| Email | An SMTP mailbox (your domain's mail host, Microsoft 365, Gmail Workspace…) |
| Documents | A Cloudinary account; files are stored privately with `authenticated` delivery |
| Scheduler | Something that calls three HTTPS endpoints on a timer (section 6) |
| TLS | HTTPS on the public domain. HSTS is sent on every response, so serve HTTPS only |

Production **refuses to start** when anything required is missing or unsafe: missing secrets, missing
SMTP or Cloudinary settings, identical keys, or an `APP_BASE_URL` that is not `https://`. The error names
the variable and the rule, never the value, and the process exits with status 1 so your host shows a failed
deployment instead of a server that fails every request.

## 2. Choosing a host

Two set-ups are documented. Both run the same build.

**A. A Node server (VM or app platform).** Recommended when you want the full 8 MB upload limit and
simple scheduling. Any Linux host with Node 24 works.

**B. Vercel with Neon.** Works with a few adjustments: a 4 MB upload limit, pooled database connections
and an external scheduler for frequent jobs. Section 13 walks through it step by step.

## 3. Configuration

Copy every variable from [`.env.example`](../.env.example) into your host's environment settings (never
into a committed file). Generate each key and secret separately:

```bash
npm run keys:generate   # prints a complete, fresh set in .env format (works on Windows, no OpenSSL needed)
```

Or one at a time: `openssl rand -base64 32` for the four 32-byte keys (`ENCRYPTION_KEY`, `BLIND_INDEX_KEY`,
`TOKEN_PEPPER`, `API_KEY_PEPPER`, which must all differ), and `openssl rand -base64 48` for `AUTH_SECRET`,
`ADMIN_AUTH_SECRET` and `CRON_SECRET` (the two auth secrets must differ).

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` (most hosts set it for you) |
| `APP_BASE_URL` | `https://your-domain`, no trailing slash. Links in emails and cookie security depend on it |
| `DATABASE_URL` | `postgresql://…?sslmode=require` for a dedicated application role (not a superuser) |
| `DATABASE_POOL_MAX` | `10` on a server; `1` to `3` on serverless |
| `ENCRYPTION_KEY_ID` | A short label such as `k1`; change it each time you rotate `ENCRYPTION_KEY` |
| `SMTP_*`, `MAIL_FROM` | See the [README's email section](../README.md#email-smtp); check with `npm run mail:verify` |
| `CLOUDINARY_*` | See the [README's Cloudinary section](../README.md#document-storage-cloudinary) |
| `LOG_LEVEL` | `info` (use `debug` only briefly; logs stay free of personal data either way) |
| `PASSWORD_BREACH_CHECK` | Leave unset (on). Checks new passwords and sign-ins against Have I Been Pwned's free Pwned Passwords service (only a 5-character hash prefix is sent; no key or cost). The server must be able to reach `https://api.pwnedpasswords.com`; if it can't, passwords are allowed and a warning is logged |

Rules:

- Never prefix a server setting with `NEXT_PUBLIC_`; that would publish it to every browser. The app
  reads no `NEXT_PUBLIC_` variables.
- Store the four 32-byte keys in a password manager or secret store **separately from database
  backups**. Losing `ENCRYPTION_KEY` makes the encrypted fields (NIN, BVN, TIN, account numbers, dates of
  birth, application answers) unreadable; nothing can recover them.
- Use different secrets in every environment (staging must not share production keys).

## 4. First deployment

Run these in order. Commands that need the database read `DATABASE_URL` from the environment (or from
`.env.local` on the machine you run them on).

1. **Create the database and role.**

   ```sql
   CREATE ROLE smegear_app LOGIN PASSWORD '<generated>';
   CREATE DATABASE smegear OWNER smegear_app;
   ALTER ROLE smegear_app SET statement_timeout = '30s';
   ```

   The statement timeout stops any one query from holding a connection indefinitely.

2. **Apply migrations:** `npm run db:migrate` (`prisma migrate deploy`; applies only committed migrations,
   never creates new ones). Check with `npm run db:status`.

3. **Load reference data:** `npm run db:seed`. This creates the roles, permissions and the eight services.
   It creates **no accounts** and is safe to rerun after every release.

4. **Build and start:** `npm ci && npm run build && npm start` (or push to your platform, which runs the
   same). Confirm `GET https://your-domain/api/v1/health` answers `{"status":"ok","database":"ok"}`.

5. **Create the first staff account** (see section 5).

6. **Schedule the jobs** (section 6) and **run the go-live checks** (section 10).

## 5. Secure admin bootstrap

There are no default credentials. On Vercel, the build creates the first super admin from just an email
address and name, and emails them a link to choose their own password (section 13.6). Anywhere else, use
the interactive command:

```bash
npm run admin:create
```

- Run it from a trusted machine with the production environment loaded only for that shell session
  (for example on the server itself), never from a shared or CI machine.
- It asks for email, name and role, and reads the password **without echoing it**. The password is never a
  command-line argument or environment variable, so it does not reach shell history or process lists.
- The password must be at least 10 characters and is stored as an Argon2id hash. Nothing is logged except
  the new account's email and id.
- Every staff sign-in then requires a code emailed to that address, so check that email works first
  (`npm run mail:verify -- --send you@your-domain`).
- Invite everyone else from **Staff** in the portal. Each person sets their own password through a
  one-time link that expires after 48 hours. Give each person the narrowest role that fits.

## 6. Scheduled jobs

Each endpoint requires `Authorization: Bearer <CRON_SECRET>` and accepts `GET` or `POST`. All are safe to
run repeatedly or late.

| Path | Interval | Purpose |
| --- | --- | --- |
| `/api/cron/process-outbox` | every 5 minutes | Sends queued emails and retries failures with backoff |
| `/api/cron/cleanup-uploads` | hourly | Deletes expired, failed and removed files from Cloudinary |
| `/api/cron/purge-expired` | daily | Deletes sessions, codes and links more than 30 days past expiry, delivered emails, handled events and WhatsApp webhooks past retention, old notices, and old WhatsApp message contents |

`process-outbox` also processes stored WhatsApp webhooks, sends queued WhatsApp messages, runs follow-ups (reminders and escalations) and management alerts and summaries. Follow-ups need no extra job, but they are only as punctual as this one: keep it at every 5 minutes.

Each cron route declares `maxDuration = 60` (allowed on every Vercel plan). `process-outbox` starts no new work after 35 seconds and leaves the rest for the next run; each of its stages fails on its own (logged as `cron.stage_failed`, and the run shows as failed on the operations page's Health tab) without stopping the others. If the Health tab shows a job as late or "did not finish", check the scheduler first.

Holidays: `npm run db:seed` adds the fixed Nigerian public holidays once; Good Friday and Easter Monday are computed. Add Eid, Maulud and any moved or declared days in `/admin/settings/follow-ups` when the government announces them.

On a Linux server, crontab works:

```cron
*/5 * * * *  curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-domain/api/cron/process-outbox
0 * * * *    curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-domain/api/cron/cleanup-uploads
30 2 * * *   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-domain/api/cron/purge-expired
```

On Vercel, add the same paths to `vercel.json` under `crons`, within your plan's limits. Emails are also
sent immediately after each change, so a late outbox run delays only retries.

## 7. Releases

1. CI must be green on the branch (section 9).
2. **Back up the database** (or confirm the latest automatic backup) before applying migrations.
3. `npm run db:migrate`, then `npm run db:seed` (picks up new permissions or services).
4. Deploy the new build. Migrations are written to be additive, so the previous build keeps working against
   the migrated database during the switch.
5. Check `/api/v1/health` and sign in to the staff portal.

**Rolling back:** redeploy the previous build. Do not roll back a migration by hand; if a schema change must
be undone, write a new migration that reverses it, test it, and deploy it like any other.

## 8. Backups and recovery

| What | How | Notes |
| --- | --- | --- |
| Database | Your provider's automated backups with point-in-time recovery (7 days or more), or a nightly `pg_dump --format=custom` to separate, encrypted storage | Holds everything except file contents. Encrypted fields stay encrypted in backups |
| Encryption keys and secrets | Password manager or secret store, with at least two people able to reach it | A database backup is useless without `ENCRYPTION_KEY` (and any keys in `ENCRYPTION_KEYS_PREVIOUS`) |
| Documents | Cloudinary stores the files. Enable Cloudinary's backup option if your plan includes it | The database stores each file's id, size and SHA-256, so a restored file can be checked |

**Recovery drill** (do it once before launch, then twice a year):

1. Restore the latest backup to a new, empty database.
2. Start a staging copy of the app against it, using the production keys from the secret store.
3. Sign in as staff, open an application with identity numbers and confirm they decrypt, and download a
   document.
4. Note how long it took and update this guide.

If the database is lost: restore it, point `DATABASE_URL` at it, run `npm run db:migrate` (no-op when
current), and redeploy. Emails queued after the backup point are lost; customers keep their tracking links.

## 9. Continuous integration

`.github/workflows/ci.yml` runs on every push to `main`/`master` and every pull request:

| Job | Steps |
| --- | --- |
| Lint, typecheck, test, build | `npm ci` → `npm audit --omit=dev --audit-level=high` → Prisma schema validation → ESLint → typecheck → unit tests → integration tests (apply every migration to an in-process PostgreSQL, check for drift between migrations and schema, run the real seed) → production build |
| End-to-end | Builds the app and runs the Playwright suite on desktop and mobile Chromium, with random throwaway secrets, an in-memory database and a local mail catcher. The HTML report is uploaded when it fails |

CI needs **no secrets**: no step contacts a real database, mailbox or Cloudinary account. Dependabot
(`.github/dependabot.yml`) opens weekly pull requests for npm packages and GitHub Actions.

Protect the main branch so pull requests need both jobs to pass.

## 10. Go-live checklist

- [ ] HTTPS works on the domain, and `http://` redirects to it.
- [ ] `/api/v1/health` reports `ok`.
- [ ] Response headers include `Content-Security-Policy`, `Strict-Transport-Security` and
      `X-Frame-Options: DENY` (`curl -I https://your-domain`).
- [ ] `npm run mail:verify -- --send you@your-domain` delivers, and the message isn't marked as spam (set up
      SPF, DKIM and DMARC for the sending domain).
- [ ] A test upload succeeds, and its download link stops working after `SIGNED_URL_TTL_SECONDS`.
- [ ] The first staff account can sign in with the emailed code; no other accounts exist.
- [ ] All three scheduled jobs return 200 when called with the secret, and 401 without it.
- [ ] Database backups are on, and a restore has been tried (section 8).
- [ ] Keys are stored in the secret store, separately from the backups.
- [ ] The database role has `statement_timeout` set and is not a superuser.
- [ ] The privacy notice at `/privacy` names the right contact, and someone is assigned to handle deletion
      requests (staff with `privacy.manage`; reply within 30 days).

## 11. Rotating secrets

Rotate a secret straight away if it may have leaked, and otherwise on a schedule you choose (yearly is
reasonable). Change one at a time, and keep the old value until the rotation is finished.

| Secret | Effect of changing it | Procedure |
| --- | --- | --- |
| `ENCRYPTION_KEY` | None, if done as described | 1. Generate a new key. 2. Set `ENCRYPTION_KEYS_PREVIOUS=<old id>:<old key>` (comma-separate if several), `ENCRYPTION_KEY=<new>`, `ENCRYPTION_KEY_ID=<new id>`, and deploy. New writes use the new key; old values still decrypt. 3. Run `npm run crypto:rotate -- --dry-run`, then `npm run crypto:rotate`. 4. When it reports nothing left under an old key, remove the old key from `ENCRYPTION_KEYS_PREVIOUS` and deploy |
| `BLIND_INDEX_KEY` | Duplicate NIN/BVN detection misses matches until the rebuild finishes | Deploy the new key, then run `npm run crypto:rotate -- --blind-index` straight away |
| `AUTH_SECRET` / `ADMIN_AUTH_SECRET` | Signs every customer (or every staff member) out | Deploy the new value; people sign in again |
| `TOKEN_PEPPER` | Outstanding sign-in codes, email-verification, password-reset and password-setup links stop working | Rotate at a quiet time; people request a new code or link |
| `API_KEY_PEPPER` | **Every API key stops working** | Avoid unless it leaked. To replace one partner's key, revoke it and issue a new one from the staff portal instead |
| `CRON_SECRET` | Scheduled calls fail until the scheduler is updated | Update the scheduler and the app together |
| `SMTP_PASS` | Emails queue until fixed; the outbox retries | Change the password at the mail host, update the setting, deploy, run `npm run mail:verify` |
| `CLOUDINARY_API_KEY` / `_SECRET` | None, if a second key is used | Create a second key in Cloudinary, switch to it and deploy, then delete the old key |
| Database password | Brief connection errors during the switch | `ALTER ROLE smegear_app PASSWORD '<new>'`, update `DATABASE_URL` and deploy straight away |

`npm run crypto:rotate` prints counts and row ids only, never data. It changes a value only if nobody has
edited it since it was read, and it exits with status 1 if any value cannot be decrypted with the
configured keys (usually a key missing from `ENCRYPTION_KEYS_PREVIOUS`).

## 12. Monitoring

- **Health:** poll `/api/v1/health` every minute from an uptime monitor; it returns 503 when the database
  is unreachable.
- **Logs:** server logs are JSON lines (`level`, `time`, `event`, plus ids and counts). Fields that could hold
  personal data or secrets are redacted before writing. Useful alerts: `api.unhandled_error`,
  `outbox.attempt_failed` with `gaveUp: true`, and `mail.delivery_failed`.
- **Email delivery:** staff with `notifications.manage` can see failed emails and retry them.
- **Audit:** sign-ins, staff actions, API keys being issued or revoked, and data-rights requests are recorded in the audit log
  (staff portal → Audit log).

## 13. Vercel and Neon, step by step

> **Read this first: plan.** Vercel's fair-use rules limit the **Hobby** plan to personal,
> non-commercial use; commercial use needs **Pro**. SME GEAR serves paying customers, so use Hobby for a
> private trial (you and your staff testing with sample data), and move to Pro before real customers use
> it. Everything below works on both plans; section 13.8 lists what changes on Pro.

### 13.1 Before you start

- The code in a **private** GitHub repository (Vercel deploys from it).
- A Cloudinary account and an SMTP mailbox (sections 3, and the README).
- On your computer: this project, `npm install` done, and Node 24.

### 13.2 Create the Vercel project

1. In Vercel: **Add New → Project**, import the repository, and leave Root Directory as `./`. The
   repository's `vercel.json` sets the framework to **Next.js** and the build command to
   `npm run vercel-build` (which prepares the database, then builds; see 13.5), so the dashboard's build
   settings don't matter. Under **Settings → Build and Deployment**, leave **Output Directory** unset.
   If the site shows Vercel's plain "404: NOT_FOUND" page, the Framework Preset or Output Directory has been
   changed there: set the preset to Next.js, clear the output directory, and redeploy.
2. **Settings → Build and Deployment → Node.js Version:** 24.x.
3. The repository's `vercel.json` pins functions to **Frankfurt (`fra1`)**, the region with the lowest
   latency to Nigeria among common choices, and registers the two daily cron jobs. Keep the database in
   the same region (next step): every page makes several database queries, and a database on another
   continent adds roughly 0.1 s to each one.
4. Don't worry if the first deployment's pages show errors: the app refuses to run until its settings
   are in place (13.4).

### 13.3 Create the Neon database

1. In the project: **Storage → Create Database → Neon**. Choose region **AWS Europe Central 1
   (Frankfurt)** to match `fra1`, and connect it to the project for the **Production** environment.
2. Neon adds these variables to the project: `DATABASE_URL` (pooled, which the app uses) and
   `DATABASE_URL_UNPOOLED` (direct, which migrations use), plus several `PG*` variables the app ignores.
3. Nothing to run by hand: each Production build applies migrations and sets a 30-second limit on any
   single query (`statement_timeout`), so one runaway query can't tie up a connection (13.5).

**Neon's free plan:** check its current limits on Neon's pricing page. At the time of writing they
include about 0.5 to 1 GB of storage, a database that sleeps after about 5 minutes without traffic (the
first request after that waits roughly a second while it wakes; the app allows 10 seconds), and a short
restore window measured in hours. For real customer data, upgrade Neon or take your own nightly backup
(section 8).

### 13.4 Add the settings

On your computer, run `npm run keys:generate` and keep the output in your password manager. Then in
Vercel: **Settings → Environment Variables**, environment **Production**, add each line below. Tick
**Sensitive** for every secret.

| Variable | Value |
| --- | --- |
| `AUTH_SECRET`, `ADMIN_AUTH_SECRET`, `CRON_SECRET`, `ENCRYPTION_KEY`, `ENCRYPTION_KEY_ID`, `BLIND_INDEX_KEY`, `TOKEN_PEPPER`, `API_KEY_PEPPER` | From `npm run keys:generate` |
| `APP_BASE_URL` | `https://<project>.vercel.app` for now; your own domain later (13.7) |
| `DATABASE_POOL_MAX` | `3` |
| `UPLOAD_MAX_FILE_BYTES` | `4194304` (4 MB). Vercel rejects request bodies over 4.5 MB |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `MAIL_FROM_NAME` | Your mailbox (README, Email) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | From Cloudinary (README) |
| `LOG_LEVEL` | `info` |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME` | Your own work email and name, for the first super admin (13.6). Remove them once you have signed in |

Leave `DATABASE_URL` and `DATABASE_URL_UNPOOLED` as Neon set them. Don't set `NODE_ENV`; Vercel does.

**Preview deployments** (every branch and pull request) get no settings this way, so they refuse to start.
That is deliberate: a preview must never reach the production database or keys. When you want working
previews, give the Preview environment its own Neon branch and its own `npm run keys:generate` output.

### 13.5 What the build command does

`npm run vercel-build` runs `scripts/deploy-db.ts`, then `next build`. On every **Production** build it:

1. applies new migrations (`prisma migrate deploy`, over Neon's direct connection);
2. syncs roles, permissions and the eight services (creates no accounts);
3. sets `statement_timeout = 30s` on the database user (set `DB_STATEMENT_TIMEOUT` to change it, or `off`);
4. creates the first super admin if `BOOTSTRAP_ADMIN_EMAIL` is set (13.6).

Every step is safe to repeat, and any failure stops the build, so a deployment never goes live against a
database it can't use. **Preview builds skip these steps** (the log says so), so a branch can never change
the production database. If you give previews their own Neon branch, set `DEPLOY_DB_ON_PREVIEW=1` for the
Preview environment.

To run the same steps from your own computer instead (for example to check a migration first), point one
PowerShell session at Neon and run them by hand:

```powershell
$env:DATABASE_URL_UNPOOLED = "postgresql://...direct string..."
$env:DATABASE_URL = "postgresql://...pooled string..."
npm run db:status      # check the host printed is your Neon host (ep-...neon.tech), not localhost
npm run db:migrate
npm run db:seed
```

### 13.6 First deployment and first super admin

1. Make sure `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_NAME` are set (13.4), then **Deployments →
   Redeploy**.
2. In the build log, the database step should end with:
   `First super admin (y***@yourdomain.com): Created. A link to choose the password has been emailed`.
   The build fails if that email can't be sent; fix the SMTP settings and redeploy, and a fresh link is sent.
3. Open the email, follow the link within 48 hours and choose your password. Nobody else ever knows it, and
   it is never stored in settings or logs.
4. Sign in at `/admin/login` (password, then the emailed code). You now have full access. Invite other staff
   from **Staff**, choose each person's role, and grant or remove individual permissions there.
5. Remove `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_NAME` from Vercel. Leaving them is harmless (later
   builds see the account is set up and do nothing, and never create a second super admin), but there's no
   reason to keep them.
6. Open `https://<project>.vercel.app/api/v1/health`; it should report `"status":"ok","database":"ok"`.
   If pages show errors, open **Logs**: a line starting `[env]` names the missing or invalid setting.

If the link expires before you use it, just redeploy: a new one is sent as long as you haven't set a
password yet. (`npm run admin:create` from your own computer, section 5, still works as an alternative.)

### 13.7 Scheduled jobs on Hobby

Hobby runs cron jobs at most **once a day**, at an imprecise time within the hour. `vercel.json` registers
the two daily jobs (expired-record purge, and upload cleanup as a fallback). Vercel sends the
`CRON_SECRET` automatically.

The email outbox should run every 5 minutes. Emails are sent immediately after each change, so the
outbox only retries failures, but retries matter. Use a free external scheduler such as
[cron-job.org](https://cron-job.org):

| Job | URL | Schedule | Request |
| --- | --- | --- | --- |
| Email outbox | `https://<domain>/api/cron/process-outbox` | every 5 minutes | `POST`, header `Authorization: Bearer <CRON_SECRET>` |
| Upload cleanup | `https://<domain>/api/cron/cleanup-uploads` | hourly | the same |

Use the exact address in `APP_BASE_URL` (for example `https://www.smegear.com`), not one that redirects to
it: many schedulers drop the `Authorization` header when they follow a redirect, and the job then fails
with `401`.

The scheduler stores your `CRON_SECRET`. That secret can only trigger these idempotent jobs, but if you
stop using the service, rotate it (section 11).

### 13.7a WhatsApp (optional)

WhatsApp stays off until `WHATSAPP_ENABLED=true`. Cost: Meta charges per template message outside the 24-hour
window; replies inside the window are free. Check Meta's current pricing for Nigeria before going live. Nothing else is paid.

1. In [Meta for Developers](https://developers.facebook.com), create a Business app with the WhatsApp product, connected
   to a verified Meta Business account, and add the business phone number.
2. Create a System User with `whatsapp_business_messaging` and `whatsapp_business_management` and generate a
   permanent token. Never use the 24-hour test token in production.
3. Set in Vercel (Production only, never `NEXT_PUBLIC_`): `WHATSAPP_ENABLED=true`, `WHATSAPP_MODE=live`,
   `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_APP_SECRET` (App
   settings → Basic), `WHATSAPP_VERIFY_TOKEN` (any random string of 16+ characters, e.g. `openssl rand -hex 24`) and
   `WHATSAPP_BUSINESS_NUMBER` (E.164, e.g. `+2348012345678`). Redeploy.
4. In the app's WhatsApp → Configuration, set the callback URL to `https://<domain>/api/webhooks/whatsapp` with the
   same verify token, and subscribe to the `messages` field. Then press "Switch on incoming messages" in
   `/admin/settings/whatsapp`: it subscribes the app to the WhatsApp Business Account. With a number added by hand,
   Meta verifies the webhook without this but sends no messages. The access token needs the
   `whatsapp_business_management` permission.
5. In `/admin/settings/whatsapp`, check that it says ready, submit the draft templates (from `npm run db:seed`), then
   "Sync with Meta" after approval (usually minutes to a day). Send a test message to your own number.
6. Connect your own customer account from `/account/notifications` and reply to yourself from a conversation.

The cron-job.org `process-outbox` job already covers WhatsApp retries. To rotate the access token or app secret,
replace the variable and redeploy; codes and connected numbers are unaffected.

**Management alerts.** After `npm run db:seed`, submit the two management templates (`smegear_management_alert`,
`smegear_management_summary`) with the others. Then, as a super admin, add recipients on
`/admin/settings/management`; each number is confirmed by sending the code shown from that phone. Until WhatsApp is
ready, alerts and summaries go by email only. Summaries and the delivery check run inside `process-outbox`; no new
job is needed. The operations page's Health tab shows when each cron job last ran and flags one that is late or failing.

### 13.8 Your own domain, and moving to Pro

- **Domain:** **Settings → Domains**, add `yourdomain.com` and follow the DNS instructions. Then set
  `APP_BASE_URL=https://yourdomain.com`, redeploy, and update the scheduler URLs. Set up SPF, DKIM and DMARC
  for the email domain (ask your mail provider for the records).
- **On Pro:** change the crons in `vercel.json` to `*/5 * * * *` for `/api/cron/process-outbox` and
  `0 * * * *` for `/api/cron/cleanup-uploads`, and stop the external scheduler. Consider Neon's paid plan for
  longer point-in-time restore.

### 13.9 Releasing changes

1. Push to a branch; CI must pass.
2. Merge to `main`; Vercel builds it, applying any new migration before the new version goes live
   (13.5).
3. Watch the build log for the database step. If anything goes wrong, **Deployments → previous deployment →
   Promote** rolls back instantly. Migrations are additive, so the previous build still works.

## 14. Staging, for partner acceptance tests

A second, permanent copy of the site at `https://staging.smegear.com`, with its own database, keys and
files. Partners test their integration there, and your staff move test applications through review,
corrections and completion, without touching real customers. It costs nothing extra on Hobby and Neon's
free plan.

**Never copy production data into staging.** Production holds real people's identity numbers. Staging
starts empty and only ever holds made-up test data.

### 14.1 A `staging` branch

```bash
git checkout -b staging
git push -u origin staging
```

Vercel deploys every push to `staging` as a Preview deployment. To release something to staging, merge
`main` into `staging` and push.

### 14.2 An empty database

In the Neon console, open the same project, then **Databases → New database**: name it
`smegear_staging`, owner the same role. Open **Connect**, choose that database, and copy two connection
strings: the **pooled** one and, with pooling switched off, the **direct** one. Both must end in
`/smegear_staging?sslmode=require`.

Don't use a Neon *branch* of production for this: a branch is a copy of production, real data included.

### 14.3 Its own settings

Run `npm run keys:generate` again and keep this second set separate from production's. In Vercel:
**Settings → Environment Variables**, environment **Preview**, and pick the **staging** branch ("Preview
(staging)"), so these values apply to that branch only. Add:

| Variable | Value |
| --- | --- |
| The eight keys | The new `npm run keys:generate` output. Never reuse production's |
| `APP_ENVIRONMENT` | `staging`: every page shows a staging banner, every email subject starts with `[Staging]`, and search engines are told not to index it |
| `APP_BASE_URL` | `https://staging.smegear.com` |
| `DEPLOY_DB_ON_PREVIEW` | `1`, so staging builds apply migrations and the seed to the staging database |
| `DATABASE_URL` | The pooled `smegear_staging` string |
| `DATABASE_URL_UNPOOLED` | The direct `smegear_staging` string |
| `DATABASE_POOL_MAX` | `3` |
| `CLOUDINARY_FOLDER` | `smegear-staging`, so test files never mix with real ones |
| `CLOUDINARY_*`, `SMTP_*`, `MAIL_FROM`, `MAIL_FROM_NAME`, `UPLOAD_MAX_FILE_BYTES`, `LOG_LEVEL` | Same as production |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME` | Your work email, for staging's first super admin |

Check that nothing from the Neon integration is also set for Preview: if the integration added its own
`DATABASE_URL` to Preview, remove it there, so only the branch-specific values above apply. After the first
staging build, the migration step of its build log must name `PostgreSQL database "smegear_staging"`; if
it names any other database, stop and fix the variables before going further.

### 14.4 The address

**Settings → Domains → Add** `staging.smegear.com`, and in its settings connect it to the **Preview**
environment and the **staging** Git branch. Vercel shows a DNS record (a CNAME for `staging`); add it where
your DNS is managed, the same place as the email records. It doesn't affect the website or email.

### 14.5 First deployment

Push to `staging` (or **Deployments → Redeploy** the latest staging build). The build log shows the
migrations, the seed and the super admin step, exactly as for production (13.5). Open the set-password
email, which starts with `[Staging]`, and sign in at `https://staging.smegear.com/admin/login`. Invite the
staff who will take part in the test.

Scheduled jobs only run for production on Vercel, so staging's expired files and old emails are not
cleaned up automatically. That doesn't matter for test data; you can run a job by hand with the staging
`CRON_SECRET` if you want to:

```bash
curl -H "Authorization: Bearer <staging CRON_SECRET>" https://staging.smegear.com/api/cron/purge-expired
```

### 14.6 The partner's test key

In the staging portal, **API keys → Issue a key** for the partner, with the scopes they will have in
production and their test servers' IP addresses. Send them, over a secure channel:

- The key (shown once; it only works on staging).
- Base URL `https://staging.smegear.com/api/v1`, and the reference at `https://staging.smegear.com/api/docs`.
- A reminder to use made-up people only: invented names, their own test mailbox as the applicant email, and
  dummy identity numbers. Every email staging sends really is delivered.

Their calls appear on the partner's page in **API keys → Activity, files and applications**, with the reason
for every failure.

### 14.7 The acceptance run

| Step | Who | What | They should see |
| --- | --- | --- | --- |
| 1 | Partner | Uploads the documents (`POST /uploads`), then `POST /registrations` with `submit: true` and an `Idempotency-Key` | `201`, status `SUBMITTED`. Retrying with the same key returns the same application |
| 2 | Staff | Opens it (Applications, channel API partner), moves it to **Under review**, then **Action required**, ticking one document and one answer to correct | Partner: status `ACTION_REQUIRED`; `GET /registrations/{id}` lists the correction request |
| 3 | Partner | `GET /registrations/{id}/draft`, uploads a new file with `POST /registrations/{id}/documents`, `PUT …/draft`, `POST …/submit` with the current `version` | Status `RESUBMITTED` |
| 4 | Staff | **Under review → Approved**. Under **Issued documents**, attaches a test **CAC certificate** and **Status report** (any PDF marked "TEST") | Partner: status `APPROVED` |
| 5 | Staff | **Completed**, entering a test BN number such as `BN0000001` | Applicant email `[Staging] … Completed` with the number |
| 6 | Partner | `GET /registrations/{id}`, then `GET /registrations/{id}/documents?source=issued`, then each `downloadUrl` | `registrationNumber` set; two documents, `documentType` `cac_certificate` and `status_report`, `source` `issued`; downloads work |

Afterwards, compare notes using the request ids from the partner's activity page.

