import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid } from '@/lib/api/v1/pagination'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { checkRateLimit } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import type { DealStatus } from '@/types'

const t = getT('Api')
const DEAL_STAGE_COOLDOWN_MS = 60_000
const VALID_STATUSES = new Set<DealStatus>(['open', 'won', 'lost'])

function notFound() {
  return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return notFound()

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }

  const { data: prev, error: prevErr } = await ctx.supabase
    .from('deals')
    .select('id, account_id, pipeline_id, stage_id, contact_id, title, value, currency, status')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()

  if (prevErr) {
    console.error('[deals/[id] PATCH] load error:', prevErr)
    return NextResponse.json({ error: 'Failed to load deal' }, { status: 500 })
  }
  if (!prev) return notFound()

  const update: Record<string, unknown> = {}

  if ('title' in body) {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) {
      return NextResponse.json({ error: 'Deal title cannot be empty' }, { status: 400 })
    }
    update.title = title
  }
  if ('value' in body) {
    const raw = body.value
    const parsed =
      typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN
    if (!Number.isFinite(parsed)) {
      return NextResponse.json({ error: 'Invalid deal value' }, { status: 400 })
    }
    update.value = parsed
  }
  if ('currency' in body) {
    if (typeof body.currency === 'string' && body.currency.trim()) {
      update.currency = body.currency.trim().toUpperCase().slice(0, 10)
    }
  }
  if ('contact_id' in body) {
    if (body.contact_id === null || body.contact_id === '') {
      update.contact_id = null
    } else if (typeof body.contact_id === 'string' && isUuid(body.contact_id)) {
      update.contact_id = body.contact_id
    } else {
      return NextResponse.json({ error: 'Invalid contact_id' }, { status: 400 })
    }
  }
  if ('pipeline_id' in body) {
    if (typeof body.pipeline_id === 'string' && isUuid(body.pipeline_id)) {
      update.pipeline_id = body.pipeline_id
    } else {
      return NextResponse.json({ error: 'Invalid pipeline_id' }, { status: 400 })
    }
  }
  if ('stage_id' in body) {
    if (typeof body.stage_id === 'string' && isUuid(body.stage_id)) {
      update.stage_id = body.stage_id
    } else {
      return NextResponse.json({ error: 'Invalid stage_id' }, { status: 400 })
    }
  }
  if ('assigned_to' in body) {
    if (body.assigned_to === null || body.assigned_to === '') {
      update.assigned_to = null
    } else if (typeof body.assigned_to === 'string' && isUuid(body.assigned_to)) {
      update.assigned_to = body.assigned_to
    } else {
      return NextResponse.json({ error: 'Invalid assigned_to' }, { status: 400 })
    }
  }
  if ('notes' in body) {
    update.notes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
  }
  if ('expected_close_date' in body) {
    update.expected_close_date =
      typeof body.expected_close_date === 'string' && body.expected_close_date.trim()
        ? body.expected_close_date.trim()
        : null
  }
  if ('status' in body) {
    if (typeof body.status !== 'string' || !VALID_STATUSES.has(body.status as DealStatus)) {
      return NextResponse.json({ error: 'Invalid deal status' }, { status: 400 })
    }
    update.status = body.status
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ deal: prev })
  }

  const { data: next, error: updErr } = await ctx.supabase
    .from('deals')
    .update(update)
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .select('*')
    .single()

  if (updErr || !next) {
    console.error('[deals/[id] PATCH] update error:', updErr)
    return NextResponse.json({ error: 'Failed to update deal' }, { status: 400 })
  }

  const stageChanged = prev.stage_id !== next.stage_id
  const statusChanged =
    prev.status !== next.status && (next.status === 'won' || next.status === 'lost')

  if (stageChanged || statusChanged) {
    after(async () => {
      try {
        const admin = supabaseAdmin()
        const [stageRes, contactRes] = await Promise.all([
          admin
            .from('pipeline_stages')
            .select('name')
            .eq('id', next.stage_id)
            .maybeSingle(),
          next.contact_id
            ? admin
                .from('contacts')
                .select('name, company')
                .eq('id', next.contact_id)
                .eq('account_id', ctx.accountId)
                .maybeSingle()
            : Promise.resolve({ data: null }),
        ])

        const stageName = (stageRes.data as { name?: string } | null)?.name
        const contactRow = contactRes.data as {
          name?: string | null
          company?: string | null
        } | null
        const contactCtx = contactRow
          ? { name: contactRow.name ?? null, company: contactRow.company ?? null }
          : undefined

        const baseDeal = {
          id: next.id as string,
          title: next.title as string,
          value: Number(next.value ?? 0),
          currency: (next.currency as string | undefined) ?? undefined,
          pipeline_id: next.pipeline_id as string,
          stage_id: next.stage_id as string,
          stage_name: stageName,
          status: next.status as string,
        }

        if (stageChanged) {
          const dedupe = checkRateLimit(
            `deal-stage:${ctx.accountId}:${id}:${next.stage_id}`,
            { limit: 1, windowMs: DEAL_STAGE_COOLDOWN_MS },
          )
          if (dedupe.success) {
            await runAutomationsForTrigger({
              accountId: ctx.accountId,
              triggerType: 'deal_stage_changed',
              contactId: (next.contact_id as string | null) ?? null,
              context: {
                contact: contactCtx,
                deal: {
                  ...baseDeal,
                  from_stage_id: prev.stage_id as string,
                },
              },
            })
          }
        }

        if (statusChanged) {
          await runAutomationsForTrigger({
            accountId: ctx.accountId,
            triggerType: 'deal_status_changed',
            contactId: (next.contact_id as string | null) ?? null,
            context: {
              contact: contactCtx,
              deal: baseDeal,
            },
          })
        }
      } catch (err) {
        console.error('[deals/[id] PATCH] automation dispatch error:', err)
      }
    })
  }

  return NextResponse.json({ deal: next })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return notFound()

  const { data: deleted, error } = await ctx.supabase
    .from('deals')
    .delete()
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .select('id')

  if (error) {
    console.error('[deals/[id] DELETE] error:', error)
    return NextResponse.json({ error: 'Failed to delete deal' }, { status: 500 })
  }
  if (!deleted || deleted.length === 0) return notFound()

  return NextResponse.json({ ok: true })
}
