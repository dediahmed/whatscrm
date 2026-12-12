-- ============================================================
-- 064_ai_google_and_playground_history.sql
--
-- 1. Allow 'google' (Gemini) as a native AI provider in ai_configs
--    and ai_usage_log.
-- 2. Add per-user, account-scoped Playground conversation history
--    tables (`ai_playground_sessions` & `ai_playground_messages`)
--    with strict AAL2 + tenant-isolation RLS & triggers.
-- ============================================================

-- 1. Google (Gemini) provider constraints
ALTER TABLE public.ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_provider_check;

ALTER TABLE public.ai_configs
  ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'google', 'openai_compatible'));

ALTER TABLE public.ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;

ALTER TABLE public.ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'google', 'openai_compatible'));

-- 2. Playground conversation history tables
CREATE TABLE IF NOT EXISTS public.ai_playground_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title           text NOT NULL DEFAULT 'New conversation',
  provider        text,
  model           text,
  message_count   integer NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_playground_sessions_account_user_recent
  ON public.ai_playground_sessions (account_id, user_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_playground_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES public.ai_playground_sessions(id) ON DELETE CASCADE,
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('user', 'assistant')),
  content     text NOT NULL,
  handoff     boolean NOT NULL DEFAULT false,
  provider    text,
  model       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_playground_messages_session_created
  ON public.ai_playground_messages (session_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_ai_playground_messages_account_id
  ON public.ai_playground_messages (account_id);

-- 3. Integrity & updated_at triggers
CREATE OR REPLACE FUNCTION public.update_ai_playground_sessions_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_playground_sessions_updated_at ON public.ai_playground_sessions;
CREATE TRIGGER ai_playground_sessions_updated_at
  BEFORE UPDATE ON public.ai_playground_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_playground_sessions_updated_at();
REVOKE ALL ON FUNCTION public.update_ai_playground_sessions_updated_at() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_ai_playground_message_same_account_fk()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_playground_sessions s
    WHERE s.id = NEW.session_id
      AND s.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'Playground message references session in another account'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_playground_messages_same_account_fk ON public.ai_playground_messages;
CREATE TRIGGER ai_playground_messages_same_account_fk
  BEFORE INSERT OR UPDATE OF session_id, account_id ON public.ai_playground_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ai_playground_message_same_account_fk();
REVOKE ALL ON FUNCTION public.enforce_ai_playground_message_same_account_fk() FROM PUBLIC, anon, authenticated;

-- 4. RLS & privileges
ALTER TABLE public.ai_playground_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_playground_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ai_playground_sessions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_playground_sessions TO authenticated;
GRANT ALL ON TABLE public.ai_playground_sessions TO service_role;

REVOKE ALL ON TABLE public.ai_playground_messages FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON TABLE public.ai_playground_messages TO authenticated;
GRANT ALL ON TABLE public.ai_playground_messages TO service_role;

-- Mandatory AAL2 enforcement (RESTRICTIVE)
DROP POLICY IF EXISTS "Require AAL2 authentication" ON public.ai_playground_sessions;
CREATE POLICY "Require AAL2 authentication"
  ON public.ai_playground_sessions
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK ((SELECT auth.jwt() ->> 'aal') = 'aal2');

DROP POLICY IF EXISTS "Require AAL2 authentication" ON public.ai_playground_messages;
CREATE POLICY "Require AAL2 authentication"
  ON public.ai_playground_messages
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK ((SELECT auth.jwt() ->> 'aal') = 'aal2');

-- Permissive session policies (agent+ owner of the session inside their account)
DROP POLICY IF EXISTS ai_playground_sessions_select ON public.ai_playground_sessions;
CREATE POLICY ai_playground_sessions_select
  ON public.ai_playground_sessions
  FOR SELECT
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS ai_playground_sessions_insert ON public.ai_playground_sessions;
CREATE POLICY ai_playground_sessions_insert
  ON public.ai_playground_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS ai_playground_sessions_update ON public.ai_playground_sessions;
CREATE POLICY ai_playground_sessions_update
  ON public.ai_playground_sessions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  )
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS ai_playground_sessions_delete ON public.ai_playground_sessions;
CREATE POLICY ai_playground_sessions_delete
  ON public.ai_playground_sessions
  FOR DELETE
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

-- Permissive message policies
DROP POLICY IF EXISTS ai_playground_messages_select ON public.ai_playground_messages;
CREATE POLICY ai_playground_messages_select
  ON public.ai_playground_messages
  FOR SELECT
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.ai_playground_sessions s
      WHERE s.id = ai_playground_messages.session_id
        AND s.account_id = ai_playground_messages.account_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_playground_messages_insert ON public.ai_playground_messages;
CREATE POLICY ai_playground_messages_insert
  ON public.ai_playground_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.ai_playground_sessions s
      WHERE s.id = ai_playground_messages.session_id
        AND s.account_id = ai_playground_messages.account_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_playground_messages_delete ON public.ai_playground_messages;
CREATE POLICY ai_playground_messages_delete
  ON public.ai_playground_messages
  FOR DELETE
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.ai_playground_sessions s
      WHERE s.id = ai_playground_messages.session_id
        AND s.account_id = ai_playground_messages.account_id
        AND s.user_id = (SELECT auth.uid())
    )
  );
