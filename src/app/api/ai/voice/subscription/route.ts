import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  ElevenLabsError,
  fetchElevenLabsSubscription,
  type ElevenLabsSubscription,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const
const SUBSCRIPTION_CACHE_TTL_MS = 60_000
const subscriptionCache = new Map<
  string,
  { subscription: ElevenLabsSubscription; expiresAt: number }
>()

/**
 * GET /api/ai/voice/subscription  (admin+)
 *
 * Returns the ElevenLabs character quota / tier for the account's configured
 * API key, cached in-memory for 60s per account (pass `?refresh=1` to bypass).
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-voice-sub:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const config = await loadVoiceConfig(supabase, accountId).catch(() => null)
    if (!config?.apiKey) {
      subscriptionCache.delete(accountId)
      return NextResponse.json(
        { configured: false, subscription: null },
        { headers: NO_STORE },
      )
    }

    const url = new URL(request.url)
    const forceRefresh = url.searchParams.get('refresh') === '1'
    const now = Date.now()
    const cached = !forceRefresh ? subscriptionCache.get(accountId) : undefined
    if (cached && cached.expiresAt > now) {
      return NextResponse.json(
        { configured: true, subscription: cached.subscription, cached: true },
        { headers: NO_STORE },
      )
    }

    try {
      const subscription = await fetchElevenLabsSubscription(config.apiKey)
      subscriptionCache.set(accountId, {
        subscription,
        expiresAt: now + SUBSCRIPTION_CACHE_TTL_MS,
      })
      return NextResponse.json(
        { configured: true, subscription, cached: false },
        { headers: NO_STORE },
      )
    } catch (err) {
      if (err instanceof ElevenLabsError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: err.status === 401 || err.status === 403 ? 400 : 502, headers: NO_STORE },
        )
      }
      console.error('[ai/voice/subscription GET] error:', err)
      return NextResponse.json(
        { error: 'Failed to load ElevenLabs subscription' },
        { status: 502, headers: NO_STORE },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
