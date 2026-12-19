import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import {
  clampVoiceSettings,
  ELEVENLABS_MAX_CHARS,
  ElevenLabsError,
  stripVoiceAudioTags,
  synthesizeSpeech,
  uploadTtsAudioToStorage,
  validateVoiceOrModelId,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'
import { logVoiceUsage } from '@/lib/ai/voice-usage'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * POST /api/ai/voice/generate  (agent+)
 *
 * Synthesize an inbox voice note (<=2500 chars), upload to `chat-media` as
 * `audio/ogg`, and return `{ mediaUrl, path, transcript, characters, latencyMs }`.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-voice-gen:${accountId}`, RATE_LIMITS.aiVoiceAccount)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400, headers: NO_STORE },
      )
    }

    const rawText = typeof body.text === 'string' ? body.text.trim() : ''
    if (!rawText) {
      return NextResponse.json(
        { error: 'Text is required' },
        { status: 400, headers: NO_STORE },
      )
    }
    if (rawText.length > ELEVENLABS_MAX_CHARS) {
      return NextResponse.json(
        { error: `Text must be ${ELEVENLABS_MAX_CHARS} characters or fewer` },
        { status: 400, headers: NO_STORE },
      )
    }

    const config = await loadVoiceConfig(supabase, accountId).catch(() => null)
    if (!config?.apiKey || !config.isActive) {
      return NextResponse.json(
        { error: 'ElevenLabs voice is not configured or is disabled' },
        { status: 400, headers: NO_STORE },
      )
    }

    let conversationId: string | null = null
    if (typeof body.conversation_id === 'string' && body.conversation_id.trim()) {
      const candidateId = body.conversation_id.trim()
      const { data: conv } = await supabase
        .from('conversations')
        .select('id')
        .eq('id', candidateId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!conv) {
        return NextResponse.json(
          { error: 'Conversation not found' },
          { status: 404, headers: NO_STORE },
        )
      }
      conversationId = conv.id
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

    const transcript = stripVoiceAudioTags(rawText) || rawText
    const synthText = config.audioTagsEnabled ? rawText : transcript

    try {
      const result = await synthesizeSpeech({
        apiKey: config.apiKey,
        voiceId,
        modelId,
        text: synthText,
        voiceSettings,
        outputFormat: config.outputFormat,
      })

      const uploaded = await uploadTtsAudioToStorage(accountId, result.buffer)

      void logVoiceUsage({
        accountId,
        conversationId,
        source: 'inbox',
        model: modelId,
        voiceId,
        characters: result.characters,
        latencyMs: result.latencyMs,
        status: 'ok',
      })

      return NextResponse.json(
        {
          mediaUrl: uploaded.publicUrl,
          path: uploaded.path,
          transcript,
          characters: result.characters,
          latencyMs: result.latencyMs,
        },
        { headers: NO_STORE },
      )
    } catch (err) {
      const status = err instanceof ElevenLabsError && err.status >= 400 && err.status < 500 ? 400 : 502
      const code = err instanceof ElevenLabsError ? err.code || `http_${err.status}` : 'generate_failed'

      void logVoiceUsage({
        accountId,
        conversationId,
        source: 'inbox',
        model: modelId,
        voiceId,
        characters: synthText.length,
        latencyMs: 0,
        status: 'failed',
        errorCode: code,
      })

      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Voice generation failed' },
        { status, headers: NO_STORE },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
