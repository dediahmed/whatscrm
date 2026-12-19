import { supabaseAdmin } from '@/lib/supabase/admin'

export type VoiceUsageSource =
  | 'auto_reply'
  | 'inbox'
  | 'flow'
  | 'automation'
  | 'preview'
  | 'transcribe'

export type VoiceUsageStatus = 'ok' | 'failed' | 'fallback'

export interface LogVoiceUsageInput {
  accountId: string
  conversationId?: string | null
  source: VoiceUsageSource
  model: string
  voiceId?: string | null
  characters?: number
  audioSeconds?: number
  latencyMs?: number
  status: VoiceUsageStatus
  errorCode?: string | null
  fallbackToText?: boolean
}

/**
 * Best-effort append to `ai_voice_usage_log` via `supabaseAdmin()`.
 * Never throws so voice synthesis/STT errors or telemetry failures
 * never break the caller's response or text fallback.
 */
export async function logVoiceUsage(input: LogVoiceUsageInput): Promise<void> {
  try {
    const { error } = await supabaseAdmin()
      .from('ai_voice_usage_log')
      .insert({
        account_id: input.accountId,
        conversation_id: input.conversationId ?? null,
        source: input.source,
        provider: 'elevenlabs',
        model: input.model || 'eleven_v4_turbo',
        voice_id: input.voiceId ?? null,
        characters: Math.max(0, Math.floor(input.characters ?? 0)),
        audio_seconds: Math.max(0, Number((input.audioSeconds ?? 0).toFixed(2))),
        latency_ms: Math.max(0, Math.floor(input.latencyMs ?? 0)),
        status: input.status,
        error_code: input.errorCode ?? null,
        fallback_to_text: Boolean(input.fallbackToText),
      })
    if (error) {
      console.error('[ai voice usage] log insert failed:', error)
    }
  } catch (err) {
    console.error('[ai voice usage] log insert threw:', err)
  }
}
