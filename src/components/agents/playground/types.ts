import { AI_PROVIDER_MODELS, type AiModelOption } from '@/lib/ai/models'
import type { ToolTraceEvent } from '@/lib/ai/brain-tools'
import type { ConnectedProviderSummary } from '@/lib/ai/provider-credentials'
import type {
  AiEffort,
  AiProvider,
  ChatAttachment,
  StoredChatAttachment,
} from '@/lib/ai/types'

export const MAX_ATTACHMENTS = 4
export const MAX_FILE_BYTES = 5 * 1024 * 1024

let localMsgSeq = 0

export function nextLocalId(prefix: string): string {
  localMsgSeq += 1
  return `${prefix}-${localMsgSeq}`
}

export interface KnowledgeDocOption {
  id: string
  title: string
}

export interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  handoff?: boolean
  provider?: string | null
  model?: string | null
  effort?: AiEffort | string | null
  attachments?: StoredChatAttachment[]
  toolEvents?: ToolTraceEvent[]
}

export interface InitialAiConfigPayload {
  configured?: boolean
  provider?: AiProvider
  model?: string
  base_url?: string | null
  connected_providers?: ConnectedProviderSummary[]
}

export interface AiPlaygroundProps {
  initialConfig?: InitialAiConfigPayload | null
  onGoToSetup?: () => void
}

export interface ModelGroupOption {
  provider: AiProvider
  label: string
  dotClass: string
  models: AiModelOption[]
}

export const PROVIDER_DISPLAY: Record<
  AiProvider,
  { label: string; dotClass: string }
> = {
  anthropic: { label: 'Anthropic Claude', dotClass: 'bg-orange-500' },
  google: { label: 'Google Gemini', dotClass: 'bg-blue-500' },
  openai: { label: 'OpenAI', dotClass: 'bg-emerald-500' },
  openai_compatible: { label: 'OpenAI-compatible', dotClass: 'bg-violet-500' },
}

export const EFFORT_OPTIONS: {
  id: AiEffort
  dotClass: string
}[] = [
  { id: 'low', dotClass: 'bg-emerald-500' },
  { id: 'medium', dotClass: 'bg-amber-500' },
  { id: 'high', dotClass: 'bg-orange-500' },
]

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatCompactCount(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  }
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

export function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(blob)
  })
}

export async function fileToAttachment(file: File): Promise<ChatAttachment> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`${file.name} exceeds 5 MB limit`)
  }
  const mime = (file.type || '').split(';')[0]!.trim().toLowerCase()
  const lowerName = file.name.toLowerCase()

  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/gif'
  ) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'image',
      name: file.name,
      mimeType: mime,
      sizeBytes: file.size,
      base64,
    }
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'pdf',
      name: file.name,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      base64,
    }
  }

  if (mime.startsWith('audio/')) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'audio',
      name: file.name,
      mimeType: mime,
      sizeBytes: file.size,
      base64,
    }
  }

  if (
    mime.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.csv') ||
    lowerName.endsWith('.md')
  ) {
    const textContent = await file.text()
    const resolvedMime = lowerName.endsWith('.csv')
      ? 'text/csv'
      : lowerName.endsWith('.md')
        ? 'text/markdown'
        : 'text/plain'
    return {
      kind: 'text',
      name: file.name,
      mimeType: resolvedMime,
      sizeBytes: file.size,
      textContent: textContent.slice(0, 32_000),
    }
  }

  throw new Error(`Unsupported file type: ${file.name}`)
}

export function getModelDisplayLabel(
  provider: AiProvider | string | null | undefined,
  modelId: string,
): string {
  if (provider && provider in AI_PROVIDER_MODELS) {
    const known = AI_PROVIDER_MODELS[provider as AiProvider].find((m) => m.id === modelId)
    if (known) return known.label
  }
  for (const options of Object.values(AI_PROVIDER_MODELS)) {
    const match = options.find((m) => m.id === modelId)
    if (match) return match.label
  }

  const trimmed = modelId.trim()
  if (/^claude-/i.test(trimmed)) {
    const parts = trimmed.split('-').filter(Boolean)
    const clean: string[] = []
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!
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
  if (/^gpt-/i.test(trimmed)) return trimmed.replace(/^gpt-/i, 'GPT-')
  if (/^chatgpt-/i.test(trimmed)) return trimmed.replace(/^chatgpt-/i, 'ChatGPT-')
  return modelId
}
