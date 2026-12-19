-- Conversation inbox: whose turn it is, and message attachments. Additive only.
-- Rollback: DROP TABLE "message_attachments"; ALTER TABLE "conversations" DROP COLUMN "awaiting"; DROP TYPE "ConversationAwaiting";
-- No conversation has messages before this release (there was no way to send one), so the NONE default is correct for existing rows.

-- CreateEnum
CREATE TYPE "ConversationAwaiting" AS ENUM ('NONE', 'STAFF', 'CUSTOMER');

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "awaiting" "ConversationAwaiting" NOT NULL DEFAULT 'NONE';

-- CreateTable
CREATE TABLE "message_attachments" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "message_attachments_uploadId_key" ON "message_attachments"("uploadId");

-- CreateIndex
CREATE INDEX "message_attachments_messageId_idx" ON "message_attachments"("messageId");

-- CreateIndex
CREATE INDEX "conversations_awaiting_lastCustomerMessageAt_idx" ON "conversations"("awaiting", "lastCustomerMessageAt");

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "conversation_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "uploads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

