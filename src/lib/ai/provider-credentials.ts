import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { secretDb } from '@/lib/supabase/secret-client'
import type { AiProvider } from './types'

export interface ConnectedProviderSummary {
  provider: AiProvider
  model: string
  base_url: string | null
}

export interface DecryptedProviderCredential {
  provider: AiProvider
  model: string
  baseUrl: string | null
  apiKey: string
}

function providerAad(accountId: string, provider: AiProvider): string {
  return `ai-provider-key:${accountId}:${provider}`
}

function legacyConfigAad(accountId: string): string {
  return `ai-config-key:${accountId}`
}

function decryptProviderSecret(
  ciphertext: string,
  accountId: string,
  provider: AiProvider,
): string {
  try {
    return decrypt(ciphertext, { aad: providerAad(accountId, provider) })
  } catch {
    return decrypt(ciphertext, { aad: legacyConfigAad(accountId) })
  }
}

/**
 * List connected AI providers for an account (provider, model, base_url only —
 * NEVER returns keys). Merges `ai_provider_credentials` with `ai_configs` fallback
 * so pre-existing single-provider configs appear immediately.
 */
export async function listConnectedProviders(
  db: SupabaseClient,
  accountId: string,
): Promise<ConnectedProviderSummary[]> {
  try {
    const client = secretDb(db)
    const [{ data: rows, error }, { data: primary }] = await Promise.all([
      client
        .from('ai_provider_credentials')
        .select('provider, model, base_url')
        .eq('account_id', accountId),
      client
        .from('ai_configs')
        .select('provider, model, base_url, api_key')
        .eq('account_id', accountId)
        .maybeSingle(),
    ])

    const byProvider = new Map<AiProvider, ConnectedProviderSummary>()
    if (!error && Array.isArray(rows)) {
      for (const row of rows as ConnectedProviderSummary[]) {
        byProvider.set(row.provider, {
          provider: row.provider,
          model: row.model,
          base_url: row.base_url ?? null,
        })
      }
    }

    if (primary && (primary as { api_key?: string }).api_key) {
      const p = primary as ConnectedProviderSummary
      if (!byProvider.has(p.provider)) {
        byProvider.set(p.provider, {
          provider: p.provider,
          model: p.model,
          base_url: p.base_url ?? null,
        })
      }
    }

    return Array.from(byProvider.values())
  } catch {
    return []
  }
}

/**
 * Load and decrypt the credentials for a specific connected provider.
 * Returns null if the provider is not configured for this account.
 */
export async function loadProviderCredential(
  db: SupabaseClient,
  accountId: string,
  provider: AiProvider,
): Promise<DecryptedProviderCredential | null> {
  try {
    const client = secretDb(db)
    const { data: row } = await client
      .from('ai_provider_credentials')
      .select('provider, model, base_url, api_key')
      .eq('account_id', accountId)
      .eq('provider', provider)
      .maybeSingle()

    if (
      row &&
      (row as { api_key?: string; provider?: AiProvider }).api_key &&
      (row as { provider?: AiProvider }).provider === provider
    ) {
      const r = row as { provider: AiProvider; model: string; base_url: string | null; api_key: string }
      return {
        provider: r.provider,
        model: r.model,
        baseUrl: r.base_url ?? null,
        apiKey: decryptProviderSecret(r.api_key, accountId, provider),
      }
    }
  } catch {
    // Fall through to primary ai_configs lookup (and preserves minimal unit-test mocks).
  }

  try {
    const client = secretDb(db)
    const { data: primary } = await client
      .from('ai_configs')
      .select('provider, model, base_url, api_key')
      .eq('account_id', accountId)
      .eq('provider', provider)
      .maybeSingle()

    if (
      !primary ||
      !(primary as { api_key?: string }).api_key ||
      (primary as { provider?: AiProvider }).provider !== provider
    ) {
      return null
    }
    const p = primary as { provider: AiProvider; model: string; base_url: string | null; api_key: string }
    return {
      provider: p.provider,
      model: p.model,
      baseUrl: p.base_url ?? null,
      apiKey: decryptProviderSecret(p.api_key, accountId, provider),
    }
  } catch {
    return null
  }
}

export async function upsertProviderCredential(
  db: SupabaseClient,
  args: {
    accountId: string
    userId: string
    provider: AiProvider
    model: string
    baseUrl: string | null
    plainApiKey: string
  },
): Promise<void> {
  try {
    const client = secretDb(db)
    const encryptedKey = encrypt(args.plainApiKey, providerAad(args.accountId, args.provider))
    const { error } = await client.from('ai_provider_credentials').upsert(
      {
        account_id: args.accountId,
        provider: args.provider,
        model: args.model,
        base_url: args.baseUrl,
        api_key: encryptedKey,
        created_by: args.userId,
      },
      { onConflict: 'account_id,provider' },
    )
    if (error) {
      console.error('[ai provider_credentials] upsert failed:', error)
    }
  } catch (err) {
    console.error('[ai provider_credentials] upsert threw:', err)
  }
}

export async function deleteProviderCredential(
  db: SupabaseClient,
  accountId: string,
  provider?: AiProvider,
): Promise<void> {
  try {
    const client = secretDb(db)
    const q = client
      .from('ai_provider_credentials')
      .delete()
      .eq('account_id', accountId)
    const { error } = provider ? await q.eq('provider', provider) : await q
    if (error) {
      console.error('[ai provider_credentials] delete failed:', error)
    }
  } catch (err) {
    console.error('[ai provider_credentials] delete threw:', err)
  }
}
