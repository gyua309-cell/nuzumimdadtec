-- ============================================================================
-- Migration 0027: Real-Time Sync Infrastructure & 6-Module ERP Upgrades
-- Covers: Cost Center Budgets, Invoice Cost Centers, HR Leaves/Appraisals/Attendance,
--         Asset Transfers & Maintenance/Warranty, Custodies Cost Centers, & Realtime Sync
-- ============================================================================

-- 1. Cost Centers: Budgets, Manager, Linked Dept/Project & Notes
ALTER TABLE core.cost_centers
  ADD COLUMN IF NOT EXISTS monthly_budget       numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS annual_budget        numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS manager_employee_id  uuid NULL,
  ADD COLUMN IF NOT EXISTS linked_department_id uuid NULL,
  ADD COLUMN IF NOT EXISTS linked_project_id    uuid NULL,
  ADD COLUMN IF NOT EXISTS notes                text NULL;

-- 2. Invoices: Direct Cost Center attribution
ALTER TABLE sal.invoices
  ADD COLUMN IF NOT EXISTS cost_center_id uuid NULL;

ALTER TABLE pur.purchase_invoices
  ADD COLUMN IF NOT EXISTS cost_center_id uuid NULL;

-- 3. HR Employees: Contract Compliance Dates, Leave Quota & Billing Defaults
ALTER TABLE hr.employees
  ADD COLUMN IF NOT EXISTS contract_end_date      date NULL,
  ADD COLUMN IF NOT EXISTS probation_end_date     date NULL,
  ADD COLUMN IF NOT EXISTS iqama_expiry_date      date NULL,
  ADD COLUMN IF NOT EXISTS annual_leave_quota     int NOT NULL DEFAULT 21,
  ADD COLUMN IF NOT EXISTS default_billing_rate   numeric(18,4) NULL,
  ADD COLUMN IF NOT EXISTS default_billing_basis  text NOT NULL DEFAULT 'DAILY';

-- HR Leave Requests
CREATE TABLE IF NOT EXISTS hr.leave_requests (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id               uuid NOT NULL REFERENCES core.companies(id),
  employee_id              uuid NOT NULL REFERENCES hr.employees(id) ON DELETE CASCADE,
  leave_type               text NOT NULL CHECK (leave_type IN ('ANNUAL','SICK','EMERGENCY','UNPAID','BUSINESS_TRIP')),
  start_date               date NOT NULL,
  end_date                 date NOT NULL,
  days_count               int NOT NULL CHECK (days_count > 0),
  reason                   text NOT NULL,
  status                   text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  linked_variable_id       uuid NULL,
  linked_deduction_amount  numeric(18,4) NOT NULL DEFAULT 0,
  decision_reason          text NULL,
  approved_at              timestamptz NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_hr_leave_requests_emp ON hr.leave_requests (company_id, employee_id, status);

-- HR Performance Appraisals
CREATE TABLE IF NOT EXISTS hr.performance_appraisals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES core.companies(id),
  employee_id     uuid NOT NULL REFERENCES hr.employees(id) ON DELETE CASCADE,
  period_name     text NOT NULL,
  review_date     date NOT NULL,
  score           numeric(5,2) NOT NULL CHECK (score BETWEEN 1 AND 5),
  rating_label    text NOT NULL,
  reviewer_name   text NULL,
  strengths       text NULL,
  goals           text NULL,
  notes           text NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- HR Attendance & Shift Logs
CREATE TABLE IF NOT EXISTS hr.attendance_logs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES core.companies(id),
  employee_id       uuid NOT NULL REFERENCES hr.employees(id) ON DELETE CASCADE,
  work_date         date NOT NULL,
  status            text NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','OVERTIME','REMOTE')),
  check_in          text NULL,
  check_out         text NULL,
  worked_hours      numeric(6,2) NOT NULL DEFAULT 8,
  overtime_hours    numeric(6,2) NOT NULL DEFAULT 0,
  late_minutes      int NOT NULL DEFAULT 0,
  synced_variable_id uuid NULL,
  notes             text NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, employee_id, work_date)
);

-- Payroll Runs: 3-stage Approval Workflow
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
    FROM pg_constraint
   WHERE conrelid = 'pay.payroll_runs'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%status%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE pay.payroll_runs DROP CONSTRAINT %I', v_con);
  END IF;
  ALTER TABLE pay.payroll_runs
    ADD CONSTRAINT payroll_runs_status_check
    CHECK (status IN ('DRAFT','PROCESSING','APPROVED','POSTED','CANCELLED'));
END $$;

ALTER TABLE pay.payroll_runs
  ADD COLUMN IF NOT EXISTS approved_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS approved_by uuid NULL;

-- 4. Fixed Assets: Warranty, Transfer Log & Maintenance Log
ALTER TABLE ast.assets
  ADD COLUMN IF NOT EXISTS warranty_expiry_date date NULL;

CREATE TABLE IF NOT EXISTS ast.asset_transfers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES core.companies(id),
  asset_id           uuid NOT NULL REFERENCES ast.assets(id) ON DELETE CASCADE,
  transfer_date      date NOT NULL,
  from_employee_id   uuid NULL,
  to_employee_id     uuid NULL,
  from_branch_id     uuid NULL,
  to_branch_id       uuid NULL,
  from_cost_center_id uuid NULL,
  to_cost_center_id   uuid NULL,
  condition_note     text NULL,
  notes              text NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ast.asset_maintenance_logs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL REFERENCES core.companies(id),
  asset_id          uuid NOT NULL REFERENCES ast.assets(id) ON DELETE CASCADE,
  maintenance_date  date NOT NULL,
  maintenance_type  text NOT NULL DEFAULT 'PREVENTIVE' CHECK (maintenance_type IN ('PREVENTIVE','REPAIR','UPGRADE','INSPECTION')),
  vendor_name       text NULL,
  cost_base         numeric(18,4) NOT NULL DEFAULT 0,
  next_due_date     date NULL,
  journal_entry_id  uuid NULL,
  notes             text NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- 5. Custodies: Cost Center tagging
ALTER TABLE fin.custodies
  ADD COLUMN IF NOT EXISTS cost_center_id uuid NULL;

-- 6. Real-Time Database & Multi-Device Sync State
CREATE TABLE IF NOT EXISTS sys.sync_state (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  workspace_key text NOT NULL DEFAULT 'default',
  entity_key    text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '[]'::jsonb,
  version       bigint NOT NULL DEFAULT 1,
  checksum      text NULL,
  updated_by    text NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, workspace_key, entity_key)
);

CREATE TABLE IF NOT EXISTS sys.realtime_events (
  id            bigserial PRIMARY KEY,
  company_id    uuid NULL,
  entity_key    text NOT NULL,
  action        text NOT NULL,
  record_id     text NULL,
  origin_tab    text NULL,
  payload       jsonb NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_sys_realtime_events_created ON sys.realtime_events (created_at DESC);

CREATE OR REPLACE FUNCTION sys.notify_realtime_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify(
    'idham_realtime',
    json_build_object(
      'companyId', COALESCE(NEW.company_id::text, OLD.company_id::text, ''),
      'entityKey', COALESCE(NEW.entity_key, OLD.entity_key, TG_TABLE_NAME),
      'version', COALESCE(NEW.version, 0),
      'updatedAt', now()
    )::text
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_state_notify ON sys.sync_state;
CREATE TRIGGER trg_sync_state_notify
  AFTER INSERT OR UPDATE ON sys.sync_state
  FOR EACH ROW EXECUTE FUNCTION sys.notify_realtime_change();
