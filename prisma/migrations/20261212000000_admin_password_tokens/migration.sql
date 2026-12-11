-- CreateTable
CREATE TABLE "admin_password_tokens" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_password_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_password_tokens_tokenHash_key" ON "admin_password_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "admin_password_tokens_adminUserId_createdAt_idx" ON "admin_password_tokens"("adminUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "admin_password_tokens" ADD CONSTRAINT "admin_password_tokens_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
