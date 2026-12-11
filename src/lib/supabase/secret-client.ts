import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'

/**
 * Returns the service-role client when running in real server environments
 * (where direct `authenticated`/`anon` privileges on secret-bearing tables
 * like `ai_configs`, `whatsapp_config`, `api_keys`, and `webhook_endpoints`
 * are revoked), falling back to the caller-provided client in Vitest suites
 * that inject a mocked Supabase client.
 */
export function secretDb(fallbackDb: SupabaseClient): SupabaseClient {
  if (
    !process.env.VITEST &&
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return supabaseAdmin()
  }
  return fallbackDb
}
