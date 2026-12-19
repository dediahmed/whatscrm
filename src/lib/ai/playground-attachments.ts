import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@/lib/api/v1/pagination'
import { ElevenLabsError, transcribeSpeech } from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'
import { logVoiceUsage } from '@/lib/ai/voice-usage'
import type { AiProvider, ChatAttachment, StoredChatAttachment } from './types'

const MAX_ATTACHMENTS_PER_MESSAGE = 4
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024 // 5 MB raw bytes
const MAX_TEXT_ATTACHMENT_CHARS = 32_000

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])
const ALLOWED_PDF_MIME = new Set(['application/pdf'])
const ALLOWED_TEXT_MIME = new Set(['text/plain', 'text/csv', 'text/markdown'])
const ALLOWED_AUDIO_MIME = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
])

function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '')
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

function normalizeMime(mime: unknown): string {
  if (typeof mime !== 'string') return ''
  return mime.split(';')[0]!.trim().toLowerCase()
}

function sanitizeFileName(name: unknown, fallback: string): string {
  if (typeof name !== 'string') return fallback
  const trimmed = name.replace(/[\r\n\t]+/g, ' ').trim()
  return trimmed ? trimmed.slice(0, 120) : fallback
}

/**
 * Validate, size-check, and resolve attachments (including tenant-scoped
 * Knowledge Base document lookups) for a Playground turn.
 */
export async function resolvePlaygroundAttachments(
  db: SupabaseClient,
  accountId: string,
  rawAttachments: unknown,
): Promise<{
  attachments: ChatAttachment[]
  stored: StoredChatAttachment[]
  error: string | null
}> {
  if (rawAttachments === undefined || rawAttachments === null) {
    return { attachments: [], stored: [], error: null }
  }
  if (!Array.isArray(rawAttachments)) {
    return { attachments: [], stored: [], error: 'attachments must be an array' }
  }
  if (rawAttachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      attachments: [],
      stored: [],
      error: `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message`,
    }
  }

  const attachments: ChatAttachment[] = []
  const stored: StoredChatAttachment[] = []

  for (const item of rawAttachments) {
    if (!item || typeof item !== 'object') {
      return { attachments: [], stored: [], error: 'Invalid attachment item' }
    }
    const raw = item as Record<string, unknown>
    const kind = raw.kind

    if (kind === 'kb') {
      if (typeof raw.kbDocId !== 'string' || !isUuid(raw.kbDocId)) {
        return { attachments: [], stored: [], error: 'Invalid knowledge document id' }
      }
      const { data: doc, error: docErr } = await db
        .from('ai_knowledge_documents')
        .select('id, title, content')
        .eq('id', raw.kbDocId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (docErr || !doc) {
        return { attachments: [], stored: [], error: 'Knowledge document not found' }
      }
      const title = sanitizeFileName(doc.title, 'Knowledge Doc')
      const textContent = String(doc.content ?? '').slice(0, MAX_TEXT_ATTACHMENT_CHARS)
      const sizeBytes = Buffer.byteLength(textContent, 'utf8')
      attachments.push({
        kind: 'kb',
        name: title,
        mimeType: 'text/markdown',
        sizeBytes,
        kbDocId: doc.id,
        textContent,
      })
      stored.push({
        kind: 'kb',
        name: title,
        mimeType: 'text/markdown',
        sizeBytes,
        kbDocId: doc.id,
      })
      continue
    }

    const mimeType = normalizeMime(raw.mimeType)
    const base64 = typeof raw.base64 === 'string' ? raw.base64.trim() : ''
    const rawText = typeof raw.textContent === 'string' ? raw.textContent : ''

    if (kind === 'image') {
      if (!ALLOWED_IMAGE_MIME.has(mimeType) || !base64) {
        return { attachments: [], stored: [], error: 'Unsupported or empty image attachment' }
      }
      const bytes = estimateBase64Bytes(base64)
      if (bytes <= 0 || bytes > MAX_ATTACHMENT_BYTES) {
        return { attachments: [], stored: [], error: 'Image attachment exceeds 5 MB limit' }
      }
      const name = sanitizeFileName(raw.name, 'image')
      attachments.push({ kind: 'image', name, mimeType, sizeBytes: bytes, base64 })
      stored.push({ kind: 'image', name, mimeType, sizeBytes: bytes })
      continue
    }

    if (kind === 'pdf') {
      if (!ALLOWED_PDF_MIME.has(mimeType) || !base64) {
        return { attachments: [], stored: [], error: 'Unsupported or empty PDF attachment' }
      }
      const bytes = estimateBase64Bytes(base64)
      if (bytes <= 0 || bytes > MAX_ATTACHMENT_BYTES) {
        return { attachments: [], stored: [], error: 'PDF attachment exceeds 5 MB limit' }
      }
      const name = sanitizeFileName(raw.name, 'document.pdf')
      attachments.push({ kind: 'pdf', name, mimeType, sizeBytes: bytes, base64 })
      stored.push({ kind: 'pdf', name, mimeType, sizeBytes: bytes })
      continue
    }

    if (kind === 'audio') {
      if (!ALLOWED_AUDIO_MIME.has(mimeType) || !base64) {
        return { attachments: [], stored: [], error: 'Unsupported or empty audio attachment' }
      }
      const bytes = estimateBase64Bytes(base64)
      if (bytes <= 0 || bytes > MAX_ATTACHMENT_BYTES) {
        return { attachments: [], stored: [], error: 'Audio attachment exceeds 5 MB limit' }
      }
      const name = sanitizeFileName(raw.name, 'voice-note.webm')
      attachments.push({ kind: 'audio', name, mimeType, sizeBytes: bytes, base64 })
      stored.push({ kind: 'audio', name, mimeType, sizeBytes: bytes })
      continue
    }

    if (kind === 'text') {
      const effectiveMime = ALLOWED_TEXT_MIME.has(mimeType) ? mimeType : 'text/plain'
      let textContent = rawText
      let bytes = textContent ? Buffer.byteLength(textContent, 'utf8') : 0
      if (!textContent && base64) {
        bytes = estimateBase64Bytes(base64)
        if (bytes <= 0 || bytes > MAX_ATTACHMENT_BYTES) {
          return { attachments: [], stored: [], error: 'Text attachment exceeds 5 MB limit' }
        }
        textContent = Buffer.from(base64, 'base64').toString('utf8')
      }
      if (!textContent.trim()) {
        return { attachments: [], stored: [], error: 'Empty text attachment' }
      }
      if (bytes > MAX_ATTACHMENT_BYTES) {
        return { attachments: [], stored: [], error: 'Text attachment exceeds 5 MB limit' }
      }
      const name = sanitizeFileName(raw.name, 'notes.txt')
      const clipped = textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS)
      attachments.push({
        kind: 'text',
        name,
        mimeType: effectiveMime,
        sizeBytes: bytes,
        textContent: clipped,
      })
      stored.push({ kind: 'text', name, mimeType: effectiveMime, sizeBytes: bytes })
      continue
    }

    return { attachments: [], stored: [], error: 'Unsupported attachment kind' }
  }

  return { attachments, stored, error: null }
}

/**
 * When the chosen LLM provider is not Google Gemini (which accepts raw audio
 * inline) and ElevenLabs is active for the account, transcribe any audio
 * attachment missing `textContent` via Scribe so Claude/OpenAI models receive
 * the spoken transcript.
 */
export async function transcribePlaygroundAudioAttachments(
  db: SupabaseClient,
  accountId: string,
  attachments: ChatAttachment[],
  provider: AiProvider,
): Promise<void> {
  if (provider === 'google') return

  const needsStt = attachments.filter(
    (att) => att.kind === 'audio' && !att.textContent?.trim() && Boolean(att.base64),
  )
  if (needsStt.length === 0) return

  let voiceConfig
  try {
    voiceConfig = await loadVoiceConfig(db, accountId)
  } catch {
    return
  }
  if (!voiceConfig || !voiceConfig.isActive || !voiceConfig.apiKey) return

  for (const att of needsStt) {
    try {
      const audioBuffer = Buffer.from(att.base64!, 'base64')
      if (audioBuffer.byteLength === 0) continue

      const stt = await transcribeSpeech({
        apiKey: voiceConfig.apiKey,
        audioBuffer,
        filename: att.name || 'voice-note.webm',
        modelId: 'scribe_v1',
      })

      void logVoiceUsage({
        accountId,
        conversationId: null,
        source: 'transcribe',
        model: 'scribe_v1',
        characters: 0,
        audioSeconds: stt.audioSeconds,
        latencyMs: stt.latencyMs,
        status: 'ok',
      })

      if (stt.text.trim()) {
        att.textContent = stt.text.trim().slice(0, MAX_TEXT_ATTACHMENT_CHARS)
      }
    } catch (err) {
      const errorCode =
        err instanceof ElevenLabsError
          ? err.code || `elevenlabs_${err.status}`
          : 'stt_failed'
      void logVoiceUsage({
        accountId,
        conversationId: null,
        source: 'transcribe',
        model: 'scribe_v1',
        characters: 0,
        audioSeconds: 0,
        latencyMs: 0,
        status: 'failed',
        errorCode,
      })
    }
  }
}
