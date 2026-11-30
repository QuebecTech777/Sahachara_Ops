-- Sahachara Ops: Zero-Cost Performance Index Migration
-- Adds missing B-Tree indexes on high-frequency clinical foreign keys and query predicates.

CREATE INDEX IF NOT EXISTS "users_role_idx" ON "users"("role");
CREATE INDEX IF NOT EXISTS "users_status_idx" ON "users"("status");

CREATE INDEX IF NOT EXISTS "consultations_patientId_idx" ON "consultations"("patientId");
CREATE INDEX IF NOT EXISTS "consultations_doctorId_idx" ON "consultations"("doctorId");
CREATE INDEX IF NOT EXISTS "consultations_appointmentId_idx" ON "consultations"("appointmentId");
CREATE INDEX IF NOT EXISTS "consultations_dateTime_idx" ON "consultations"("dateTime");
CREATE INDEX IF NOT EXISTS "consultations_patientMrn_idx" ON "consultations"("patientMrn");

CREATE INDEX IF NOT EXISTS "treatment_plans_patientId_idx" ON "treatment_plans"("patientId");
CREATE INDEX IF NOT EXISTS "treatment_plans_encounterId_idx" ON "treatment_plans"("encounterId");
CREATE INDEX IF NOT EXISTS "treatment_plans_doctorId_idx" ON "treatment_plans"("doctorId");
CREATE INDEX IF NOT EXISTS "treatment_plans_patientMrn_idx" ON "treatment_plans"("patientMrn");

CREATE INDEX IF NOT EXISTS "panchakarma_courses_patientId_idx" ON "panchakarma_courses"("patientId");
CREATE INDEX IF NOT EXISTS "panchakarma_courses_responsibleVaidyaId_idx" ON "panchakarma_courses"("responsibleVaidyaId");
CREATE INDEX IF NOT EXISTS "panchakarma_courses_patientMrn_idx" ON "panchakarma_courses"("patientMrn");

CREATE INDEX IF NOT EXISTS "lab_orders_patientId_idx" ON "lab_orders"("patientId");
CREATE INDEX IF NOT EXISTS "lab_orders_encounterId_idx" ON "lab_orders"("encounterId");
CREATE INDEX IF NOT EXISTS "lab_orders_mrn_idx" ON "lab_orders"("mrn");
CREATE INDEX IF NOT EXISTS "lab_orders_status_idx" ON "lab_orders"("status");

CREATE INDEX IF NOT EXISTS "audit_logs_timestamp_idx" ON "audit_logs"("timestamp");
CREATE INDEX IF NOT EXISTS "audit_logs_category_idx" ON "audit_logs"("category");
CREATE INDEX IF NOT EXISTS "audit_logs_patientMrn_idx" ON "audit_logs"("patientMrn");

CREATE INDEX IF NOT EXISTS "hospital_tariffs_category_idx" ON "hospital_tariffs"("category");
CREATE INDEX IF NOT EXISTS "hospital_tariffs_isActive_idx" ON "hospital_tariffs"("isActive");
