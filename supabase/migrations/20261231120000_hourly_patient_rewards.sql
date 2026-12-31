-- Extend Hourly Mode with per-service patient rewards and weighted workdays.
BEGIN;

ALTER TABLE public.hourly_configs
  ADD COLUMN IF NOT EXISTS service_types jsonb NOT NULL DEFAULT '[{"id":"type1","label":"סוג 1"},{"id":"type2","label":"סוג 2"}]'::jsonb,
  ADD COLUMN IF NOT EXISTS patient_bonus_rules jsonb NOT NULL DEFAULT '[{"serviceType":"type1","shiftTypes":["evening","night"],"ratePerPatient":20,"minimumPatientsPerHour":0},{"serviceType":"type2","shiftTypes":["morning","evening","night"],"ratePerPatient":15,"minimumPatientsPerHour":5}]'::jsonb,
  ADD COLUMN IF NOT EXISTS monthly_goal_workdays numeric(5,2) NOT NULL DEFAULT 22,
  ADD COLUMN IF NOT EXISTS monthly_bonus_reward numeric(12,2) NOT NULL DEFAULT 4000;

ALTER TABLE public.hourly_shifts
  ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'type1',
  ADD COLUMN IF NOT EXISTS workday_units numeric(4,2) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS patient_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS patient_reward numeric(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.hourly_shifts DROP CONSTRAINT IF EXISTS hourly_shifts_one_type_per_day;
ALTER TABLE public.hourly_shifts
  ADD CONSTRAINT hourly_shifts_one_type_per_day UNIQUE (user_id, shift_date, shift_type, service_type);

DO $$ BEGIN
  ALTER TABLE public.hourly_shifts ADD CONSTRAINT hourly_shifts_service_type_check CHECK (service_type IN ('type1', 'type2'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.hourly_shifts ADD CONSTRAINT hourly_shifts_workday_units_check CHECK (workday_units > 0 AND workday_units <= 3);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.hourly_shifts ADD CONSTRAINT hourly_shifts_patient_count_check CHECK (patient_count BETWEEN 0 AND 500);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.hourly_shifts ADD CONSTRAINT hourly_shifts_patient_reward_check CHECK (patient_reward >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE public.hourly_shifts
   SET workday_units = round(duration_minutes / 480.0, 2);

COMMIT;
