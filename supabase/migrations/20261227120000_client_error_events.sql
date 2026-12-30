-- Store a minimal, rate-limited operational error signal. Never accept raw
-- exceptions, URLs, headers, request bodies, or other user content.
BEGIN;

CREATE TABLE IF NOT EXISTS public.client_error_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (length(operation) BETWEEN 1 AND 48),
  event_kind text NOT NULL CHECK (event_kind IN ('http', 'network', 'timeout')),
  http_status smallint CHECK (http_status IS NULL OR http_status BETWEEN 400 AND 599),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.client_error_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.client_error_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.log_client_error(
  p_operation text,
  p_kind text,
  p_status integer DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  caller_id uuid := auth.uid();
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_operation IS NULL OR p_operation !~ '^[a-zA-Z0-9_. -]{1,48}$'
     OR p_kind IS NULL OR p_kind NOT IN ('http', 'network', 'timeout')
     OR (p_status IS NOT NULL AND p_status NOT BETWEEN 400 AND 599) THEN
    RAISE EXCEPTION 'Invalid error event' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller_id::text, 0));
  DELETE FROM public.client_error_events
   WHERE user_id = caller_id AND created_at < pg_catalog.now() - interval '30 days';
  IF (SELECT pg_catalog.count(*) FROM public.client_error_events
       WHERE user_id = caller_id AND created_at > pg_catalog.now() - interval '1 hour') >= 10 THEN
    RETURN;
  END IF;

  INSERT INTO public.client_error_events(user_id, operation, event_kind, http_status)
  VALUES (caller_id, p_operation, p_kind, p_status);
END;
$function$;

REVOKE ALL ON FUNCTION public.log_client_error(text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_client_error(text, text, integer) TO authenticated;

COMMIT;
