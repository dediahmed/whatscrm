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

const GOOGLE_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const MODEL_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/

interface GeminiPart {
  text?: string
  thought?: boolean
}

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: GeminiPart[]
    }
  }[]
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    totalTokenCount?: number
  }
}

type GeminiOutboundPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }

interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiOutboundPart[]
}

/**
 * Gemini's generateContent API expects alternating `user` / `model`
 * turns and starts cleanly on a `user` turn.
 */
function normalizeForGemini(messages: ChatMessage[]): GeminiContent[] {
  const merged = mergeConsecutive(messages)
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }
  if (merged.length === 0) {
    return [{ role: 'user', parts: [{ text: '(The customer has not sent a message yet.)' }] }]
  }
  return merged.map((m) => {
    const parts: GeminiOutboundPart[] = []
    for (const att of m.attachments ?? []) {
      if ((att.kind === 'image' || att.kind === 'pdf' || att.kind === 'audio') && att.base64) {
        parts.push({
          inlineData: { mimeType: att.mimeType, data: att.base64 },
        })
      } else if ((att.kind === 'text' || att.kind === 'kb') && att.textContent) {
        parts.push({
          text: `[Attached ${att.kind === 'kb' ? 'Knowledge Base document' : 'file'}: ${att.name}]\n${att.textContent}`,
        })
      } else if (att.kind === 'audio' && att.textContent) {
        parts.push({ text: `[Voice note: ${att.name}]\nTranscript: ${att.textContent}` })
      }
    }
    if (m.content.trim() || parts.length === 0) {
      parts.push({ text: m.content })
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    }
  })
}

/**
 * Call Google's Gemini generateContent endpoint using the account's own
 * Gemini API key passed via the `x-goog-api-key` header.
 */
export async function generateGoogle(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, effort } = args
  const modelId = model.trim().replace(/^models\//, '')
  if (!MODEL_ID_RE.test(modelId)) {
    throw new AiError(`Invalid Gemini model ID: ${model}`, {
      code: 'invalid_model',
      status: 400,
    })
  }

  const endpoint = `${GOOGLE_API_BASE}/${encodeURIComponent(modelId)}:generateContent`
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens:
      effort === 'high' ? 4096 : effort === 'medium' ? 2048 : MAX_OUTPUT_TOKENS,
  }
  if (effort && /^gemini-2\.5/i.test(modelId)) {
    generationConfig.thinkingConfig = {
      thinkingBudget: effort === 'low' ? 0 : effort === 'medium' ? 2048 : 6144,
    }
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents: normalizeForGemini(messages),
        generationConfig,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('Google Gemini', res)
  }

  const data = (await res.json().catch(() => null)) as GeminiResponse | null
  const text = data?.candidates?.[0]?.content?.parts
    ?.filter((p) => p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim()

  if (!text) {
    throw new AiError(t('ai.emptyResponse', { provider: 'Google Gemini' }), {
      code: 'empty_response',
    })
  }

  const usage = normalizeUsage({
    prompt: data?.usageMetadata?.promptTokenCount,
    completion: data?.usageMetadata?.candidatesTokenCount,
    total: data?.usageMetadata?.totalTokenCount,
  })
  return { text, usage }
}
