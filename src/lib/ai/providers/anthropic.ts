import { AiError, type ChatMessage, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'

interface AnthropicResponse {
  content?: { type?: string; text?: string }[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

/**
 * Anthropic's Messages API requires strictly alternating roles that
 * begin with `user`. Merge consecutive turns, then drop any leading
 * assistant turns (an agent greeting before the customer said anything)
 * so the transcript always starts on the customer. Guarantees a valid,
 * non-empty payload.
 */
function normalizeForAnthropic(messages: ChatMessage[]): ChatMessage[] {
  const merged = mergeConsecutive(messages)
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }
  if (merged.length === 0) {
    return [{ role: 'user', content: '(The customer has not sent a message yet.)' }]
  }
  return merged
}

const ADAPTIVE_THINKING_MODEL_RE =
  /^claude-(?:(?:opus|sonnet|haiku)-4-(?:[6-9]|\d{2,})|(?:opus|sonnet|haiku|fable|mythos)-[5-9])/i
const LEGACY_THINKING_MODEL_RE =
  /^claude-(?:3-7-sonnet|(?:opus|sonnet)-4(?:$|-[0-5]\b|-\d{8}))/i

function toAnthropicContent(m: ChatMessage): string | Array<Record<string, unknown>> {
  const attachments = m.attachments ?? []
  if (attachments.length === 0) return m.content

  const blocks: Array<Record<string, unknown>> = []
  for (const att of attachments) {
    if (att.kind === 'image' && att.base64) {
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: att.mimeType, data: att.base64 },
      })
    } else if (att.kind === 'pdf' && att.base64) {
      blocks.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: att.base64 },
      })
    } else if ((att.kind === 'text' || att.kind === 'kb') && att.textContent) {
      blocks.push({
        type: 'text',
        text: `[Attached ${att.kind === 'kb' ? 'Knowledge Base document' : 'file'}: ${att.name}]\n${att.textContent}`,
      })
    } else if (att.kind === 'audio') {
      blocks.push({
        type: 'text',
        text: att.textContent
          ? `[Voice note: ${att.name}]\nTranscript: ${att.textContent}`
          : `[Voice note attached: ${att.name}]`,
      })
    }
  }
  if (m.content.trim()) {
    blocks.push({ type: 'text', text: m.content })
  }
  return blocks.length > 0 ? blocks : m.content
}

/**
 * Call Anthropic's Messages endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`).
 */
export async function generateAnthropic(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, effort } = args

  const normalizedMessages = normalizeForAnthropic(messages).map((m) => ({
    role: m.role,
    content: toAnthropicContent(m),
  }))

  const trimmedModel = model.trim()
  const maxTokens =
    effort === 'high' ? 4096 : effort === 'medium' ? 2048 : MAX_OUTPUT_TOKENS
  const payload: Record<string, unknown> = {
    model,
    system: systemPrompt,
    max_tokens: maxTokens,
    messages: normalizedMessages,
  }

  if (ADAPTIVE_THINKING_MODEL_RE.test(trimmedModel)) {
    if (effort === 'medium' || effort === 'high') {
      payload.thinking = { type: 'adaptive' }
      payload.output_config = { effort }
      payload.max_tokens = effort === 'high' ? 8192 : 4096
    } else if (effort === 'low') {
      payload.output_config = { effort: 'low' }
    }
  } else if (effort && effort !== 'low' && LEGACY_THINKING_MODEL_RE.test(trimmedModel)) {
    const budget = effort === 'high' ? 3072 : 1024
    payload.thinking = { type: 'enabled', budget_tokens: budget }
    payload.max_tokens = budget + 1536
  }

  let res: Response
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('Anthropic', res)
  }

  const data = (await res.json().catch(() => null)) as AnthropicResponse | null
  const text = data?.content
    ?.filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim()
  if (!text) {
    throw new AiError(t('ai.emptyResponse', { provider: 'Anthropic' }), {
      code: 'empty_response',
    })
  }
  // Anthropic reports input/output but no total — normalizeUsage sums.
  const usage = normalizeUsage({
    prompt: data?.usage?.input_tokens,
    completion: data?.usage?.output_tokens,
  })
  return { text, usage }
}
