-- ============================================================
-- 061_mfa_and_sessions.sql
--
-- 1. Trusted service-role RPCs for listing and revoking a user's
--    logged-in Supabase Auth sessions/devices (`auth.sessions`).
--    Deleting from `auth.sessions` cascades to `auth.refresh_tokens`
--    and `auth.mfa_amr_claims`, and causes GoTrue `getUser()` to
--    reject the revoked JWT immediately on the next request.
--
-- 2. Mandatory AAL2 enforcement (`AS RESTRICTIVE`) across all
--    RLS-enabled tables in `public`, so authenticated browser/PostgREST
--    clients cannot read or mutate CRM data until TOTP 2-step
--    verification succeeds (`auth.jwt() ->> 'aal' = 'aal2'`).
-- ============================================================

CREATE OR REPLACE FUNCTION public.list_user_sessions(p_user_id UUID)
RETURNS TABLE (
  id UUID,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  refreshed_at TIMESTAMPTZ,
  user_agent TEXT,
  ip TEXT,
  aal TEXT,
  factor_id UUID,
  not_after TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    s.id,
    s.created_at,
    s.updated_at,
    (s.refreshed_at AT TIME ZONE 'UTC') AS refreshed_at,
    s.user_agent,
    s.ip::text AS ip,
    s.aal::text AS aal,
    s.factor_id,
    s.not_after
  FROM auth.sessions AS s
  WHERE s.user_id = p_user_id
    AND (s.not_after IS NULL OR s.not_after > NOW())
  ORDER BY COALESCE(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at) DESC;
$$;

ALTER FUNCTION public.list_user_sessions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_user_sessions(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_user_session(
  p_user_id UUID,
  p_session_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM auth.sessions
  WHERE id = p_session_id
    AND user_id = p_user_id;

  RETURN FOUND;
END;
$$;

ALTER FUNCTION public.revoke_user_session(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.revoke_user_session(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_session(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_other_user_sessions(
  p_user_id UUID,
  p_current_session_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted INTEGER := 0;
BEGIN
  DELETE FROM auth.sessions
  WHERE user_id = p_user_id
    AND id <> p_current_session_id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

ALTER FUNCTION public.revoke_other_user_sessions(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.revoke_other_user_sessions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_other_user_sessions(UUID, UUID) TO service_role;

-- Enforce mandatory AAL2 (`aal = 'aal2'`) on all RLS-enabled tables in
-- `public` for the `authenticated` role. `service_role` and `postgres`
-- (triggers / background workers / SECURITY DEFINER RPCs) are unaffected.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND rowsecurity = true
    ORDER BY tablename
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS "Require AAL2 authentication" ON public.%I',
      r.tablename
    );
    EXECUTE format(
      'CREATE POLICY "Require AAL2 authentication" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT auth.jwt() ->> ''aal'') = ''aal2'') WITH CHECK ((SELECT auth.jwt() ->> ''aal'') = ''aal2'')',
      r.tablename
    );
  END LOOP;
END
$$;
