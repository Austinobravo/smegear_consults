-- Breached-password check: customers whose password appears in a known data breach are flagged
-- at sign-in and asked to change it. Additive (one nullable column); no data changes.
--
-- Rollback:
--   ALTER TABLE "users" DROP COLUMN "passwordBreachedAt";

-- AlterTable
ALTER TABLE "users" ADD COLUMN "passwordBreachedAt" TIMESTAMP(3);
