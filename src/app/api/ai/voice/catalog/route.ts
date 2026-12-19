import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  ElevenLabsError,
  FALLBACK_ELEVENLABS_MODELS,
  fetchElevenLabsModels,
  fetchElevenLabsVoices,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * GET /api/ai/voice/catalog  (member+)
 *
 * Returns available ElevenLabs TTS models (v4 prioritized) and voices for the
 * account's configured key, or fallback models with an empty voice list if
 * no key is configured.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    const limit = checkRateLimit(`ai-voice-catalog:${accountId}`, RATE_LIMITS.aiVoiceAccount)
    if (!limit.success) return rateLimitResponse(limit)

    const config = await loadVoiceConfig(supabase, accountId).catch(() => null)
    if (!config?.apiKey) {
      return NextResponse.json(
        {
          has_key: false,
          models: [...FALLBACK_ELEVENLABS_MODELS],
          voices: [],
        },
        { headers: NO_STORE },
      )
    }

    const [models, voices] = await Promise.all([
      fetchElevenLabsModels(config.apiKey),
      fetchElevenLabsVoices(config.apiKey).catch(() => []),
    ])

    return NextResponse.json(
      { has_key: true, models, voices },
      { headers: NO_STORE },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/voice/catalog  (admin+)
 *
 * Fetches live ElevenLabs TTS models and voices using either a supplied unsaved
 * `api_key` or the stored encrypted key.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-voice-catalog-admin:${userId}`, RATE_LIMITS.adminAction)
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
      const [models, voices] = await Promise.all([
        fetchElevenLabsModels(apiKey),
        fetchElevenLabsVoices(apiKey),
      ])
      return NextResponse.json({ models, voices }, { headers: NO_STORE })
    } catch (err) {
      if (err instanceof ElevenLabsError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: 400, headers: NO_STORE },
        )
      }
      console.error('[ai/voice/catalog POST] unexpected error:', err)
      return NextResponse.json(
        { error: 'Failed to load ElevenLabs catalog' },
        { status: 400, headers: NO_STORE },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
