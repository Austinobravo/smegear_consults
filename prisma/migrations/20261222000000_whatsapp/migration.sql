-- WhatsApp (Meta Cloud API): contacts, link codes, webhook deliveries, messages and templates. Additive only.
-- Rollback: DROP TABLE "whatsapp_messages"; DROP TABLE "whatsapp_templates"; DROP TABLE "whatsapp_webhook_events"; DROP TABLE "whatsapp_link_codes"; DROP TABLE "whatsapp_contacts"; DROP TYPE "WhatsAppTemplateCategory"; DROP TYPE "WhatsAppTemplateStatus"; DROP TYPE "WhatsAppMessageKind"; DROP TYPE "WhatsAppDirection";

-- CreateEnum
CREATE TYPE "WhatsAppDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "WhatsAppMessageKind" AS ENUM ('TEXT', 'TEMPLATE', 'IMAGE', 'DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "WhatsAppTemplateStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "WhatsAppTemplateCategory" AS ENUM ('UTILITY', 'MARKETING', 'AUTHENTICATION');

-- CreateTable
CREATE TABLE "whatsapp_contacts" (
    "id" TEXT NOT NULL,
    "phoneIndex" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "profileName" TEXT,
    "userId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "optedOutAt" TIMESTAMP(3),
    "lastInboundAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_link_codes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_link_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_webhook_events" (
    "id" TEXT NOT NULL,
    "bodyHash" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "status" "DomainEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "processedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_messages" (
    "id" TEXT NOT NULL,
    "direction" "WhatsAppDirection" NOT NULL,
    "kind" "WhatsAppMessageKind" NOT NULL,
    "contactId" TEXT NOT NULL,
    "applicationId" TEXT,
    "conversationMessageId" TEXT,
    "templateId" TEXT,
    "purpose" TEXT,
    "content" TEXT,
    "uploadId" TEXT,
    "providerMessageId" TEXT,
    "status" "DeliveryStatus",
    "failureCode" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "statusAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "dedupeKey" TEXT,
    "dismissedAt" TIMESTAMP(3),
    "linkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_templates" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "category" "WhatsAppTemplateCategory" NOT NULL DEFAULT 'UTILITY',
    "status" "WhatsAppTemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "body" TEXT NOT NULL,
    "providerTemplateId" TEXT,
    "providerStatus" TEXT,
    "rejectionReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_contacts_phoneIndex_key" ON "whatsapp_contacts"("phoneIndex");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_contacts_userId_key" ON "whatsapp_contacts"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_link_codes_codeHash_key" ON "whatsapp_link_codes"("codeHash");

-- CreateIndex
CREATE INDEX "whatsapp_link_codes_userId_createdAt_idx" ON "whatsapp_link_codes"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_webhook_events_bodyHash_key" ON "whatsapp_webhook_events"("bodyHash");

-- CreateIndex
CREATE INDEX "whatsapp_webhook_events_status_nextAttemptAt_idx" ON "whatsapp_webhook_events"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "whatsapp_webhook_events_receivedAt_idx" ON "whatsapp_webhook_events"("receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_conversationMessageId_key" ON "whatsapp_messages"("conversationMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_uploadId_key" ON "whatsapp_messages"("uploadId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_providerMessageId_key" ON "whatsapp_messages"("providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_dedupeKey_key" ON "whatsapp_messages"("dedupeKey");

-- CreateIndex
CREATE INDEX "whatsapp_messages_status_nextAttemptAt_idx" ON "whatsapp_messages"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "whatsapp_messages_contactId_createdAt_idx" ON "whatsapp_messages"("contactId", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_messages_applicationId_createdAt_idx" ON "whatsapp_messages"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_messages_direction_applicationId_dismissedAt_creat_idx" ON "whatsapp_messages"("direction", "applicationId", "dismissedAt", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_templates_purpose_status_idx" ON "whatsapp_templates"("purpose", "status");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_templates_name_language_key" ON "whatsapp_templates"("name", "language");

-- AddForeignKey
ALTER TABLE "whatsapp_contacts" ADD CONSTRAINT "whatsapp_contacts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_link_codes" ADD CONSTRAINT "whatsapp_link_codes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "whatsapp_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_conversationMessageId_fkey" FOREIGN KEY ("conversationMessageId") REFERENCES "conversation_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "whatsapp_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_templates" ADD CONSTRAINT "whatsapp_templates_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Outbound messages always carry a delivery status; inbound ones never do.
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_status_check" CHECK (("direction" = 'OUTBOUND') = ("status" IS NOT NULL));

-- At most one template in use per purpose.
CREATE UNIQUE INDEX "whatsapp_templates_active_purpose_key" ON "whatsapp_templates"("purpose") WHERE "status" = 'ACTIVE';
