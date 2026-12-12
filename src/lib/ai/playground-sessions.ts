import type { AiProvider } from './types'

export const DEFAULT_SESSION_TITLE = 'New conversation'
const MAX_TITLE_LENGTH = 72

export interface PlaygroundSessionSummary {
  id: string
  title: string
  provider: AiProvider | string | null
  model: string | null
  message_count: number
  last_message_at: string
  created_at: string
}

export interface PlaygroundStoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  handoff: boolean
  provider: AiProvider | string | null
  model: string | null
  created_at: string
}

/**
 * Derive a concise sidebar title from the first customer message in a
 * Playground session, collapsing newlines/extra spaces and truncating
 * cleanly at word/length bounds.
 */
export function deriveSessionTitle(firstUserMessage: string): string {
  const normalized = firstUserMessage.replace(/\s+/g, ' ').trim()
  if (!normalized) return DEFAULT_SESSION_TITLE
  if (normalized.length <= MAX_TITLE_LENGTH) return normalized
  return `${normalized.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`
}
