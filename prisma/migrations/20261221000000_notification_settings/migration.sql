-- Notification settings: admins' changes to notification rules, and personal notification preferences. Additive only.
-- Rollback: DROP TABLE "notification_preferences"; DROP TABLE "notification_rules"; DROP TYPE "NotificationChannel"; DROP TYPE "NotificationAudience";

-- CreateEnum
CREATE TYPE "NotificationAudience" AS ENUM ('APPLICANT', 'TEAM_MAILBOX');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'WHATSAPP');

-- CreateTable
CREATE TABLE "notification_rules" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "audience" "NotificationAudience" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "adminId" TEXT,
    "topic" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_rules_event_audience_channel_key" ON "notification_rules"("event", "audience", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_userId_topic_channel_key" ON "notification_preferences"("userId", "topic", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_adminId_topic_channel_key" ON "notification_preferences"("adminId", "topic", "channel");

-- AddForeignKey
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A preference belongs to exactly one person: a customer or a staff member.
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_owner_check" CHECK (num_nonnulls("userId", "adminId") = 1);
