-- ============================================================
-- 066_ai_brain_and_providers.sql
--
-- 1. `ai_provider_credentials`: allow an account to store encrypted
--    API keys for multiple live AI providers simultaneously (OpenAI,
--    Anthropic Claude, Google Gemini, OpenAI-compatible).
-- 2. Extend `ai_playground_sessions` & `ai_playground_messages` with
--    reasoning effort, cumulative token counters, attachments metadata,
--    and CRM tool trace events.
-- 3. `ai_playground_actions`: human-in-the-loop approval queue for
--    instruction-driven CRM writes (template drafts, tags, notes, etc.).
-- 4. Update `redeem_invitation` to check new account-scoped tables.
-- ============================================================

-- 1. Multi-provider encrypted credentials (service_role only)
CREATE TABLE IF NOT EXISTS public.ai_provider_credentials (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('openai', 'anthropic', 'google', 'openai_compatible')),
  model       text NOT NULL,
  base_url    text,
  api_key     text NOT NULL,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, provider)
);

INSERT INTO public.ai_provider_credentials (account_id, provider, model, base_url, api_key, created_by)
SELECT account_id, provider, model, base_url, api_key, created_by
FROM public.ai_configs
WHERE api_key IS NOT NULL AND api_key <> ''
ON CONFLICT (account_id, provider) DO NOTHING;

CREATE OR REPLACE FUNCTION public.update_ai_provider_credentials_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_provider_credentials_updated_at ON public.ai_provider_credentials;
CREATE TRIGGER ai_provider_credentials_updated_at
  BEFORE UPDATE ON public.ai_provider_credentials
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_provider_credentials_updated_at();
REVOKE ALL ON FUNCTION public.update_ai_provider_credentials_updated_at() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.ai_provider_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ai_provider_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ai_provider_credentials TO service_role;

DROP POLICY IF EXISTS "Require AAL2 authentication" ON public.ai_provider_credentials;
CREATE POLICY "Require AAL2 authentication"
  ON public.ai_provider_credentials
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK ((SELECT auth.jwt() ->> 'aal') = 'aal2');

-- 2. Extend playground sessions & messages
ALTER TABLE public.ai_playground_sessions
  ADD COLUMN IF NOT EXISTS effort text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS total_prompt_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_completion_tokens integer NOT NULL DEFAULT 0;

ALTER TABLE public.ai_playground_sessions
  DROP CONSTRAINT IF EXISTS ai_playground_sessions_effort_check;
ALTER TABLE public.ai_playground_sessions
  ADD CONSTRAINT ai_playground_sessions_effort_check
  CHECK (effort IN ('low', 'medium', 'high'));

ALTER TABLE public.ai_playground_sessions
  DROP CONSTRAINT IF EXISTS ai_playground_sessions_total_prompt_tokens_check;
ALTER TABLE public.ai_playground_sessions
  ADD CONSTRAINT ai_playground_sessions_total_prompt_tokens_check
  CHECK (total_prompt_tokens >= 0);

ALTER TABLE public.ai_playground_sessions
  DROP CONSTRAINT IF EXISTS ai_playground_sessions_total_completion_tokens_check;
ALTER TABLE public.ai_playground_sessions
  ADD CONSTRAINT ai_playground_sessions_total_completion_tokens_check
  CHECK (total_completion_tokens >= 0);

ALTER TABLE public.ai_playground_messages
  ADD COLUMN IF NOT EXISTS effort text,
  ADD COLUMN IF NOT EXISTS attachments jsonb,
  ADD COLUMN IF NOT EXISTS tool_events jsonb;

-- 3. Approval queue for workspace brain write actions
CREATE TABLE IF NOT EXISTS public.ai_playground_actions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    uuid NOT NULL REFERENCES public.ai_playground_sessions(id) ON DELETE CASCADE,
  account_id    uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_name     text NOT NULL,
  title         text NOT NULL,
  summary       text NOT NULL,
  args          jsonb NOT NULL DEFAULT '{}'::jsonb,
  required_role text NOT NULL DEFAULT 'agent' CHECK (required_role IN ('agent', 'admin')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed')),
  result        jsonb,
  error_message text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  executed_at   timestamptz
);

CREATE INDEX IF NOT EXISTS idx_ai_playground_actions_session_created
  ON public.ai_playground_actions (session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_ai_playground_actions_account_user_status
  ON public.ai_playground_actions (account_id, user_id, status);

CREATE OR REPLACE FUNCTION public.enforce_ai_playground_action_same_account_fk()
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
    RAISE EXCEPTION 'Playground action references session in another account'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_playground_actions_same_account_fk ON public.ai_playground_actions;
CREATE TRIGGER ai_playground_actions_same_account_fk
  BEFORE INSERT OR UPDATE OF session_id, account_id ON public.ai_playground_actions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_ai_playground_action_same_account_fk();
REVOKE ALL ON FUNCTION public.enforce_ai_playground_action_same_account_fk() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.ai_playground_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ai_playground_actions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_playground_actions TO authenticated;
GRANT ALL ON TABLE public.ai_playground_actions TO service_role;

DROP POLICY IF EXISTS "Require AAL2 authentication" ON public.ai_playground_actions;
CREATE POLICY "Require AAL2 authentication"
  ON public.ai_playground_actions
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT auth.jwt() ->> 'aal') = 'aal2')
  WITH CHECK ((SELECT auth.jwt() ->> 'aal') = 'aal2');

DROP POLICY IF EXISTS ai_playground_actions_select ON public.ai_playground_actions;
CREATE POLICY ai_playground_actions_select
  ON public.ai_playground_actions
  FOR SELECT
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS ai_playground_actions_insert ON public.ai_playground_actions;
CREATE POLICY ai_playground_actions_insert
  ON public.ai_playground_actions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS ai_playground_actions_update ON public.ai_playground_actions;
CREATE POLICY ai_playground_actions_update
  ON public.ai_playground_actions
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

DROP POLICY IF EXISTS ai_playground_actions_delete ON public.ai_playground_actions;
CREATE POLICY ai_playground_actions_delete
  ON public.ai_playground_actions
  FOR DELETE
  TO authenticated
  USING (
    public.is_account_member(account_id, 'agent')
    AND user_id = (SELECT auth.uid())
  );

-- 4. Update redeem_invitation domain-data check for new account-scoped tables
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE((SELECT auth.jwt() ->> 'aal'), '') <> 'aal2' THEN
    RAISE EXCEPTION 'Two-factor authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  PERFORM 1
  FROM accounts
  WHERE id IN (v_old_account_id, v_inv.account_id)
  ORDER BY id
  FOR UPDATE;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_provider_credentials WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_playground_sessions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_playground_messages WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_playground_actions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM google_sheets_integrations WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
