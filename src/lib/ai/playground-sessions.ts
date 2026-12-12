import type { ToolTraceEvent } from './brain-tools'
import type { AiEffort, AiProvider, StoredChatAttachment } from './types'

export const DEFAULT_SESSION_TITLE = 'New conversation'
const MAX_TITLE_LENGTH = 72

export interface PlaygroundSessionSummary {
  id: string
  title: string
  provider: AiProvider | string | null
  model: string | null
  effort?: AiEffort | null
  message_count: number
  total_prompt_tokens?: number
  total_completion_tokens?: number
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
  effort?: AiEffort | string | null
  attachments?: StoredChatAttachment[] | null
  tool_events?: ToolTraceEvent[] | null
  created_at: string
}

export interface PlaygroundActionRecord {
  id: string
  session_id: string
  tool_name: string
  title: string
  summary: string
  args: Record<string, unknown>
  required_role: 'agent' | 'admin'
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed'
  result: Record<string, unknown> | null
  error_message: string | null
  created_at: string
  executed_at: string | null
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
