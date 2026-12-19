import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getTemplate } from '@/lib/automations/templates'
import { insertSteps, type BuilderStepInput } from '@/lib/automations/steps-tree'
import {
  validateStepsForActivation,
  validateTriggerForActivation,
} from '@/lib/automations/validate'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    const { data, error } = await supabase
      .from('automations')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) {
      console.error('[automations GET] error:', error)
      return NextResponse.json({ error: 'Failed to load automations' }, { status: 500 })
    }
    return NextResponse.json({ automations: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  // Creating an automation is a write — the RLS automations_insert policy
  // requires `agent`, but this route inserts via the service-role client
  // which bypasses RLS, so the role must be enforced here.
  let userId: string
  let accountId: string
  try {
    const ctx = await requireRole('agent')
    userId = ctx.userId
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })

  const { name, description, trigger_type, trigger_config, is_active, steps, template } = body

  let effectiveSteps: BuilderStepInput[] | undefined = steps
  let effectiveName = name
  let effectiveDescription = description
  let effectiveTriggerType = trigger_type
  let effectiveTriggerConfig = trigger_config

  if (template && (!steps || steps.length === 0)) {
    const tpl = getTemplate(template)
    if (tpl) {
      effectiveName = effectiveName ?? tpl.name
      effectiveDescription = effectiveDescription ?? tpl.description
      effectiveTriggerType = effectiveTriggerType ?? tpl.trigger_type
      effectiveTriggerConfig = effectiveTriggerConfig ?? tpl.trigger_config
      effectiveSteps = tpl.steps as unknown as BuilderStepInput[]
    }
  }

  if (!effectiveName || !effectiveTriggerType) {
    return NextResponse.json(
      { error: t('automations.nameTriggerRequired') },
      { status: 400 },
    )
  }

  // Block activation of a clearly broken automation up-front instead of
  // letting every trigger silently produce a failed log row. Drafts
  // (is_active=false) are allowed to be incomplete so users can save
  // progress mid-build.
  if (is_active) {
    const issues = [
      ...validateTriggerForActivation(effectiveTriggerType, effectiveTriggerConfig ?? {}),
      ...validateStepsForActivation(
        (effectiveSteps ?? []) as unknown as { step_type: string; step_config: Record<string, unknown> }[],
      ),
    ].filter((i) => i.severity !== 'warning')
    if (issues.length > 0) {
      return NextResponse.json(
        { error: t('automations.invalidActivateConfig'), issues },
        { status: 400 },
      )
    }
  }

  const admin = supabaseAdmin()
  const { data: automation, error: insertErr } = await admin
    .from('automations')
    .insert({
      user_id: userId,
      account_id: accountId,
      name: effectiveName,
      description: effectiveDescription ?? null,
      trigger_type: effectiveTriggerType,
      trigger_config: effectiveTriggerConfig ?? {},
      is_active: !!is_active,
    })
    .select()
    .single()

  if (insertErr || !automation) {
    console.error('[automations POST] insert error:', insertErr)
    return NextResponse.json(
      { error: t('common.insertFailed') },
      { status: 500 },
    )
  }

  if (effectiveSteps && effectiveSteps.length > 0) {
    let err: string | null = null
    try {
      err = await insertSteps(automation.id, effectiveSteps)
    } catch (e) {
      await admin.from('automations').delete().eq('id', automation.id).eq('account_id', accountId)
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Invalid automation steps' },
        { status: 400 },
      )
    }
    if (err) {
      console.error('[automations POST] insertSteps error:', err)
      await admin.from('automations').delete().eq('id', automation.id).eq('account_id', accountId)
      return NextResponse.json({ error: t('common.insertFailed') }, { status: 500 })
    }
  }

  return NextResponse.json({ automation }, { status: 201 })
}
