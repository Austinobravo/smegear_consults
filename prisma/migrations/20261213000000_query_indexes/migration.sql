-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "registration_applications_createdAt_idx" ON "registration_applications"("createdAt");

-- CreateIndex
CREATE INDEX "registration_applications_submittedAt_idx" ON "registration_applications"("submittedAt");

-- CreateIndex
CREATE INDEX "registration_applications_createdByAdminId_idx" ON "registration_applications"("createdByAdminId");
