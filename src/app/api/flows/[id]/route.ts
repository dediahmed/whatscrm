import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { validateFlowForActivation } from '@/lib/flows/validate'
import { MAX_FLOW_TIMEOUT_HOURS } from '@/lib/flows/types'
import { isSafeMediaUrl } from '@/lib/media/safe-url'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')
const MAX_FLOW_NODES = 200

/**
 * GET   /api/flows/[id]  — fetch one flow with its nodes.
 * PUT   /api/flows/[id]  — replace name/trigger/entry/fallback + the
 *                          full node graph.
 * DELETE /api/flows/[id] — hard delete (RLS+CASCADE clean up nodes,
 *                          runs, events).
 *
 * All three require a signed-in caller who belongs to the flow's account.
 */

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  let supabase
  let accountId: string
  try {
    const ctx = await getCurrentAccount()
    supabase = ctx.supabase
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const [{ data: flow }, { data: nodes }] = await Promise.all([
    supabase.from('flows').select('*').eq('id', id).eq('account_id', accountId).maybeSingle(),
    supabase
      .from('flow_nodes')
      .select('*')
      .eq('flow_id', id)
      .order('created_at', { ascending: true }),
  ])
  if (!flow) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ flow, nodes: nodes ?? [] })
}

interface PutBody {
  name?: string
  description?: string | null
  trigger_type?: 'keyword' | 'first_inbound_message' | 'manual'
  trigger_config?: Record<string, unknown>
  entry_node_id?: string | null
  fallback_policy?: Record<string, unknown>
  nodes?: Array<{
    node_key: string
    node_type: string
    config: Record<string, unknown>
    position_x?: number
    position_y?: number
  }>
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params

  // Writes require at least `agent` — the RLS flows_update policy demands
  // it, but this route mutates via the service-role client which bypasses
  // RLS, so the role must be enforced here (a viewer passes ownership).
  let supabase
  let accountId: string
  try {
    const ctx = await requireRole('agent')
    supabase = ctx.supabase
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const { data: owned } = await supabase
    .from('flows')
    .select('id')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!owned) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  const body = (await request.json().catch(() => null)) as PutBody | null
  if (!body) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }
  if (body.name !== undefined && !body.name.trim()) {
    return NextResponse.json(
      { error: t('flows.nameEmpty') },
      { status: 400 },
    )
  }

  if (body.nodes !== undefined) {
    if (!Array.isArray(body.nodes)) {
      return NextResponse.json({ error: 'Invalid nodes array' }, { status: 400 })
    }
    if (body.nodes.length > MAX_FLOW_NODES) {
      return NextResponse.json(
        { error: `Flow cannot exceed ${MAX_FLOW_NODES} nodes` },
        { status: 400 },
      )
    }
    for (const node of body.nodes) {
      if (node?.node_type === 'send_media') {
        const rawUrl = node.config?.media_url
        if (typeof rawUrl === 'string' && rawUrl.trim() && !isSafeMediaUrl(rawUrl.trim())) {
          return NextResponse.json({ error: 'Invalid media URL' }, { status: 400 })
        }
      }
    }
  }

  if (!isValidFallbackPolicy(body.fallback_policy)) {
    return NextResponse.json(
      { error: t('flows.timeoutHoursInvalid', { max: MAX_FLOW_TIMEOUT_HOURS }) },
      { status: 400 },
    )
  }

  const admin = supabaseAdmin()

  const activeBlockers = await validateIfActive(admin, id, accountId, body)
  if (activeBlockers) {
    return NextResponse.json(
      { error: t('flows.cannotSaveActive'), issues: activeBlockers },
      { status: 422 },
    )
  }

  const flowPatch: Record<string, unknown> = {}
  if (body.name !== undefined) flowPatch.name = body.name.trim()
  if (body.description !== undefined)
    flowPatch.description = body.description
  if (body.trigger_type !== undefined) flowPatch.trigger_type = body.trigger_type
  if (body.trigger_config !== undefined)
    flowPatch.trigger_config = body.trigger_config
  if (body.entry_node_id !== undefined)
    flowPatch.entry_node_id = body.entry_node_id
  if (body.fallback_policy !== undefined)
    flowPatch.fallback_policy = body.fallback_policy

  if (body.nodes !== undefined) {
    const { error: graphErr } = await supabase.rpc('replace_flow_graph', {
      p_flow_id: id,
      p_nodes: body.nodes.map((n) => ({
        node_key: n.node_key,
        node_type: n.node_type,
        config: n.config,
        position_x: n.position_x ?? 0,
        position_y: n.position_y ?? 0,
      })),
      p_flow: flowPatch,
    })
    if (graphErr) {
      console.error('[flows/[id] PUT] replace_flow_graph error:', graphErr)
      return NextResponse.json({ error: 'Failed to save flow' }, { status: 500 })
    }
  } else {
    const { error: updErr } = await admin
      .from('flows')
      .update({ ...flowPatch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
    if (updErr) {
      console.error('[flows/[id] PUT] update error:', updErr)
      return NextResponse.json({ error: 'Failed to save flow' }, { status: 500 })
    }
  }

  // Re-fetch and return the new state — the editor uses the response
  // to reconcile its local form state.
  const [{ data: flow }, { data: nodes }] = await Promise.all([
    admin.from('flows').select('*').eq('id', id).eq('account_id', accountId).maybeSingle(),
    admin
      .from('flow_nodes')
      .select('*')
      .eq('flow_id', id)
      .order('created_at', { ascending: true }),
  ])
  return NextResponse.json({ flow, nodes: nodes ?? [] })
}

function isValidFallbackPolicy(policy: unknown): boolean {
  if (policy === undefined) return true
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return false
  const hours = (policy as { on_timeout_hours?: unknown }).on_timeout_hours
  if (hours === undefined) return true
  return (
    typeof hours === 'number' &&
    Number.isFinite(hours) &&
    hours > 0 &&
    hours <= MAX_FLOW_TIMEOUT_HOURS
  )
}

async function validateIfActive(
  admin: ReturnType<typeof supabaseAdmin>,
  flowId: string,
  accountId: string,
  body: PutBody,
): Promise<ReturnType<typeof validateFlowForActivation> | null> {
  const { data: current } = await admin
    .from('flows')
    .select('name, status, trigger_type, trigger_config, entry_node_id')
    .eq('id', flowId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!current || current.status !== 'active') return null

  const nodes =
    body.nodes ??
    ((
      await admin
        .from('flow_nodes')
        .select('node_key, node_type, config')
        .eq('flow_id', flowId)
    ).data ?? [])

  const issues = validateFlowForActivation(
    {
      name: body.name !== undefined ? body.name.trim() : current.name,
      trigger_type: body.trigger_type ?? current.trigger_type,
      trigger_config: body.trigger_config ?? current.trigger_config ?? {},
      entry_node_id:
        body.entry_node_id !== undefined
          ? body.entry_node_id
          : current.entry_node_id,
    },
    nodes,
  )
  return issues.some((i) => i.severity === 'error') ? issues : null
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params

  // Writes require at least `agent` — see the PUT handler note. The
  // service-role client below bypasses the agent-gated flows_delete RLS.
  let accountId: string
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  // CASCADE on flow_nodes / flow_runs / flow_run_events handles the
  // children. Active runs end abruptly — there's no graceful "drain"
  // mechanism in v1, but that's intentional: deleting a flow is a
  // deliberate destructive action and the partial unique index will
  // free up the contact for new triggers immediately.
  const { data: deleted, error } = await supabaseAdmin()
    .from('flows')
    .delete()
    .eq('id', id)
    .eq('account_id', accountId)
    .select('id')
  if (error) {
    console.error('[flows/[id] DELETE] error:', error)
    return NextResponse.json({ error: 'Failed to delete flow' }, { status: 500 })
  }
  if (!deleted || deleted.length === 0) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}

