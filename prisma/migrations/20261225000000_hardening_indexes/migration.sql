-- Hardening (communications phase 8): indexes for the deliveries page, notice lists, the
-- operations report, the follow-up "closed" view and the webhook and follow-up claim queries;
-- drops an index nothing reads. Additive apart from that drop; no data changes.
--
-- Rollback:
--   DROP INDEX IF EXISTS "whatsapp_messages_direction_createdAt_idx", "whatsapp_messages_direction_status_createdAt_idx",
--     "notifications_userId_createdAt_idx", "notifications_adminId_createdAt_idx", "email_outbox_createdAt_idx",
--     "email_outbox_status_createdAt_idx", "follow_up_tasks_completedAt_idx", "whatsapp_webhook_events_open_idx",
--     "follow_up_tasks_locked_idx";
--   CREATE INDEX "domain_events_type_createdAt_idx" ON "domain_events"("type", "createdAt");

-- DropIndex
DROP INDEX "domain_events_type_createdAt_idx";

-- CreateIndex
CREATE INDEX "whatsapp_messages_direction_createdAt_idx" ON "whatsapp_messages"("direction", "createdAt");

-- CreateIndex
CREATE INDEX "whatsapp_messages_direction_status_createdAt_idx" ON "whatsapp_messages"("direction", "status", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_adminId_createdAt_idx" ON "notifications"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "email_outbox_createdAt_idx" ON "email_outbox"("createdAt");

-- CreateIndex
CREATE INDEX "email_outbox_status_createdAt_idx" ON "email_outbox"("status", "createdAt");

-- CreateIndex
CREATE INDEX "follow_up_tasks_completedAt_idx" ON "follow_up_tasks"("completedAt");


-- Partial indexes (not expressible in the Prisma schema).
-- Webhook claim: only deliveries still to handle, in arrival order (handled ones stay 30 days).
CREATE INDEX "whatsapp_webhook_events_open_idx" ON "whatsapp_webhook_events"("receivedAt") WHERE "status" <> 'DONE';
-- Follow-up runs release stale locks; few tasks are ever locked.
CREATE INDEX "follow_up_tasks_locked_idx" ON "follow_up_tasks"("lockedAt") WHERE "lockedAt" IS NOT NULL;
