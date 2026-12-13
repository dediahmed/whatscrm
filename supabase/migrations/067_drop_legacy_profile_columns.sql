-- ============================================================
-- Drop legacy unused columns on public.profiles
--
-- 1. `profiles.role` (001_initial_schema.sql) was superseded by
--    `profiles.account_role` in 017_account_sharing.sql (which
--    explicitly flagged it for removal) and is no longer read
--    or written by any app code, trigger, RPC, or RLS policy.
-- 2. `profiles.beta_features` (011_profile_beta_features.sql)
--    was an early rollout flag that is no longer read or written
--    anywhere in the codebase or database functions.
--
-- Uses DROP COLUMN IF EXISTS (metadata-only in Postgres, no table
-- rewrite) with a bounded lock_timeout to avoid queueing behind
-- long-running queries.
-- ============================================================

SET lock_timeout = '5s';

ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS role,
  DROP COLUMN IF EXISTS beta_features;
