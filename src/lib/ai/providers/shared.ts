import { AiError, type AiEffort, type AiUsage, type ChatMessage } from '../types'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// ============================================================
// Bits shared by the OpenAI + Anthropic adapters.
// ============================================================

export interface ProviderArgs {
  apiKey: string
  model: string
  systemPrompt: string
  messages: ChatMessage[]
  timeoutMs: number
  /** Custom OpenAI-compatible base URL; omitted for native providers. */
  baseUrl?: string | null
  effort?: AiEffort
}

/**
 * Coerce a provider's usage block into our normalized `AiUsage`, tolerant
 * of missing/partial fields (providers differ and older API versions may
 * omit counts). Returns null when there's nothing usable, so logging can
 * distinguish "no usage reported" from "zero tokens". `total` falls back
 * to prompt + completion when the provider doesn't send it (Anthropic).
 */
export function normalizeUsage(raw: {
  prompt?: unknown
  completion?: unknown
  total?: unknown
}): AiUsage | null {
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0
  const promptTokens = num(raw.prompt)
  const completionTokens = num(raw.completion)
  const total = num(raw.total)
  const totalTokens = total > 0 ? total : promptTokens + completionTokens
  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
    return null
  }
  return { promptTokens, completionTokens, totalTokens }
}

/** Map a fetch rejection (timeout / DNS / offline) to a typed AiError. */
export function toNetworkError(err: unknown): AiError {
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new AiError(t('ai.timeout'), {
      code: 'timeout',
      status: 504,
    })
  }
  const msg = err instanceof Error ? err.message : String(err)
  return new AiError(t('ai.unreachable', { message: msg }), {
    code: 'network_error',
    status: 502,
  })
}

/** Build a typed AiError from a non-2xx provider response, pulling the
 *  provider's own error message out of the JSON body when present. */
export async function providerHttpError(
  provider: string,
  res: Response,
): Promise<AiError> {
  let detail = ''
  try {
    const body = (await res.json()) as { error?: { message?: string } | string }
    detail =
      typeof body?.error === 'string'
        ? body.error
        : (body?.error?.message ?? '')
  } catch {
    // Non-JSON error body — fall back to the status line.
  }

  const { status } = res
  const isInvalidKey =
    status === 401 ||
    status === 403 ||
    (status === 400 && /api key not valid|api_key_invalid/i.test(detail))
  const code = isInvalidKey
    ? 'invalid_key'
    : status === 429
      ? 'rate_limited'
      : 'provider_error'
  const base =
    code === 'invalid_key'
      ? t('ai.invalidKey', { provider })
      : code === 'rate_limited'
        ? t('ai.rateLimited', { provider })
        : t('ai.apiError', { provider, status: String(status) })

  return new AiError(detail ? `${base}: ${detail}` : base, {
    code,
    // Surface an auth failure as 401 so the settings "Test key" button
    // can show "invalid key"; everything else is an upstream 502.
    status: code === 'invalid_key' ? 401 : 502,
  })
}

/**
 * Collapse consecutive same-role turns into one (joined with blank
 * lines). Anthropic requires strictly alternating roles; merging is
 * also harmless for OpenAI and keeps the transcript compact.
 */
export function mergeConsecutive(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of messages) {
    const last = out[out.length - 1]
    if (last && last.role === m.role) {
      last.content = `${last.content}\n\n${m.content}`.trim()
      const mergedAttachments = [
        ...(last.attachments ?? []),
        ...(m.attachments ?? []),
      ]
      if (mergedAttachments.length > 0) {
        last.attachments = mergedAttachments
      }
    } else {
      out.push({
        role: m.role,
        content: m.content,
        ...(m.attachments?.length ? { attachments: [...m.attachments] } : {}),
      })
    }
  }
  return out
}

export function serializeOpenAiMessageContent(
  message: ChatMessage,
): string | Array<Record<string, unknown>> {
  const attachments = message.attachments ?? []
  if (attachments.length === 0) return message.content

  const parts: Array<Record<string, unknown>> = []
  if (message.content.trim()) {
    parts.push({ type: 'text', text: message.content })
  }
  for (const att of attachments) {
    if (att.kind === 'image' && att.base64) {
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${att.mimeType};base64,${att.base64}` },
      })
    } else if ((att.kind === 'text' || att.kind === 'kb') && att.textContent) {
      parts.push({
        type: 'text',
        text: `[Attached ${att.kind === 'kb' ? 'Knowledge Base document' : 'file'}: ${att.name}]\n${att.textContent}`,
      })
    } else if (att.kind === 'audio') {
      parts.push({
        type: 'text',
        text: att.textContent
          ? `[Voice note: ${att.name}]\nTranscript: ${att.textContent}`
          : `[Voice note attached: ${att.name}]`,
      })
    } else {
      parts.push({
        type: 'text',
        text: `[Attached ${att.kind}: ${att.name} (${att.mimeType})]`,
      })
    }
  }
  return parts.length > 0 ? parts : message.content
}
