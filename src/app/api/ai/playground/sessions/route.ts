import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

/**
 * GET /api/ai/playground/sessions  (agent+)
 *
 * List the caller's saved AI Playground conversation sessions inside the
 * active account, newest activity first (up to 50).
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const { data, error } = await supabase
      .from('ai_playground_sessions')
      .select(
        'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at'
      )
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .order('last_message_at', { ascending: false })
      .limit(50)

    if (error) {
      console.error('[ai/playground/sessions GET] error:', error)
      return NextResponse.json(
        { error: 'Failed to load conversation history' },
        { status: 500 },
      )
    }

    return NextResponse.json({ sessions: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
