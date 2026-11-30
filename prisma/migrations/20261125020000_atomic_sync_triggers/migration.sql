-- Sahachara Ops Phase 3B: Transactionally Atomic Synchronization Ledger Triggers
-- Executes FOR EACH STATEMENT inside the committing transaction:
-- - Business writes and sync_versions increments commit/rollback atomically together.
-- - Bulk operations execute only 1 bump per statement (zero per-row contention).
-- - Runs as SECURITY DEFINER to respect FORCE ROW LEVEL SECURITY on sync_versions.

CREATE OR REPLACE FUNCTION public.bump_sync_domain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d TEXT;
BEGIN
  FOREACH d IN ARRAY TG_ARGV LOOP
    INSERT INTO public.sync_versions ("domain", "version", "updatedAt")
    VALUES (d, 1, CURRENT_TIMESTAMP)
    ON CONFLICT ("domain") DO UPDATE
      SET "version" = public.sync_versions."version" + 1,
          "updatedAt" = CURRENT_TIMESTAMP;
  END LOOP;
  RETURN NULL;
END;
$$;

-- Helper macro replacement: drop and recreate statement-level triggers idempotently
DROP TRIGGER IF EXISTS trg_sync_patients ON public.patients;
CREATE TRIGGER trg_sync_patients AFTER INSERT OR UPDATE OR DELETE ON public.patients FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('patients', 'overview');

DROP TRIGGER IF EXISTS trg_sync_appointments ON public.appointments;
CREATE TRIGGER trg_sync_appointments AFTER INSERT OR UPDATE OR DELETE ON public.appointments FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('appointments', 'overview');

DROP TRIGGER IF EXISTS trg_sync_consultations ON public.consultations;
CREATE TRIGGER trg_sync_consultations AFTER INSERT OR UPDATE OR DELETE ON public.consultations FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('consultations', 'appointments', 'overview');

DROP TRIGGER IF EXISTS trg_sync_clinical_encounters ON public.clinical_encounters;
CREATE TRIGGER trg_sync_clinical_encounters AFTER INSERT OR UPDATE OR DELETE ON public.clinical_encounters FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('consultations', 'appointments', 'overview');

DROP TRIGGER IF EXISTS trg_sync_treatment_plans ON public.treatment_plans;
CREATE TRIGGER trg_sync_treatment_plans AFTER INSERT OR UPDATE OR DELETE ON public.treatment_plans FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('treatments', 'overview');

DROP TRIGGER IF EXISTS trg_sync_panchakarma_courses ON public.panchakarma_courses;
CREATE TRIGGER trg_sync_panchakarma_courses AFTER INSERT OR UPDATE OR DELETE ON public.panchakarma_courses FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('panchakarma', 'overview');

DROP TRIGGER IF EXISTS trg_sync_therapy_sessions ON public.therapy_sessions;
CREATE TRIGGER trg_sync_therapy_sessions AFTER INSERT OR UPDATE OR DELETE ON public.therapy_sessions FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('panchakarma', 'overview');

DROP TRIGGER IF EXISTS trg_sync_prescriptions ON public.prescriptions;
CREATE TRIGGER trg_sync_prescriptions AFTER INSERT OR UPDATE OR DELETE ON public.prescriptions FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('prescriptions', 'overview');

DROP TRIGGER IF EXISTS trg_sync_dispensing_records ON public.dispensing_records;
CREATE TRIGGER trg_sync_dispensing_records AFTER INSERT OR UPDATE OR DELETE ON public.dispensing_records FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('prescriptions', 'stock', 'stock_movements', 'overview');

DROP TRIGGER IF EXISTS trg_sync_medication_stock ON public.medication_stock;
CREATE TRIGGER trg_sync_medication_stock AFTER INSERT OR UPDATE OR DELETE ON public.medication_stock FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('stock', 'stock_movements');

DROP TRIGGER IF EXISTS trg_sync_stock_movements ON public.stock_movements;
CREATE TRIGGER trg_sync_stock_movements AFTER INSERT OR UPDATE OR DELETE ON public.stock_movements FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('stock_movements');

DROP TRIGGER IF EXISTS trg_sync_lab_orders ON public.lab_orders;
CREATE TRIGGER trg_sync_lab_orders AFTER INSERT OR UPDATE OR DELETE ON public.lab_orders FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('labs', 'overview');

DROP TRIGGER IF EXISTS trg_sync_invoices ON public.invoices;
CREATE TRIGGER trg_sync_invoices AFTER INSERT OR UPDATE OR DELETE ON public.invoices FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('invoices', 'overview');

DROP TRIGGER IF EXISTS trg_sync_payments ON public.payments;
CREATE TRIGGER trg_sync_payments AFTER INSERT OR UPDATE OR DELETE ON public.payments FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('invoices', 'overview');

DROP TRIGGER IF EXISTS trg_sync_payment_allocations ON public.payment_allocations;
CREATE TRIGGER trg_sync_payment_allocations AFTER INSERT OR UPDATE OR DELETE ON public.payment_allocations FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('invoices', 'overview');

DROP TRIGGER IF EXISTS trg_sync_refund_requests ON public.refund_requests;
CREATE TRIGGER trg_sync_refund_requests AFTER INSERT OR UPDATE OR DELETE ON public.refund_requests FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('invoices', 'overview');

DROP TRIGGER IF EXISTS trg_sync_refund_ledger_entries ON public.refund_ledger_entries;
CREATE TRIGGER trg_sync_refund_ledger_entries AFTER INSERT OR UPDATE OR DELETE ON public.refund_ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('invoices', 'overview');

DROP TRIGGER IF EXISTS trg_sync_hospital_tariffs ON public.hospital_tariffs;
CREATE TRIGGER trg_sync_hospital_tariffs AFTER INSERT OR UPDATE OR DELETE ON public.hospital_tariffs FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('tariffs', 'invoices');

DROP TRIGGER IF EXISTS trg_sync_staff_members ON public.staff_members;
CREATE TRIGGER trg_sync_staff_members AFTER INSERT OR UPDATE OR DELETE ON public.staff_members FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('staff', 'doctors');

DROP TRIGGER IF EXISTS trg_sync_users ON public.users;
CREATE TRIGGER trg_sync_users AFTER INSERT OR UPDATE OR DELETE ON public.users FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('staff', 'doctors');

DROP TRIGGER IF EXISTS trg_sync_departments ON public.departments;
CREATE TRIGGER trg_sync_departments AFTER INSERT OR UPDATE OR DELETE ON public.departments FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('staff');

DROP TRIGGER IF EXISTS trg_sync_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_sync_audit_logs AFTER INSERT OR UPDATE OR DELETE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION public.bump_sync_domain('audit');
