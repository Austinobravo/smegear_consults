-- CreateEnum
CREATE TYPE "DocumentSource" AS ENUM ('APPLICANT', 'ISSUED');

-- AlterTable
ALTER TABLE "registration_applications" ADD COLUMN     "registrationNumber" TEXT;

-- AlterTable
ALTER TABLE "registration_documents" ADD COLUMN     "issuedById" TEXT,
ADD COLUMN     "source" "DocumentSource" NOT NULL DEFAULT 'APPLICANT';

-- AddForeignKey
ALTER TABLE "registration_documents" ADD CONSTRAINT "registration_documents_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

