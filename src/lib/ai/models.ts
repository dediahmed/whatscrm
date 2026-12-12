import type { AiProvider } from './types'

export interface AiModelOption {
  id: string
  label: string
  tag: string
  contextLimit: number
}

export const AI_PROVIDER_MODELS: Record<AiProvider, readonly AiModelOption[]> = {
  anthropic: [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', tag: 'Balanced', contextLimit: 200_000 },
    { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', tag: 'Reasoning', contextLimit: 200_000 },
    { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', tag: 'Fast', contextLimit: 200_000 },
  ],
  google: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tag: 'Fast', contextLimit: 1_000_000 },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tag: 'Reasoning', contextLimit: 1_000_000 },
  ],
  openai: [
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', tag: 'Fast', contextLimit: 256_000 },
    { id: 'gpt-5.4', label: 'GPT-5.4', tag: 'Flagship', contextLimit: 256_000 },
  ],
  openai_compatible: [],
}

export function getModelContextLimit(provider: AiProvider, model: string): number {
  const known = AI_PROVIDER_MODELS[provider]?.find((m) => m.id === model)
  if (known) return known.contextLimit
  if (provider === 'google') return 1_000_000
  if (provider === 'openai') return 256_000
  if (provider === 'anthropic') return 200_000
  return 128_000
}
