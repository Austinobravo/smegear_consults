-- Uploads remember the draft and document type they were uploaded for (Phase 6),
-- so a file can only be attached where it was meant to go, and stored in a folder per application.

-- AlterTable
ALTER TABLE "uploads" ADD COLUMN     "applicationId" TEXT,
ADD COLUMN     "documentType" TEXT;

-- CreateIndex
CREATE INDEX "uploads_applicationId_idx" ON "uploads"("applicationId");

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "registration_applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Document types are definition keys such as nin_slip.
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_document_type_check"
  CHECK ("documentType" IS NULL OR "documentType" ~ '^[a-z][a-z0-9_]{0,63}$');
