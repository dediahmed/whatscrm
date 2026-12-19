import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  clampVoiceSettings,
  ElevenLabsError,
  synthesizeSpeech,
  validateVoiceOrModelId,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'
import { logVoiceUsage } from '@/lib/ai/voice-usage'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const
const PREVIEW_MAX_CHARS = 300

/**
 * POST /api/ai/voice/preview  (agent+)
 *
 * Synthesizes a short (<=300 char) preview clip and streams `audio/ogg`
 * binary bytes directly to the browser without uploading to storage.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-voice-preview:${userId}`, RATE_LIMITS.aiVoicePreview)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400, headers: NO_STORE },
      )
    }

    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) {
      return NextResponse.json(
        { error: 'Preview text is required' },
        { status: 400, headers: NO_STORE },
      )
    }
    if (text.length > PREVIEW_MAX_CHARS) {
      return NextResponse.json(
        { error: `Preview text must be ${PREVIEW_MAX_CHARS} characters or fewer` },
        { status: 400, headers: NO_STORE },
      )
    }

    const config = await loadVoiceConfig(supabase, accountId).catch(() => null)
    if (!config?.apiKey) {
      return NextResponse.json(
        { error: 'ElevenLabs voice is not configured' },
        { status: 400, headers: NO_STORE },
      )
    }

    const voiceId =
      typeof body.voice_id === 'string' && body.voice_id.trim()
        ? body.voice_id.trim()
        : config.voiceId
    const modelId =
      typeof body.model_id === 'string' && body.model_id.trim()
        ? body.model_id.trim()
        : config.modelId

    if (!validateVoiceOrModelId(voiceId)) {
      return NextResponse.json(
        { error: 'Invalid ElevenLabs voice_id' },
        { status: 400, headers: NO_STORE },
      )
    }
    if (!validateVoiceOrModelId(modelId)) {
      return NextResponse.json(
        { error: 'Invalid ElevenLabs model_id' },
        { status: 400, headers: NO_STORE },
      )
    }

    const voiceSettings =
      body.voice_settings && typeof body.voice_settings === 'object'
        ? clampVoiceSettings(body.voice_settings as Record<string, unknown>)
        : config.voiceSettings

    try {
      const result = await synthesizeSpeech({
        apiKey: config.apiKey,
        voiceId,
        modelId,
        text,
        voiceSettings,
        outputFormat: config.outputFormat,
      })

      void logVoiceUsage({
        accountId,
        conversationId: null,
        source: 'preview',
        model: modelId,
        voiceId,
        characters: result.characters,
        latencyMs: result.latencyMs,
        status: 'ok',
      })

      return new NextResponse(new Uint8Array(result.buffer), {
        status: 200,
        headers: {
          'Content-Type': 'audio/ogg',
          'Cache-Control': 'private, no-store',
          'X-Voice-Characters': String(result.characters),
          'X-Voice-Latency-Ms': String(result.latencyMs),
        },
      })
    } catch (err) {
      const status = err instanceof ElevenLabsError && err.status >= 400 && err.status < 500 ? 400 : 502
      const code = err instanceof ElevenLabsError ? err.code || `http_${err.status}` : 'preview_failed'

      void logVoiceUsage({
        accountId,
        conversationId: null,
        source: 'preview',
        model: modelId,
        voiceId,
        characters: text.length,
        latencyMs: 0,
        status: 'failed',
        errorCode: code,
      })

      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Preview synthesis failed' },
        { status, headers: NO_STORE },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
