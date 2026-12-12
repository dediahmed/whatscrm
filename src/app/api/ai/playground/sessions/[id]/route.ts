import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid } from '@/lib/api/v1/pagination'

type Params = { params: Promise<{ id: string }> }

/**
 * GET /api/ai/playground/sessions/[id]  (agent+)
 *
 * Load one saved Playground conversation session and its ordered message log.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const { data: session, error: sessErr } = await supabase
      .from('ai_playground_sessions')
      .select(
        'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at'
      )
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .maybeSingle()

    if (sessErr) {
      console.error('[ai/playground/sessions/[id] GET] session error:', sessErr)
      return NextResponse.json({ error: 'Failed to load conversation' }, { status: 500 })
    }
    if (!session) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const { data: messages, error: msgErr } = await supabase
      .from('ai_playground_messages')
      .select(
        'id, role, content, handoff, provider, model, effort, attachments, tool_events, created_at'
      )
      .eq('session_id', id)
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })

    if (msgErr) {
      console.error('[ai/playground/sessions/[id] GET] messages error:', msgErr)
      return NextResponse.json({ error: 'Failed to load messages' }, { status: 500 })
    }

    const { data: actions, error: actionsError } = await supabase
      .from('ai_playground_actions')
      .select('id, session_id, tool_name, title, summary, args, required_role, status, result, error_message, created_at, executed_at')
      .eq('session_id', id)
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })

    if (actionsError) {
      return NextResponse.json({ error: 'Failed to load session actions' }, { status: 500 })
    }

    return NextResponse.json({
      session,
      messages: messages ?? [],
      actions: actions ?? [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/ai/playground/sessions/[id]  (agent+)
 *
 * Rename a saved Playground conversation session.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const body = await request.json().catch(() => null)
    const rawTitle = typeof body?.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : ''
    if (!rawTitle) {
      return NextResponse.json({ error: 'Title is required' }, { status: 400 })
    }
    const title = rawTitle.slice(0, 120)

    const { data: session, error } = await supabase
      .from('ai_playground_sessions')
      .update({ title, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .select(
        'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at'
      )
      .maybeSingle()

    if (error) {
      console.error('[ai/playground/sessions/[id] PATCH] error:', error)
      return NextResponse.json({ error: 'Failed to rename conversation' }, { status: 500 })
    }
    if (!session) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    return NextResponse.json({ session })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/playground/sessions/[id]  (agent+)
 *
 * Delete a saved Playground conversation session and its messages (CASCADE).
 */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const { data: deleted, error } = await supabase
      .from('ai_playground_sessions')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .select('id')

    if (error) {
      console.error('[ai/playground/sessions/[id] DELETE] error:', error)
      return NextResponse.json({ error: 'Failed to delete conversation' }, { status: 500 })
    }
    if (!deleted || deleted.length === 0) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
