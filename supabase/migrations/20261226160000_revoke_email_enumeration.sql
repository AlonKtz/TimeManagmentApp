-- The browser no longer calls email_exists. Prevent anonymous and authenticated
-- clients from querying auth.users through this SECURITY DEFINER function.
REVOKE ALL ON FUNCTION public.email_exists(text) FROM PUBLIC, anon, authenticated;
