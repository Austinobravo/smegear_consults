-- Follow-ups, SLA policies, escalations, the business calendar and waiting clocks. Additive only.
-- Rollback: DROP TABLE "follow_up_attempts"; DROP TABLE "escalations"; DROP TABLE "follow_up_tasks"; DROP TABLE "sla_policies"; DROP TABLE "business_calendars"; DROP TABLE "business_holidays"; DROP TABLE "waiting_periods"; ALTER TABLE "registration_applications" DROP COLUMN "authorityName", DROP COLUMN "authorityExpectedAt"; DROP TYPE "FollowUpAudience"; DROP TYPE "FollowUpChannel"; DROP TYPE "FollowUpStatus"; DROP TYPE "FollowUpKind";

-- CreateEnum
CREATE TYPE "FollowUpKind" AS ENUM ('UNASSIGNED', 'REVIEW_PENDING', 'UNANSWERED_MESSAGE', 'APPLICATION_IDLE', 'CUSTOMER_ACTION', 'CUSTOMER_REPLY', 'DRAFT_INACTIVE', 'AUTHORITY_CHECK', 'MANUAL');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_EXTERNAL_PARTY', 'OVERDUE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FollowUpChannel" AS ENUM ('IN_APP', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "FollowUpAudience" AS ENUM ('CUSTOMER', 'STAFF', 'MANAGEMENT');

-- AlterTable
ALTER TABLE "registration_applications" ADD COLUMN     "authorityExpectedAt" TIMESTAMP(3),
ADD COLUMN     "authorityName" TEXT;

-- CreateTable
CREATE TABLE "follow_up_tasks" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" "FollowUpKind" NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "priority" "ConversationPriority" NOT NULL DEFAULT 'NORMAL',
    "reason" TEXT NOT NULL,
    "assignedAdminId" TEXT,
    "createdById" TEXT,
    "sourceEventId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "nextCheckAt" TIMESTAMP(3),
    "escalationLevel" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastReminderAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "follow_up_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_up_attempts" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "channel" "FollowUpChannel" NOT NULL,
    "audience" "FollowUpAudience" NOT NULL,
    "recipientAdminId" TEXT,
    "outcome" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "escalations" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_policies" (
    "id" TEXT NOT NULL,
    "kind" "FollowUpKind" NOT NULL,
    "serviceId" TEXT,
    "enabled" BOOLEAN NOT NULL,
    "firstAfterMinutes" INTEGER NOT NULL,
    "repeatAfterMinutes" INTEGER,
    "maxReminders" INTEGER NOT NULL,
    "escalateAfterMinutes" INTEGER,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sla_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_calendars" (
    "id" TEXT NOT NULL,
    "workDays" INTEGER[],
    "openMinute" INTEGER NOT NULL,
    "closeMinute" INTEGER NOT NULL,
    "quietStartMinute" INTEGER NOT NULL,
    "quietEndMinute" INTEGER NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_holidays" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waiting_periods" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "party" "WaitingOn" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "waiting_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "follow_up_tasks_nextCheckAt_idx" ON "follow_up_tasks"("nextCheckAt");

-- CreateIndex
CREATE INDEX "follow_up_tasks_assignedAdminId_status_dueAt_idx" ON "follow_up_tasks"("assignedAdminId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "follow_up_tasks_status_dueAt_idx" ON "follow_up_tasks"("status", "dueAt");

-- CreateIndex
CREATE INDEX "follow_up_tasks_applicationId_status_idx" ON "follow_up_tasks"("applicationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_tasks_applicationId_kind_startedAt_key" ON "follow_up_tasks"("applicationId", "kind", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_attempts_dedupeKey_key" ON "follow_up_attempts"("dedupeKey");

-- CreateIndex
CREATE INDEX "follow_up_attempts_taskId_createdAt_idx" ON "follow_up_attempts"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "escalations_level_acknowledgedAt_resolvedAt_idx" ON "escalations"("level", "acknowledgedAt", "resolvedAt");

-- CreateIndex
CREATE INDEX "escalations_applicationId_createdAt_idx" ON "escalations"("applicationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "escalations_taskId_level_key" ON "escalations"("taskId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "business_holidays_date_recurring_key" ON "business_holidays"("date", "recurring");

-- CreateIndex
CREATE INDEX "waiting_periods_applicationId_startedAt_idx" ON "waiting_periods"("applicationId", "startedAt");

-- CreateIndex
CREATE INDEX "waiting_periods_party_endedAt_idx" ON "waiting_periods"("party", "endedAt");

-- AddForeignKey
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_attempts" ADD CONSTRAINT "follow_up_attempts_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "follow_up_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_attempts" ADD CONSTRAINT "follow_up_attempts_recipientAdminId_fkey" FOREIGN KEY ("recipientAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalations" ADD CONSTRAINT "escalations_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "follow_up_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalations" ADD CONSTRAINT "escalations_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalations" ADD CONSTRAINT "escalations_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "registration_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_holidays" ADD CONSTRAINT "business_holidays_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waiting_periods" ADD CONSTRAINT "waiting_periods_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one active follow-up per application and kind (manual ones excepted).
CREATE UNIQUE INDEX "follow_up_tasks_active_kind_key" ON "follow_up_tasks"("applicationId", "kind") WHERE "status" NOT IN ('COMPLETED', 'CANCELLED') AND "kind" <> 'MANUAL';

-- Closed tasks have a completion time and nothing left to check; open ones have no completion time.
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_closed_check" CHECK (("status" IN ('COMPLETED', 'CANCELLED')) = ("completedAt" IS NOT NULL) AND ("completedAt" IS NULL OR "nextCheckAt" IS NULL));
ALTER TABLE "follow_up_tasks" ADD CONSTRAINT "follow_up_tasks_level_check" CHECK ("escalationLevel" BETWEEN 0 AND 3 AND "attempts" >= 0);
ALTER TABLE "escalations" ADD CONSTRAINT "escalations_level_check" CHECK ("level" BETWEEN 1 AND 3);

-- One policy per kind for all services, and one per kind and service.
CREATE UNIQUE INDEX "sla_policies_default_kind_key" ON "sla_policies"("kind") WHERE "serviceId" IS NULL;
CREATE UNIQUE INDEX "sla_policies_service_kind_key" ON "sla_policies"("kind", "serviceId") WHERE "serviceId" IS NOT NULL;
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_values_check" CHECK ("firstAfterMinutes" > 0 AND ("repeatAfterMinutes" IS NULL OR "repeatAfterMinutes" > 0) AND "maxReminders" BETWEEN 0 AND 5 AND ("escalateAfterMinutes" IS NULL OR "escalateAfterMinutes" > 0));

ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_hours_check" CHECK ("openMinute" BETWEEN 0 AND 1439 AND "closeMinute" BETWEEN 1 AND 1440 AND "openMinute" < "closeMinute" AND "quietStartMinute" BETWEEN 0 AND 1439 AND "quietEndMinute" BETWEEN 0 AND 1439 AND cardinality("workDays") BETWEEN 1 AND 7 AND "workDays" <@ ARRAY[1,2,3,4,5,6,7]);

-- One open waiting period per application; it ends where the next begins.
CREATE UNIQUE INDEX "waiting_periods_open_key" ON "waiting_periods"("applicationId") WHERE "endedAt" IS NULL;
ALTER TABLE "waiting_periods" ADD CONSTRAINT "waiting_periods_party_check" CHECK ("party" <> 'NONE' AND ("endedAt" IS NULL OR "endedAt" >= "startedAt"));

-- Existing applications: open the current clock from the time it already records.
INSERT INTO "waiting_periods" ("id", "applicationId", "party", "startedAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", "waitingOn", COALESCE("waitingOnSince", "updatedAt"), CURRENT_TIMESTAMP
FROM "registration_applications"
WHERE "waitingOn" <> 'NONE' AND "deletedAt" IS NULL;
