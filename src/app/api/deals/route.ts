import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid } from '@/lib/api/v1/pagination'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(request: Request) {
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const pipelineId = typeof body.pipeline_id === 'string' ? body.pipeline_id.trim() : ''
  const stageId = typeof body.stage_id === 'string' ? body.stage_id.trim() : ''
  const contactId =
    typeof body.contact_id === 'string' && body.contact_id.trim()
      ? body.contact_id.trim()
      : null

  if (!title) {
    return NextResponse.json({ error: 'Deal title is required' }, { status: 400 })
  }
  if (!isUuid(pipelineId)) {
    return NextResponse.json({ error: 'Valid pipeline_id is required' }, { status: 400 })
  }
  if (!isUuid(stageId)) {
    return NextResponse.json({ error: 'Valid stage_id is required' }, { status: 400 })
  }
  if (contactId !== null && !isUuid(contactId)) {
    return NextResponse.json({ error: 'Invalid contact_id' }, { status: 400 })
  }

  const rawValue = body.value
  const value =
    typeof rawValue === 'number' && Number.isFinite(rawValue)
      ? rawValue
      : typeof rawValue === 'string' && rawValue.trim() !== '' && Number.isFinite(Number(rawValue))
        ? Number(rawValue)
        : 0

  const currency =
    typeof body.currency === 'string' && body.currency.trim()
      ? body.currency.trim().toUpperCase().slice(0, 10)
      : 'USD'
  const assignedTo =
    typeof body.assigned_to === 'string' && body.assigned_to.trim()
      ? body.assigned_to.trim()
      : null
  if (assignedTo !== null && !isUuid(assignedTo)) {
    return NextResponse.json({ error: 'Invalid assigned_to' }, { status: 400 })
  }

  const notes =
    typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
  const expectedCloseDate =
    typeof body.expected_close_date === 'string' && body.expected_close_date.trim()
      ? body.expected_close_date.trim()
      : null

  const { data: deal, error } = await ctx.supabase
    .from('deals')
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      contact_id: contactId,
      assigned_to: assignedTo,
      title,
      value,
      currency,
      notes,
      expected_close_date: expectedCloseDate,
      status: 'open',
    })
    .select('*')
    .single()

  if (error || !deal) {
    console.error('[deals POST] insert error:', error)
    return NextResponse.json({ error: t('common.insertFailed') }, { status: 400 })
  }

  return NextResponse.json({ deal }, { status: 201 })
}
