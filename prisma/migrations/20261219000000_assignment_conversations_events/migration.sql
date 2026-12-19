-- CreateEnum
CREATE TYPE "WaitingOn" AS ENUM ('NONE', 'STAFF', 'CUSTOMER', 'AUTHORITY');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "ConversationPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('PORTAL', 'WHATSAPP', 'EMAIL', 'SYSTEM');

-- CreateEnum
CREATE TYPE "MessageAuthor" AS ENUM ('CUSTOMER', 'STAFF', 'SYSTEM');

-- CreateEnum
CREATE TYPE "MessageVisibility" AS ENUM ('CUSTOMER', 'INTERNAL');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DomainEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED', 'DEAD');

-- AlterTable
ALTER TABLE "registration_applications" ADD COLUMN     "assignedAdminId" TEXT,
ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "waitingOn" "WaitingOn" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "waitingOnSince" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "adminId" TEXT,
ADD COLUMN     "dedupeKey" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "application_assignments" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "adminId" TEXT,
    "previousAdminId" TEXT,
    "assignedById" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "application_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" "ConversationStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "ConversationPriority" NOT NULL DEFAULT 'NORMAL',
    "assignedAdminId" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "lastCustomerMessageAt" TIMESTAMP(3),
    "lastStaffMessageAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "authorType" "MessageAuthor" NOT NULL,
    "authorUserId" TEXT,
    "authorAdminId" TEXT,
    "visibility" "MessageVisibility" NOT NULL DEFAULT 'CUSTOMER',
    "body" TEXT NOT NULL,
    "deliveryStatus" "DeliveryStatus",
    "providerMessageId" TEXT,
    "failureCode" TEXT,
    "clientKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_read_states" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT,
    "adminId" TEXT,
    "lastReadAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_read_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "applicationId" TEXT,
    "actorType" "ActorType" NOT NULL,
    "actorId" TEXT,
    "payload" JSONB NOT NULL,
    "correlationId" TEXT,
    "status" "DomainEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "application_assignments_applicationId_createdAt_idx" ON "application_assignments"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "application_assignments_adminId_createdAt_idx" ON "application_assignments"("adminId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_applicationId_key" ON "conversations"("applicationId");

-- CreateIndex
CREATE INDEX "conversations_assignedAdminId_status_lastMessageAt_idx" ON "conversations"("assignedAdminId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "conversations_status_lastMessageAt_idx" ON "conversations"("status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "conversation_messages_conversationId_createdAt_id_idx" ON "conversation_messages"("conversationId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_messages_channel_providerMessageId_key" ON "conversation_messages"("channel", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_messages_conversationId_clientKey_key" ON "conversation_messages"("conversationId", "clientKey");

-- CreateIndex
CREATE INDEX "conversation_read_states_adminId_idx" ON "conversation_read_states"("adminId");

-- CreateIndex
CREATE INDEX "conversation_read_states_userId_idx" ON "conversation_read_states"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_read_states_conversationId_userId_key" ON "conversation_read_states"("conversationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_read_states_conversationId_adminId_key" ON "conversation_read_states"("conversationId", "adminId");

-- CreateIndex
CREATE UNIQUE INDEX "domain_events_eventKey_key" ON "domain_events"("eventKey");

-- CreateIndex
CREATE INDEX "domain_events_status_nextAttemptAt_idx" ON "domain_events"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "domain_events_applicationId_createdAt_idx" ON "domain_events"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "domain_events_type_createdAt_idx" ON "domain_events"("type", "createdAt");

-- CreateIndex
CREATE INDEX "registration_applications_assignedAdminId_status_idx" ON "registration_applications"("assignedAdminId", "status");

-- CreateIndex
CREATE INDEX "registration_applications_waitingOn_waitingOnSince_idx" ON "registration_applications"("waitingOn", "waitingOnSince");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_adminId_readAt_createdAt_idx" ON "notifications"("adminId", "readAt", "createdAt");

-- AddForeignKey
ALTER TABLE "registration_applications" ADD CONSTRAINT "registration_applications_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_assignments" ADD CONSTRAINT "application_assignments_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_assignments" ADD CONSTRAINT "application_assignments_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_assignments" ADD CONSTRAINT "application_assignments_previousAdminId_fkey" FOREIGN KEY ("previousAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_assignments" ADD CONSTRAINT "application_assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_authorAdminId_fkey" FOREIGN KEY ("authorAdminId") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─── Constraints Prisma cannot express (asserted by tests/integration/db/migration.test.ts) ───

-- A notice belongs to exactly one person: a customer or a staff member.
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_check"
  CHECK (num_nonnulls("userId", "adminId") = 1);

-- A read marker belongs to exactly one participant.
ALTER TABLE "conversation_read_states" ADD CONSTRAINT "conversation_read_states_participant_check"
  CHECK (num_nonnulls("userId", "adminId") = 1);

-- Customers never write as staff and the other way round; customers never write internal notes.
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_author_check"
  CHECK (
    ("authorType" = 'CUSTOMER' AND "authorAdminId" IS NULL AND "visibility" = 'CUSTOMER')
    OR ("authorType" = 'STAFF' AND "authorUserId" IS NULL)
    OR ("authorType" = 'SYSTEM' AND "authorUserId" IS NULL AND "authorAdminId" IS NULL)
  );

-- Internal notes are never delivered on any channel.
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_internal_check"
  CHECK ("visibility" = 'CUSTOMER' OR ("deliveryStatus" IS NULL AND "providerMessageId" IS NULL));

ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_attempts_check" CHECK ("attempts" >= 0);

-- Assignment history is append-only. The only permitted update is the database clearing a
-- staff member's id when that staff record is deleted (ON DELETE SET NULL); rows are deleted
-- only together with their application.
CREATE FUNCTION "assignment_history_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."applicationId" IS DISTINCT FROM OLD."applicationId"
    OR NEW."reason" IS DISTINCT FROM OLD."reason"
    OR NEW."note" IS DISTINCT FROM OLD."note"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR (NEW."adminId" IS DISTINCT FROM OLD."adminId" AND NEW."adminId" IS NOT NULL)
    OR (NEW."previousAdminId" IS DISTINCT FROM OLD."previousAdminId" AND NEW."previousAdminId" IS NOT NULL)
    OR (NEW."assignedById" IS DISTINCT FROM OLD."assignedById" AND NEW."assignedById" IS NOT NULL)
  THEN
    RAISE EXCEPTION 'application_assignments is append-only';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "application_assignments_append_only"
  BEFORE UPDATE ON "application_assignments"
  FOR EACH ROW EXECUTE FUNCTION "assignment_history_guard"();
