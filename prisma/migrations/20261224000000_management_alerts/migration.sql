-- Management alert recipients, alerts (with approval of staff-written ones) and scheduled job runs. Additive only.
-- Rollback: DROP TABLE "management_alerts"; DROP TABLE "management_recipients"; DROP TABLE "job_runs"; DROP TYPE "SummaryFrequency"; DROP TYPE "ManagementAlertStatus"; DROP TYPE "ManagementAlertType";

CREATE TYPE "ManagementAlertType" AS ENUM ('NEW_APPLICATION', 'UNASSIGNED', 'ESCALATED', 'STAFF_ESCALATION', 'DELIVERY_FAILURES', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ManagementAlertStatus" AS ENUM ('PENDING_APPROVAL', 'REJECTED', 'SENT', 'NO_RECIPIENTS');

-- CreateEnum
CREATE TYPE "SummaryFrequency" AS ENUM ('NONE', 'DAILY', 'WEEKLY');

-- CreateTable
CREATE TABLE "management_recipients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "phoneIndex" TEXT,
    "contactId" TEXT,
    "phoneVerifiedAt" TIMESTAMP(3),
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "alerts" "ManagementAlertType"[],
    "immediate" BOOLEAN NOT NULL DEFAULT true,
    "summary" "SummaryFrequency" NOT NULL DEFAULT 'DAILY',
    "summaryHour" INTEGER NOT NULL DEFAULT 8,
    "lastSummaryKey" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "management_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "management_alerts" (
    "id" TEXT NOT NULL,
    "type" "ManagementAlertType" NOT NULL,
    "status" "ManagementAlertStatus" NOT NULL,
    "applicationId" TEXT,
    "reason" TEXT NOT NULL,
    "level" INTEGER,
    "createdById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "sentAt" TIMESTAMP(3),
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "management_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_runs" (
    "name" TEXT NOT NULL,
    "lastStartedAt" TIMESTAMP(3) NOT NULL,
    "lastFinishedAt" TIMESTAMP(3),
    "lastOk" BOOLEAN NOT NULL DEFAULT true,
    "lastError" TEXT,
    "durationMs" INTEGER,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_runs_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "management_recipients_contactId_key" ON "management_recipients"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "management_recipients_codeHash_key" ON "management_recipients"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "management_alerts_dedupeKey_key" ON "management_alerts"("dedupeKey");

-- CreateIndex
CREATE INDEX "management_alerts_status_createdAt_idx" ON "management_alerts"("status", "createdAt");

-- CreateIndex
CREATE INDEX "management_alerts_applicationId_idx" ON "management_alerts"("applicationId");

-- AddForeignKey
ALTER TABLE "management_recipients" ADD CONSTRAINT "management_recipients_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "whatsapp_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_recipients" ADD CONSTRAINT "management_recipients_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_alerts" ADD CONSTRAINT "management_alerts_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_alerts" ADD CONSTRAINT "management_alerts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_alerts" ADD CONSTRAINT "management_alerts_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A recipient has a channel; a pending number has its index; hours are Lagos hours.
ALTER TABLE "management_recipients" ADD CONSTRAINT "management_recipients_channel_check" CHECK (("email" IS NOT NULL OR "phone" IS NOT NULL) AND ("phone" IS NULL) = ("phoneIndex" IS NULL) AND "summaryHour" BETWEEN 0 AND 23);
-- One recipient per number.
CREATE UNIQUE INDEX "management_recipients_phoneIndex_key" ON "management_recipients"("phoneIndex") WHERE "phoneIndex" IS NOT NULL;
-- A staff-written alert leaves the queue only with a decision; escalation levels are 1 to 3.
ALTER TABLE "management_alerts" ADD CONSTRAINT "management_alerts_decision_check" CHECK (("status" = 'PENDING_APPROVAL' OR "type" <> 'STAFF_ESCALATION' OR "decidedAt" IS NOT NULL) AND ("level" IS NULL OR "level" BETWEEN 1 AND 3) AND char_length("reason") <= 600);
