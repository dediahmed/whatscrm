import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  clampVoiceSettings,
  ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
  ElevenLabsError,
  fetchElevenLabsSubscription,
  validateVoiceOrModelId,
} from '@/lib/ai/elevenlabs'
import {
  deleteVoiceConfig,
  isAutoReplyVoiceMode,
  loadPublicVoiceConfig,
  loadVoiceConfig,
  upsertVoiceConfig,
} from '@/lib/ai/voice-config'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const
const OUTPUT_FORMAT_RE = /^[A-Za-z0-9_]{1,40}$/

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/**
 * GET /api/ai/voice/config
 *
 * Any account member may read the public voice configuration (no raw API key).
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const config = await loadPublicVoiceConfig(supabase, accountId)
    if (!config) {
      return NextResponse.json({ configured: false }, { headers: NO_STORE })
    }
    return NextResponse.json(
      { configured: true, ...config },
      { headers: NO_STORE },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/voice/config  (admin+)
 *
 * Save or update the account's ElevenLabs voice configuration. When a new
 * `api_key` is provided, it is validated against ElevenLabs before persisting.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-voice-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    const modelId =
      typeof body.model_id === 'string' && body.model_id.trim()
        ? body.model_id.trim()
        : 'eleven_v4_turbo'
    if (!validateVoiceOrModelId(modelId)) {
      return bad('Invalid ElevenLabs model_id')
    }

    const voiceId = typeof body.voice_id === 'string' ? body.voice_id.trim() : ''
    if (!validateVoiceOrModelId(voiceId)) {
      return bad('A valid ElevenLabs voice_id is required')
    }

    const voiceName =
      typeof body.voice_name === 'string' && body.voice_name.trim()
        ? body.voice_name.trim().slice(0, 120)
        : null

    const outputFormat =
      typeof body.output_format === 'string' && body.output_format.trim()
        ? body.output_format.trim()
        : ELEVENLABS_DEFAULT_OUTPUT_FORMAT
    if (!OUTPUT_FORMAT_RE.test(outputFormat)) {
      return bad('Invalid output_format')
    }

    const autoReplyVoiceMode =
      body.auto_reply_voice_mode !== undefined
        ? body.auto_reply_voice_mode
        : 'off'
    if (!isAutoReplyVoiceMode(autoReplyVoiceMode)) {
      return bad('Invalid auto_reply_voice_mode')
    }

    const isActive = body.is_active === true
    const audioTagsEnabled = body.audio_tags_enabled !== false
    const transcribeInbound = body.transcribe_inbound !== false

    let maxChars = Number(body.max_chars)
    if (!Number.isFinite(maxChars)) maxChars = 800
    maxChars = Math.min(2500, Math.max(100, Math.floor(maxChars)))

    const voiceSettings = clampVoiceSettings(
      body.voice_settings && typeof body.voice_settings === 'object'
        ? (body.voice_settings as Record<string, unknown>)
        : null,
    )

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    if (rawKey) {
      try {
        await fetchElevenLabsSubscription(rawKey)
      } catch (err) {
        if (err instanceof ElevenLabsError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400, headers: NO_STORE },
          )
        }
        return bad('Failed to validate ElevenLabs API key')
      }
    } else {
      const existing = await loadVoiceConfig(supabase, accountId).catch(() => null)
      if (!existing?.apiKey) {
        return bad('ElevenLabs API key is required')
      }
    }

    await upsertVoiceConfig(supabase, {
      accountId,
      userId,
      apiKey: rawKey || null,
      modelId,
      voiceId,
      voiceName,
      voiceSettings,
      outputFormat,
      isActive,
      autoReplyVoiceMode,
      audioTagsEnabled,
      maxChars,
      transcribeInbound,
    })

    const saved = await loadPublicVoiceConfig(supabase, accountId)
    return NextResponse.json(
      { success: true, config: saved },
      { headers: NO_STORE },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/voice/config  (admin+)
 *
 * Delete the account's ElevenLabs voice configuration and encrypted key.
 */
export async function DELETE() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-voice-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    await deleteVoiceConfig(supabase, accountId)
    return NextResponse.json({ success: true }, { headers: NO_STORE })
  } catch (err) {
    return toErrorResponse(err)
  }
}
