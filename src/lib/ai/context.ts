import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string
  content_text: string | null
}

/**
 * Fetch the last N text or transcribed audio messages of a conversation
 * and map them to the provider-neutral chat shape. Customer messages
 * become `user`; agent and bot messages become `assistant`. Audio rows
 * with a transcript are prefixed with `[Voice note]: `.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text')
    .eq('conversation_id', conversationId)
    .in('content_type', ['text', 'audio'])
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .filter((m) => m.content_text && m.content_text.trim())
    .map((m) => {
      const trimmed = m.content_text!.trim()
      return {
        role: m.sender_type === 'customer' ? 'user' : 'assistant',
        content: m.content_type === 'audio' ? `[Voice note]: ${trimmed}` : trimmed,
      }
    })
}
