import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  ElevenLabsError,
  fetchElevenLabsSubscription,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * POST /api/ai/voice/test  (admin+)
 *
 * Validate an ElevenLabs API key (provided in body or stored encrypted on
 * the account) without saving it. Returns `{ ok: true, subscription }`.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-voice-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { api_key?: unknown } | null
    let apiKey =
      body && typeof body.api_key === 'string' && body.api_key.trim()
        ? body.api_key.trim()
        : ''

    if (!apiKey) {
      const existing = await loadVoiceConfig(supabase, accountId).catch(() => null)
      apiKey = existing?.apiKey ?? ''
    }

    if (!apiKey) {
      return NextResponse.json(
        { error: 'ElevenLabs API key is required' },
        { status: 400, headers: NO_STORE },
      )
    }

    try {
      const subscription = await fetchElevenLabsSubscription(apiKey)
      return NextResponse.json({ ok: true, subscription }, { headers: NO_STORE })
    } catch (err) {
      if (err instanceof ElevenLabsError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: 400, headers: NO_STORE },
        )
      }
      console.error('[ai/voice/test POST] unexpected error:', err)
      return NextResponse.json(
        { error: 'Failed to connect to ElevenLabs' },
        { status: 400, headers: NO_STORE },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
