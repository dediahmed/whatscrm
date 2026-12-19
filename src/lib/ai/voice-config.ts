import type { SupabaseClient } from '@supabase/supabase-js'
import { secretDb } from '@/lib/supabase/secret-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import {
  clampVoiceSettings,
  ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
  type ElevenLabsVoiceSettings,
} from './elevenlabs'

export type AutoReplyVoiceMode =
  | 'off'
  | 'voice_only'
  | 'mirror_customer_voice'
  | 'voice_and_text'

export const AUTO_REPLY_VOICE_MODES: readonly AutoReplyVoiceMode[] = [
  'off',
  'voice_only',
  'mirror_customer_voice',
  'voice_and_text',
] as const

export function isAutoReplyVoiceMode(value: unknown): value is AutoReplyVoiceMode {
  return (
    typeof value === 'string' &&
    (AUTO_REPLY_VOICE_MODES as readonly string[]).includes(value)
  )
}

export interface AiVoiceConfig {
  accountId: string
  apiKey: string
  modelId: string
  voiceId: string
  voiceName: string | null
  voiceSettings: ElevenLabsVoiceSettings
  outputFormat: string
  isActive: boolean
  autoReplyVoiceMode: AutoReplyVoiceMode
  audioTagsEnabled: boolean
  maxChars: number
  transcribeInbound: boolean
}

export interface PublicAiVoiceConfig {
  provider: 'elevenlabs'
  has_key: boolean
  model_id: string
  voice_id: string
  voice_name: string | null
  voice_settings: ElevenLabsVoiceSettings
  output_format: string
  is_active: boolean
  auto_reply_voice_mode: AutoReplyVoiceMode
  audio_tags_enabled: boolean
  max_chars: number
  transcribe_inbound: boolean
  updated_at?: string
}

interface AiVoiceConfigRow {
  provider: 'elevenlabs'
  api_key: string
  model_id: string
  voice_id: string
  voice_name: string | null
  voice_settings: Record<string, unknown> | null
  output_format: string | null
  is_active: boolean
  auto_reply_voice_mode: string
  audio_tags_enabled: boolean
  max_chars: number
  transcribe_inbound: boolean
  updated_at?: string
}

const VOICE_CONFIG_COLUMNS =
  'provider, api_key, model_id, voice_id, voice_name, voice_settings, output_format, is_active, auto_reply_voice_mode, audio_tags_enabled, max_chars, transcribe_inbound, updated_at'

function voiceKeyAad(accountId: string): string {
  return `ai-voice-key:${accountId}`
}

function clampMaxChars(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 800
  return Math.min(2500, Math.max(100, Math.floor(n)))
}

/**
 * Load and decrypt the account's ElevenLabs voice config for server-side synthesis/STT.
 * Returns `null` when no row or no stored key exists. Throws if decryption fails.
 */
export async function loadVoiceConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<AiVoiceConfig | null> {
  const { data, error } = await secretDb(db)
    .from('ai_voice_configs')
    .select(VOICE_CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as AiVoiceConfigRow
  if (!row.api_key) return null

  const apiKey = decrypt(row.api_key, {
    aad: voiceKeyAad(accountId),
    allowLegacy: false,
  })

  return {
    accountId,
    apiKey,
    modelId: row.model_id || 'eleven_v4_turbo',
    voiceId: row.voice_id,
    voiceName: row.voice_name ?? null,
    voiceSettings: clampVoiceSettings(row.voice_settings),
    outputFormat: row.output_format || ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
    isActive: Boolean(row.is_active),
    autoReplyVoiceMode: isAutoReplyVoiceMode(row.auto_reply_voice_mode)
      ? row.auto_reply_voice_mode
      : 'off',
    audioTagsEnabled: row.audio_tags_enabled !== false,
    maxChars: clampMaxChars(row.max_chars),
    transcribeInbound: row.transcribe_inbound !== false,
  }
}

/** Load the safe, key-free public projection of the account's voice config for UI display. */
export async function loadPublicVoiceConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<PublicAiVoiceConfig | null> {
  const { data, error } = await secretDb(db)
    .from('ai_voice_configs')
    .select(VOICE_CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as AiVoiceConfigRow
  return {
    provider: 'elevenlabs',
    has_key: Boolean(row.api_key),
    model_id: row.model_id || 'eleven_v4_turbo',
    voice_id: row.voice_id,
    voice_name: row.voice_name ?? null,
    voice_settings: clampVoiceSettings(row.voice_settings),
    output_format: row.output_format || ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
    is_active: Boolean(row.is_active),
    auto_reply_voice_mode: isAutoReplyVoiceMode(row.auto_reply_voice_mode)
      ? row.auto_reply_voice_mode
      : 'off',
    audio_tags_enabled: row.audio_tags_enabled !== false,
    max_chars: clampMaxChars(row.max_chars),
    transcribe_inbound: row.transcribe_inbound !== false,
    updated_at: row.updated_at,
  }
}

export interface UpsertVoiceConfigInput {
  accountId: string
  userId: string
  apiKey?: string | null
  modelId: string
  voiceId: string
  voiceName?: string | null
  voiceSettings?: Partial<ElevenLabsVoiceSettings> | null
  outputFormat?: string
  isActive?: boolean
  autoReplyVoiceMode?: AutoReplyVoiceMode
  audioTagsEnabled?: boolean
  maxChars?: number
  transcribeInbound?: boolean
}

/**
 * Create or update the account's ElevenLabs voice config, encrypting `apiKey`
 * with account-scoped AAD (`ai-voice-key:${accountId}`). When `apiKey` is
 * omitted, reuses the existing stored encrypted key.
 */
export async function upsertVoiceConfig(
  db: SupabaseClient,
  input: UpsertVoiceConfigInput,
): Promise<void> {
  const client = secretDb(db)
  const { data: existing, error: fetchErr } = await client
    .from('ai_voice_configs')
    .select('id, api_key')
    .eq('account_id', input.accountId)
    .maybeSingle()

  if (fetchErr) throw fetchErr

  const rawKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  let encryptedKey: string | null = null
  if (rawKey) {
    encryptedKey = encrypt(rawKey, voiceKeyAad(input.accountId))
  } else if (!existing?.api_key) {
    throw new Error('ElevenLabs API key is required')
  }

  const shared = {
    provider: 'elevenlabs' as const,
    model_id: input.modelId,
    voice_id: input.voiceId,
    voice_name: input.voiceName ?? null,
    voice_settings: clampVoiceSettings(input.voiceSettings),
    output_format: input.outputFormat || ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
    is_active: Boolean(input.isActive),
    auto_reply_voice_mode: isAutoReplyVoiceMode(input.autoReplyVoiceMode)
      ? input.autoReplyVoiceMode
      : 'off',
    audio_tags_enabled: input.audioTagsEnabled ?? true,
    max_chars: clampMaxChars(input.maxChars),
    transcribe_inbound: input.transcribeInbound ?? true,
  }

  if (existing) {
    const payload = encryptedKey ? { ...shared, api_key: encryptedKey } : shared
    const { error: upErr } = await client
      .from('ai_voice_configs')
      .update(payload)
      .eq('account_id', input.accountId)
    if (upErr) throw upErr
  } else {
    const { error: insErr } = await client.from('ai_voice_configs').insert({
      account_id: input.accountId,
      created_by: input.userId,
      api_key: encryptedKey!,
      ...shared,
    })
    if (insErr) throw insErr
  }
}

/** Delete the account's ElevenLabs voice configuration row. */
export async function deleteVoiceConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<void> {
  const { error } = await secretDb(db)
    .from('ai_voice_configs')
    .delete()
    .eq('account_id', accountId)
  if (error) throw error
}
