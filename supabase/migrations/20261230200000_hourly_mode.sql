-- Per-user shift definitions, monthly bonus tiers, and hourly-mode shift records.
BEGIN;

CREATE TABLE IF NOT EXISTS public.hourly_configs (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  shift_definitions jsonb NOT NULL DEFAULT '[{"id":"morning","label":"בוקר","start":"07:00","end":"15:00","enabled":true},{"id":"evening","label":"ערב","start":"15:00","end":"23:00","enabled":true},{"id":"night","label":"לילה","start":"23:00","end":"07:00","enabled":true}]'::jsonb,
  bonus_tiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT hourly_configs_shift_definitions_array CHECK (jsonb_typeof(shift_definitions) = 'array'),
  CONSTRAINT hourly_configs_bonus_tiers_array CHECK (jsonb_typeof(bonus_tiers) = 'array')
);

CREATE TABLE IF NOT EXISTS public.hourly_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shift_date date NOT NULL,
  shift_type text NOT NULL CHECK (shift_type IN ('morning', 'evening', 'night')),
  start_time time NOT NULL,
  end_time time NOT NULL,
  ends_next_day boolean NOT NULL DEFAULT false,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  location text NOT NULL CHECK (location IN ('office', 'home')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT hourly_shifts_one_type_per_day UNIQUE (user_id, shift_date, shift_type)
);

CREATE INDEX IF NOT EXISTS hourly_shifts_user_month_idx
  ON public.hourly_shifts (user_id, shift_date DESC);

ALTER TABLE public.hourly_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hourly_shifts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hourly_configs, public.hourly_shifts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hourly_configs, public.hourly_shifts TO authenticated;

DROP POLICY IF EXISTS "users manage own hourly config" ON public.hourly_configs;
CREATE POLICY "users manage own hourly config"
  ON public.hourly_configs FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "users manage own hourly shifts" ON public.hourly_shifts;
CREATE POLICY "users manage own hourly shifts"
  ON public.hourly_shifts FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMIT;
