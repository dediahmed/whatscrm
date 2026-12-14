import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import { AI_PROVIDER_MODELS } from '@/lib/ai/models'
import { fetchLiveProviderModels, type LiveModelsResult } from '@/lib/ai/list-models'
import { listConnectedProviders, loadProviderCredential } from '@/lib/ai/provider-credentials'
import { isAiProvider, type AiProvider } from '@/lib/ai/types'

/**
 * GET /api/ai/models[?provider=anthropic]
 *
 * Returns live model catalogs for connected providers (falling back to the
 * static defaults if a provider endpoint is unavailable). Keys stay strictly
 * server-side.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-models:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const url = new URL(request.url)
    const providerParam = url.searchParams.get('provider')
    let requestedProvider: AiProvider | null = null
    if (providerParam !== null) {
      if (!isAiProvider(providerParam)) {
        return NextResponse.json({ error: 'Unsupported provider' }, { status: 400 })
      }
      requestedProvider = providerParam
    }

    const connected = await listConnectedProviders(supabase, accountId)
    const targets = requestedProvider
      ? connected.filter((cp) => cp.provider === requestedProvider)
      : connected

    const entries = await Promise.all(
      targets.map(async (cp) => {
        const cred = await loadProviderCredential(supabase, accountId, cp.provider)
        if (!cred) {
          const fallback: LiveModelsResult = {
            models: [...(AI_PROVIDER_MODELS[cp.provider] ?? [])],
            source: 'fallback',
          }
          return [cp.provider, fallback] as const
        }
        const res = await fetchLiveProviderModels({
          provider: cp.provider,
          apiKey: cred.apiKey,
          baseUrl: cred.baseUrl,
        })
        return [cp.provider, res] as const
      }),
    )

    const providers: Record<string, LiveModelsResult> = Object.fromEntries(entries)
    if (requestedProvider && !providers[requestedProvider]) {
      providers[requestedProvider] = {
        models: [...(AI_PROVIDER_MODELS[requestedProvider] ?? [])],
        source: 'fallback',
      }
    }

    return NextResponse.json(
      { providers },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/models  (admin+)
 *
 * Fetches live models for a specific provider using either an unsaved API key
 * entered in the setup form or the stored encrypted key for that provider.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-models-admin:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as {
      provider?: unknown
      api_key?: unknown
      base_url?: unknown
    } | null

    if (!body || !isAiProvider(body.provider)) {
      return NextResponse.json({ error: 'Invalid AI provider' }, { status: 400 })
    }

    const provider = body.provider
    let apiKey =
      typeof body.api_key === 'string' && body.api_key.trim()
        ? body.api_key.trim()
        : null
    let baseUrl =
      typeof body.base_url === 'string' && body.base_url.trim()
        ? body.base_url.trim()
        : null

    if (!apiKey || (provider === 'openai_compatible' && !baseUrl)) {
      const stored = await loadProviderCredential(supabase, accountId, provider)
      if (!apiKey) apiKey = stored?.apiKey ?? null
      if (provider === 'openai_compatible' && !baseUrl) {
        baseUrl = stored?.baseUrl ?? null
      }
    }

    if (!apiKey) {
      return NextResponse.json(
        {
          provider,
          models: [...(AI_PROVIDER_MODELS[provider] ?? [])],
          source: 'fallback' as const,
        },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const result = await fetchLiveProviderModels({ provider, apiKey, baseUrl })
    return NextResponse.json(
      { provider, ...result },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
