import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { isUuid } from '@/lib/api/v1/pagination'
import { executeApprovedAction } from '@/lib/ai/brain-tools'

type Params = { params: Promise<{ id: string }> }

/**
 * POST /api/ai/playground/actions/[id]  (agent+)
 *
 * Body: { decision: 'approve' | 'reject' }
 *
 * Executes a pending Workspace Brain proposed write action strictly under the
 * authenticated caller's RLS-scoped Supabase client and account role, or marks
 * it rejected.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId, role } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const body = await request.json().catch(() => null)
    const decision = body?.decision
    if (decision !== 'approve' && decision !== 'reject') {
      return NextResponse.json(
        { error: 'Decision must be "approve" or "reject"' },
        { status: 400 },
      )
    }

    const { data: action, error: loadErr } = await supabase
      .from('ai_playground_actions')
      .select(
        'id, session_id, tool_name, title, summary, args, required_role, status, result, error_message, created_at, executed_at',
      )
      .eq('id', id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .maybeSingle()

    if (loadErr) {
      console.error('[ai/playground/actions POST] load error:', loadErr)
      return NextResponse.json({ error: 'Failed to load action' }, { status: 500 })
    }
    if (!action) {
      return NextResponse.json({ error: 'Action not found' }, { status: 404 })
    }
    if (action.status !== 'pending') {
      return NextResponse.json(
        { error: `Action is already ${action.status}` },
        { status: 409 },
      )
    }

    if (decision === 'reject') {
      const { data: updated, error: updErr } = await supabase
        .from('ai_playground_actions')
        .update({ status: 'rejected', executed_at: new Date().toISOString() })
        .eq('id', id)
        .eq('account_id', accountId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle()
      if (updErr || !updated) {
        return NextResponse.json({ error: 'Failed to update action' }, { status: 500 })
      }
      return NextResponse.json({ action: updated })
    }

    const requiredRole = (action.required_role === 'admin' ? 'admin' : 'agent') as 'agent' | 'admin'
    if (!hasMinRole(role, requiredRole)) {
      return NextResponse.json(
        { error: `This action requires the '${requiredRole}' role or higher` },
        { status: 403 },
      )
    }

    const nowIso = new Date().toISOString()
    try {
      const result = await executeApprovedAction(
        { db: supabase, accountId, userId, role },
        {
          tool_name: action.tool_name as string,
          args: (action.args ?? {}) as Record<string, unknown>,
          required_role: requiredRole,
        },
      )
      const { data: updated, error: updErr } = await supabase
        .from('ai_playground_actions')
        .update({
          status: 'executed',
          result,
          error_message: null,
          executed_at: nowIso,
        })
        .eq('id', id)
        .eq('account_id', accountId)
        .eq('user_id', userId)
        .select('*')
        .maybeSingle()
      if (updErr || !updated) {
        return NextResponse.json({ error: 'Failed to save execution status' }, { status: 500 })
      }
      return NextResponse.json({ action: updated })
    } catch (execErr) {
      const message = execErr instanceof Error ? execErr.message : 'Action execution failed'
      const { data: updated } = await supabase
        .from('ai_playground_actions')
        .update({
          status: 'failed',
          error_message: message,
          executed_at: nowIso,
        })
        .eq('id', id)
        .eq('account_id', accountId)
        .eq('user_id', userId)
        .select('*')
        .maybeSingle()
      return NextResponse.json({ error: message, action: updated ?? null }, { status: 400 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
