import { createClient } from '@/lib/supabase/server';
import { DEFAULT_CURRENCY } from '@/lib/currency';
import { isAccountRole } from '@/lib/auth/roles';
import type { AccountSummary, InitialAuthState, Profile } from '@/hooks/use-auth';

/**
 * Resolves the authenticated user, profile, and account summary on the server
 * for initial SSR hydration of AuthProvider. Returns null on unauthenticated
 * requests or errors so the client provider falls back cleanly.
 */
export async function loadInitialAuth(): Promise<InitialAuthState | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) return null;

    const { data: profileRow, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, email, avatar_url, account_id, account_role')
      .eq('user_id', user.id)
      .maybeSingle();

    if (profileError || !profileRow) {
      return { user, profile: null, account: null };
    }

    let account: AccountSummary | null = null;
    if (profileRow.account_id) {
      const { data: accountRow } = await supabase
        .from('accounts')
        .select('id, name, default_currency')
        .eq('id', profileRow.account_id)
        .maybeSingle();

      if (accountRow) {
        account = {
          id: accountRow.id,
          name: accountRow.name,
          default_currency: accountRow.default_currency ?? DEFAULT_CURRENCY,
        };
      }
    }

    const profile: Profile = {
      id: profileRow.id,
      full_name: profileRow.full_name,
      email: profileRow.email,
      avatar_url: profileRow.avatar_url,
      account_id: profileRow.account_id ?? null,
      account_role: isAccountRole(profileRow.account_role)
        ? profileRow.account_role
        : null,
    };

    return { user, profile, account };
  } catch {
    return null;
  }
}
