-- Select one application experience per profile without changing stored history.
BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS work_mode text NOT NULL DEFAULT 'monthly';

DO $$ BEGIN
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_work_mode_check CHECK (work_mode IN ('monthly', 'hourly'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT UPDATE (work_mode) ON TABLE public.profiles TO authenticated;

COMMIT;
