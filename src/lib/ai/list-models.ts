import { AI_PROVIDER_MODELS, getModelContextLimit, type AiModelOption } from './models'
import { normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'
import type { AiProvider } from './types'

export interface LiveModelsResult {
  models: AiModelOption[]
  source: 'live' | 'fallback'
}

const DEFAULT_TIMEOUT_MS = 5_000
const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models?limit=100'
const ANTHROPIC_VERSION = '2023-06-01'
const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models'
const GOOGLE_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100'

function inferAnthropicTag(id: string): string {
  const lower = id.toLowerCase()
  if (lower.includes('fable') || lower.includes('mythos')) return 'Flagship'
  if (lower.includes('opus')) return 'Reasoning'
  if (lower.includes('sonnet')) return 'Balanced'
  if (lower.includes('haiku')) return 'Fast'
  return 'Claude'
}

function formatAnthropicLabel(id: string): string {
  const parts = id.split('-').filter(Boolean)
  const clean: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    // Drop trailing 8-digit release date stamps like 20251001 in display labels
    if (/^\d{8}$/.test(part)) continue
    if (
      /^\d+$/.test(part) &&
      i + 1 < parts.length &&
      /^\d{1,2}$/.test(parts[i + 1]!)
    ) {
      clean.push(`${part}.${parts[i + 1]}`)
      i++
      continue
    }
    clean.push(part.charAt(0).toUpperCase() + part.slice(1))
  }
  return clean.join(' ')
}

function formatOpenAiLabel(id: string): string {
  return id
    .replace(/^gpt-/i, 'GPT-')
    .replace(/^chatgpt-/i, 'ChatGPT-')
    .replace(/^o(\d)/i, 'o$1')
}

async function fetchAnthropicModels(
  apiKey: string,
  timeoutMs: number,
): Promise<AiModelOption[]> {
  const res = await fetch(ANTHROPIC_MODELS_URL, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return []

  const json = (await res.json().catch(() => null)) as {
    data?: Array<{
      id?: unknown
      display_name?: unknown
      max_input_tokens?: unknown
      lifecycle?: unknown
    }>
  } | null
  if (!json || !Array.isArray(json.data)) return []

  const seen = new Set<string>()
  const out: AiModelOption[] = []
  for (const entry of json.data) {
    if (typeof entry.id !== 'string' || !entry.id.trim()) continue
    if (entry.lifecycle === 'retired') continue
    const id = entry.id.trim()
    if (seen.has(id)) continue
    seen.add(id)

    const label =
      typeof entry.display_name === 'string' && entry.display_name.trim()
        ? entry.display_name.trim()
        : formatAnthropicLabel(id)
    const contextLimit =
      typeof entry.max_input_tokens === 'number' && entry.max_input_tokens > 0
        ? entry.max_input_tokens
        : getModelContextLimit('anthropic', id)

    out.push({
      id,
      label,
      tag: inferAnthropicTag(id),
      contextLimit,
    })
  }
  return out
}

const OPENAI_INCLUDE_RE = /^(?:gpt-|o[1-9]|chatgpt-)/i
const OPENAI_EXCLUDE_RE =
  /(?:realtime|audio|transcribe|tts|image|embedding|search|instruct|moderation|whisper|dall-e|babbage|davinci|sora)/i

async function fetchOpenAiModels(
  apiKey: string,
  timeoutMs: number,
): Promise<AiModelOption[]> {
  const res = await fetch(OPENAI_MODELS_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return []

  const json = (await res.json().catch(() => null)) as {
    data?: Array<{ id?: unknown; created?: unknown }>
  } | null
  if (!json || !Array.isArray(json.data)) return []

  const candidates = json.data
    .filter((entry): entry is { id: string; created?: number } => {
      if (typeof entry.id !== 'string') return false
      const id = entry.id.trim()
      return OPENAI_INCLUDE_RE.test(id) && !OPENAI_EXCLUDE_RE.test(id)
    })
    .sort((a, b) => (typeof b.created === 'number' ? b.created : 0) - (typeof a.created === 'number' ? a.created : 0))

  const seen = new Set<string>()
  const out: AiModelOption[] = []
  for (const entry of candidates) {
    const id = entry.id.trim()
    if (seen.has(id)) continue
    seen.add(id)

    const lower = id.toLowerCase()
    const tag = lower.includes('mini') || lower.includes('nano')
      ? 'Fast'
      : /^o\d/.test(lower)
        ? 'Reasoning'
        : 'Flagship'

    out.push({
      id,
      label: formatOpenAiLabel(id),
      tag,
      contextLimit: getModelContextLimit('openai', id),
    })
    if (out.length >= 20) break
  }
  return out
}

const GOOGLE_EXCLUDE_RE = /(?:embedding|imagen|veo|tts|aqa|robotics|computer-use)/i

async function fetchGoogleModels(
  apiKey: string,
  timeoutMs: number,
): Promise<AiModelOption[]> {
  const res = await fetch(GOOGLE_MODELS_URL, {
    method: 'GET',
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return []

  const json = (await res.json().catch(() => null)) as {
    models?: Array<{
      name?: unknown
      displayName?: unknown
      inputTokenLimit?: unknown
      supportedGenerationMethods?: unknown
    }>
  } | null
  if (!json || !Array.isArray(json.models)) return []

  const seen = new Set<string>()
  const out: AiModelOption[] = []
  for (const entry of json.models) {
    if (typeof entry.name !== 'string') continue
    const id = entry.name.replace(/^models\//, '').trim()
    if (!id.toLowerCase().startsWith('gemini-')) continue
    if (GOOGLE_EXCLUDE_RE.test(id)) continue
    if (
      Array.isArray(entry.supportedGenerationMethods) &&
      !entry.supportedGenerationMethods.includes('generateContent')
    ) {
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)

    const label =
      typeof entry.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim()
        : id
    const contextLimit =
      typeof entry.inputTokenLimit === 'number' && entry.inputTokenLimit > 0
        ? entry.inputTokenLimit
        : getModelContextLimit('google', id)
    const lower = id.toLowerCase()
    const tag = lower.includes('flash') ? 'Fast' : lower.includes('pro') ? 'Reasoning' : 'Gemini'

    out.push({ id, label, tag, contextLimit })
  }

  out.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))
  return out.slice(0, 20)
}

async function fetchOpenAiCompatibleModels(
  apiKey: string,
  baseUrl: string | null | undefined,
  timeoutMs: number,
): Promise<AiModelOption[]> {
  if (!baseUrl) return []
  const normalizedBaseUrl = normalizeOpenAiCompatibleBaseUrl(baseUrl)
  const res = await fetch(`${normalizedBaseUrl}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return []

  const json = (await res.json().catch(() => null)) as {
    data?: Array<{ id?: unknown }>
  } | null
  if (!json || !Array.isArray(json.data)) return []

  const seen = new Set<string>()
  const out: AiModelOption[] = []
  for (const entry of json.data) {
    if (typeof entry.id !== 'string' || !entry.id.trim()) continue
    const id = entry.id.trim()
    if (seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      label: id,
      tag: 'Custom',
      contextLimit: getModelContextLimit('openai_compatible', id),
    })
    if (out.length >= 30) break
  }
  return out
}

/**
 * Queries the provider's live `/models` catalog using the caller's API key.
 * Falls back safely to the static `AI_PROVIDER_MODELS` list on network, auth,
 * or empty-response failures so UI pickers stay functional offline.
 */
export async function fetchLiveProviderModels(args: {
  provider: AiProvider
  apiKey: string
  baseUrl?: string | null
  timeoutMs?: number
}): Promise<LiveModelsResult> {
  const { provider, apiKey, baseUrl, timeoutMs = DEFAULT_TIMEOUT_MS } = args
  const fallback = (): LiveModelsResult => ({
    models: [...(AI_PROVIDER_MODELS[provider] ?? [])],
    source: 'fallback',
  })

  if (!apiKey?.trim()) return fallback()

  try {
    let models: AiModelOption[] = []
    switch (provider) {
      case 'anthropic':
        models = await fetchAnthropicModels(apiKey, timeoutMs)
        break
      case 'openai':
        models = await fetchOpenAiModels(apiKey, timeoutMs)
        break
      case 'google':
        models = await fetchGoogleModels(apiKey, timeoutMs)
        break
      case 'openai_compatible':
        models = await fetchOpenAiCompatibleModels(apiKey, baseUrl, timeoutMs)
        break
    }

    if (models.length === 0) return fallback()
    return { models, source: 'live' }
  } catch {
    return fallback()
  }
}
