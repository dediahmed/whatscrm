import crypto from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'

export const ELEVENLABS_API_BASE = 'https://api.elevenlabs.io/v1'
export const ELEVENLABS_DEFAULT_OUTPUT_FORMAT = 'opus_48000_64'
export const ELEVENLABS_MAX_CHARS = 2500

const VOICE_OR_MODEL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const OUTPUT_FORMAT_RE = /^[A-Za-z0-9_]{1,40}$/
const SINGLE_BRACKET_AUDIO_TAG_RE = /(?<!\[)\[[^\[\]]{1,40}\](?!\])/g

const MODEL_PRIORITY = [
  'eleven_v4_turbo',
  'eleven_v4',
  'eleven_v3',
  'eleven_multilingual_v2',
  'eleven_flash_v2_5',
] as const

export interface ElevenLabsVoiceSettings {
  stability: number
  similarity_boost: number
  style: number
  use_speaker_boost: boolean
  speed: number
}

export interface ElevenLabsModelOption {
  model_id: string
  name: string
  description?: string
  can_do_text_to_speech?: boolean
  can_use_style?: boolean
  can_use_speaker_boost?: boolean
  max_characters_request_free_user?: number
  max_characters_request_subscribed_user?: number
  languages?: Array<{ language_id: string; name: string }>
}

export interface ElevenLabsVoiceOption {
  voice_id: string
  name: string
  category?: string | null
  labels?: Record<string, string>
  preview_url?: string | null
}

export interface ElevenLabsSubscription {
  tier: string
  character_count: number
  character_limit: number
  can_extend_character_limit?: boolean
  next_character_count_reset_unix?: number | null
  status?: string
}

export const FALLBACK_ELEVENLABS_MODELS: readonly ElevenLabsModelOption[] = [
  {
    model_id: 'eleven_v4_turbo',
    name: 'Eleven v4 Turbo',
    description: 'Low-latency multilingual v4 text-to-speech with audio tags.',
    can_do_text_to_speech: true,
    can_use_style: true,
    can_use_speaker_boost: true,
  },
  {
    model_id: 'eleven_v4',
    name: 'Eleven v4',
    description: 'Flagship expressive v4 speech synthesis with audio tags.',
    can_do_text_to_speech: true,
    can_use_style: true,
    can_use_speaker_boost: true,
  },
  {
    model_id: 'eleven_v3',
    name: 'Eleven v3',
    description: 'Expressive multilingual synthesis with audio performance tags.',
    can_do_text_to_speech: true,
    can_use_style: true,
    can_use_speaker_boost: true,
  },
  {
    model_id: 'eleven_multilingual_v2',
    name: 'Eleven Multilingual v2',
    description: 'Stable lifelike speech across 29 languages.',
    can_do_text_to_speech: true,
    can_use_style: true,
    can_use_speaker_boost: true,
  },
  {
    model_id: 'eleven_flash_v2_5',
    name: 'Eleven Flash v2.5',
    description: 'Ultra-low latency speech across 32 languages.',
    can_do_text_to_speech: true,
    can_use_style: false,
    can_use_speaker_boost: true,
  },
] as const

export class ElevenLabsError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ElevenLabsError'
    this.status = status
    this.code = code
  }
}

/** Validate a voice_id or model_id against a strict safe character set. */
export function validateVoiceOrModelId(id: unknown): id is string {
  return typeof id === 'string' && VOICE_OR_MODEL_ID_RE.test(id)
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** Clamp voice settings into ElevenLabs' accepted numeric bounds with safe defaults. */
export function clampVoiceSettings(
  input?: Partial<ElevenLabsVoiceSettings> | Record<string, unknown> | null,
): ElevenLabsVoiceSettings {
  const src = input && typeof input === 'object' ? input : {}
  return {
    stability: clampNumber(src.stability, 0, 1, 0.5),
    similarity_boost: clampNumber(src.similarity_boost, 0, 1, 0.75),
    style: clampNumber(src.style, 0, 1, 0),
    use_speaker_boost: typeof src.use_speaker_boost === 'boolean' ? src.use_speaker_boost : true,
    speed: clampNumber(src.speed, 0.7, 1.2, 1.0),
  }
}

/**
 * Strip single-bracket audio performance cues (e.g. `[warmly]`, `[laughs]`)
 * for clean text transcripts while preserving double-bracket control sentinels
 * such as `[[HANDOFF]]` and `[[SEND_CATALOG]]`.
 */
export function stripVoiceAudioTags(text: string): string {
  if (!text) return ''
  return text
    .replace(SINGLE_BRACKET_AUDIO_TAG_RE, '')
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function parseElevenLabsError(response: Response, fallbackMessage: string): Promise<ElevenLabsError> {
  let message = fallbackMessage
  let code: string | undefined
  try {
    const json = (await response.json()) as {
      detail?: { status?: string; message?: string } | string
      message?: string
    }
    if (typeof json?.detail === 'string' && json.detail.trim()) {
      message = json.detail.trim()
    } else if (json?.detail && typeof json.detail === 'object') {
      if (typeof json.detail.message === 'string' && json.detail.message.trim()) {
        message = json.detail.message.trim()
      }
      if (typeof json.detail.status === 'string' && json.detail.status.trim()) {
        code = json.detail.status.trim()
      }
    } else if (typeof json?.message === 'string' && json.message.trim()) {
      message = json.message.trim()
    }
  } catch {
    // Response body wasn't JSON; keep fallback message.
  }
  return new ElevenLabsError(message, response.status, code)
}

function modelPriorityRank(modelId: string): number {
  const idx = MODEL_PRIORITY.indexOf(modelId as (typeof MODEL_PRIORITY)[number])
  return idx === -1 ? MODEL_PRIORITY.length : idx
}

/** Fetch the ElevenLabs account subscription quota and tier metadata. */
export async function fetchElevenLabsSubscription(
  apiKey: string,
  timeoutMs = 5_000,
): Promise<ElevenLabsSubscription> {
  const key = apiKey.trim()
  if (!key) {
    throw new ElevenLabsError('ElevenLabs API key is required', 400, 'missing_api_key')
  }

  const res = await fetch(`${ELEVENLABS_API_BASE}/user/subscription`, {
    method: 'GET',
    headers: { 'xi-api-key': key },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw await parseElevenLabsError(res, `ElevenLabs subscription error (${res.status})`)
  }
  const data = (await res.json()) as Partial<ElevenLabsSubscription>
  return {
    tier: typeof data.tier === 'string' ? data.tier : 'unknown',
    character_count: typeof data.character_count === 'number' ? data.character_count : 0,
    character_limit: typeof data.character_limit === 'number' ? data.character_limit : 0,
    can_extend_character_limit:
      typeof data.can_extend_character_limit === 'boolean'
        ? data.can_extend_character_limit
        : undefined,
    next_character_count_reset_unix:
      typeof data.next_character_count_reset_unix === 'number'
        ? data.next_character_count_reset_unix
        : null,
    status: typeof data.status === 'string' ? data.status : undefined,
  }
}

/**
 * Fetch available TTS models from ElevenLabs (`can_do_text_to_speech === true`),
 * sorted with v4 models first. Falls back to `FALLBACK_ELEVENLABS_MODELS` on
 * network/API errors or empty responses.
 */
export async function fetchElevenLabsModels(
  apiKey: string,
  timeoutMs = 5_000,
): Promise<ElevenLabsModelOption[]> {
  const fallback = (): ElevenLabsModelOption[] => FALLBACK_ELEVENLABS_MODELS.map((m) => ({ ...m }))
  const key = apiKey.trim()
  if (!key) return fallback()

  try {
    const res = await fetch(`${ELEVENLABS_API_BASE}/models`, {
      method: 'GET',
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return fallback()

    const data = (await res.json().catch(() => null)) as unknown
    if (!Array.isArray(data)) return fallback()

    const ttsModels: ElevenLabsModelOption[] = []
    for (const raw of data) {
      if (!raw || typeof raw !== 'object') continue
      const m = raw as Record<string, unknown>
      if (m.can_do_text_to_speech !== true) continue
      if (typeof m.model_id !== 'string' || !validateVoiceOrModelId(m.model_id)) continue
      ttsModels.push({
        model_id: m.model_id,
        name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : m.model_id,
        description: typeof m.description === 'string' ? m.description : undefined,
        can_do_text_to_speech: true,
        can_use_style: typeof m.can_use_style === 'boolean' ? m.can_use_style : undefined,
        can_use_speaker_boost:
          typeof m.can_use_speaker_boost === 'boolean' ? m.can_use_speaker_boost : undefined,
        max_characters_request_free_user:
          typeof m.max_characters_request_free_user === 'number'
            ? m.max_characters_request_free_user
            : undefined,
        max_characters_request_subscribed_user:
          typeof m.max_characters_request_subscribed_user === 'number'
            ? m.max_characters_request_subscribed_user
            : undefined,
        languages: Array.isArray(m.languages)
          ? (m.languages as Array<{ language_id: string; name: string }>)
          : undefined,
      })
    }

    if (ttsModels.length === 0) return fallback()

    ttsModels.sort((a, b) => {
      const rankDiff = modelPriorityRank(a.model_id) - modelPriorityRank(b.model_id)
      if (rankDiff !== 0) return rankDiff
      return a.name.localeCompare(b.name)
    })
    return ttsModels
  } catch {
    return fallback()
  }
}

/** Fetch the caller's available voices from ElevenLabs `/v1/voices`. */
export async function fetchElevenLabsVoices(
  apiKey: string,
  timeoutMs = 5_000,
): Promise<ElevenLabsVoiceOption[]> {
  const key = apiKey.trim()
  if (!key) {
    throw new ElevenLabsError('ElevenLabs API key is required', 400, 'missing_api_key')
  }

  const res = await fetch(`${ELEVENLABS_API_BASE}/voices`, {
    method: 'GET',
    headers: { 'xi-api-key': key },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw await parseElevenLabsError(res, `ElevenLabs voices error (${res.status})`)
  }

  const json = (await res.json()) as { voices?: Array<Record<string, unknown>> }
  if (!Array.isArray(json?.voices)) return []

  const voices: ElevenLabsVoiceOption[] = []
  for (const v of json.voices) {
    if (!v || typeof v !== 'object') continue
    if (typeof v.voice_id !== 'string' || !validateVoiceOrModelId(v.voice_id)) continue
    const labels: Record<string, string> = {}
    if (v.labels && typeof v.labels === 'object') {
      for (const [k, val] of Object.entries(v.labels as Record<string, unknown>)) {
        if (typeof val === 'string') labels[k] = val
      }
    }
    voices.push({
      voice_id: v.voice_id,
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : v.voice_id,
      category: typeof v.category === 'string' ? v.category : null,
      labels,
      preview_url: typeof v.preview_url === 'string' ? v.preview_url : null,
    })
  }
  return voices
}

export interface SynthesizeSpeechArgs {
  apiKey: string
  voiceId: string
  modelId: string
  text: string
  voiceSettings?: Partial<ElevenLabsVoiceSettings> | null
  outputFormat?: string
  timeoutMs?: number
}

export interface SynthesizeSpeechResult {
  buffer: Buffer
  contentType: 'audio/ogg'
  characters: number
  latencyMs: number
}

/** Synthesize speech with ElevenLabs TTS, returning OGG/Opus bytes suitable for WhatsApp voice notes. */
export async function synthesizeSpeech(
  args: SynthesizeSpeechArgs,
): Promise<SynthesizeSpeechResult> {
  const {
    apiKey,
    voiceId,
    modelId,
    text,
    voiceSettings,
    outputFormat = ELEVENLABS_DEFAULT_OUTPUT_FORMAT,
    timeoutMs = 15_000,
  } = args

  const key = apiKey.trim()
  if (!key) {
    throw new ElevenLabsError('ElevenLabs API key is required', 400, 'missing_api_key')
  }
  if (!validateVoiceOrModelId(voiceId)) {
    throw new ElevenLabsError('Invalid ElevenLabs voice_id', 400, 'invalid_voice_id')
  }
  if (!validateVoiceOrModelId(modelId)) {
    throw new ElevenLabsError('Invalid ElevenLabs model_id', 400, 'invalid_model_id')
  }
  if (!OUTPUT_FORMAT_RE.test(outputFormat)) {
    throw new ElevenLabsError('Invalid output_format', 400, 'invalid_output_format')
  }

  const trimmed = text.trim()
  if (!trimmed || trimmed.length > ELEVENLABS_MAX_CHARS) {
    throw new ElevenLabsError(
      `Text must be between 1 and ${ELEVENLABS_MAX_CHARS} characters`,
      400,
      'invalid_text_length',
    )
  }

  const startedAt = Date.now()
  const url = `${ELEVENLABS_API_BASE}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': key,
      'Content-Type': 'application/json',
      Accept: 'audio/ogg, */*',
    },
    body: JSON.stringify({
      text: trimmed,
      model_id: modelId,
      voice_settings: clampVoiceSettings(voiceSettings),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!res.ok) {
    throw await parseElevenLabsError(res, `ElevenLabs TTS error (${res.status})`)
  }

  const arrayBuffer = await res.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)
  const latencyMs = Math.max(0, Date.now() - startedAt)

  return {
    buffer,
    contentType: 'audio/ogg',
    characters: trimmed.length,
    latencyMs,
  }
}

export interface TranscribeSpeechArgs {
  apiKey: string
  audioBuffer: Buffer | Uint8Array
  filename?: string
  modelId?: string
  timeoutMs?: number
}

export interface TranscribeSpeechResult {
  text: string
  audioSeconds: number
  latencyMs: number
}

/** Transcribe inbound WhatsApp voice notes via ElevenLabs Scribe STT. */
export async function transcribeSpeech(
  args: TranscribeSpeechArgs,
): Promise<TranscribeSpeechResult> {
  const {
    apiKey,
    audioBuffer,
    filename = 'audio.ogg',
    modelId = 'scribe_v1',
    timeoutMs = 10_000,
  } = args

  const key = apiKey.trim()
  if (!key) {
    throw new ElevenLabsError('ElevenLabs API key is required', 400, 'missing_api_key')
  }
  if (!validateVoiceOrModelId(modelId)) {
    throw new ElevenLabsError('Invalid ElevenLabs STT model_id', 400, 'invalid_model_id')
  }

  const formData = new FormData()
  const bytes = new Uint8Array(audioBuffer)
  formData.append('file', new Blob([bytes], { type: 'audio/ogg' }), filename)
  formData.append('model_id', modelId)

  const startedAt = Date.now()
  const res = await fetch(`${ELEVENLABS_API_BASE}/speech-to-text`, {
    method: 'POST',
    headers: { 'xi-api-key': key },
    body: formData,
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!res.ok) {
    throw await parseElevenLabsError(res, `ElevenLabs STT error (${res.status})`)
  }

  const json = (await res.json()) as {
    text?: unknown
    audio_duration_seconds?: unknown
    words?: Array<{ end?: unknown }>
  }
  const latencyMs = Math.max(0, Date.now() - startedAt)
  const text = typeof json?.text === 'string' ? json.text.trim() : ''

  let audioSeconds = 0
  if (typeof json?.audio_duration_seconds === 'number' && Number.isFinite(json.audio_duration_seconds)) {
    audioSeconds = Math.max(0, json.audio_duration_seconds)
  } else if (Array.isArray(json?.words)) {
    for (const w of json.words) {
      if (typeof w?.end === 'number' && Number.isFinite(w.end) && w.end > audioSeconds) {
        audioSeconds = w.end
      }
    }
  }

  return { text, audioSeconds, latencyMs }
}

function cacheFileName(cacheKey: string): string {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 24)
  return `cache-${hash}.ogg`
}

/** Look up a previously cached static TTS audio file in `chat-media` storage. */
export async function getCachedTtsAudioUrl(
  accountId: string,
  cacheKey: string,
): Promise<{ publicUrl: string; path: string } | null> {
  if (!cacheKey) return null
  const dir = `account-${accountId}/tts`
  const fileName = cacheFileName(cacheKey)
  const path = `${dir}/${fileName}`
  const admin = supabaseAdmin()

  const { data, error } = await admin.storage
    .from('chat-media')
    .list(dir, { search: fileName, limit: 5 })

  if (error || !data?.some((item) => item.name === fileName)) {
    return null
  }

  const {
    data: { publicUrl },
  } = admin.storage.from('chat-media').getPublicUrl(path)
  return { publicUrl, path }
}

/**
 * Upload synthesized OGG audio to Supabase Storage `chat-media` bucket with
 * explicit `contentType: 'audio/ogg'` (required by Supabase bucket MIME allowlist).
 */
export async function uploadTtsAudioToStorage(
  accountId: string,
  buffer: Buffer,
  options?: { cacheKey?: string },
): Promise<{ publicUrl: string; path: string }> {
  const dir = `account-${accountId}/tts`
  const isCached = Boolean(options?.cacheKey)
  const fileName = options?.cacheKey
    ? cacheFileName(options.cacheKey)
    : `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.ogg`
  const path = `${dir}/${fileName}`
  const admin = supabaseAdmin()

  const { error } = await admin.storage
    .from('chat-media')
    .upload(path, buffer, {
      contentType: 'audio/ogg',
      cacheControl: '3600',
      upsert: isCached,
    })

  if (error) {
    throw new Error(`Failed to upload TTS audio: ${error.message}`)
  }

  const {
    data: { publicUrl },
  } = admin.storage.from('chat-media').getPublicUrl(path)

  return { publicUrl, path }
}
