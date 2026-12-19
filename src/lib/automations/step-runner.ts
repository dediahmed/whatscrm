import type {
  AssignConversationStepConfig,
  Automation,
  AutomationStep,
  ConditionStepConfig,
  CreateDealStepConfig,
  InteractiveMessagePayload,
  SendButtonsStepConfig,
  SendCatalogStepConfig,
  SendListStepConfig,
  SendMessageStepConfig,
  SendTemplateStepConfig,
  SendVoiceStepConfig,
  SendWebhookStepConfig,
  TagStepConfig,
  UpdateContactFieldStepConfig,
} from '@/types'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { addContactTagIfAbsent } from '@/lib/contacts/tag-write'
import { MAX_TAG_CHAIN_DEPTH, getTagChainDepth } from '@/lib/contacts/tag-chain'
import {
  engineSendInteractive,
  engineSendTemplate,
  engineSendText,
  engineSendVoice,
} from '@/lib/whatsapp/engine-send'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { getT } from '@/lib/i18n/translate'
import { isWithinTimeWindow } from './time-of-day'
import {
  interpolate,
  type AutomationContext,
  type DispatchInput,
} from './triggers'

const tErr = getT('LibErrors.engine')

/** How long a `wait_for_reply` step waits: WhatsApp's 24h service window. */
export const REPLY_WAIT_MS = 24 * 60 * 60 * 1000

export interface ExecuteArgs {
  automation: Automation
  contactId: string | null
  context: AutomationContext
  parentStepId: string | null
  branch: 'yes' | 'no' | null
  startPosition: number
  logId: string | null
  triggerEvent: string
  depth?: number
}

export function waitsForReply(step: AutomationStep): boolean {
  if (step.step_type !== 'send_buttons' && step.step_type !== 'send_list') return false
  return (step.step_config as SendButtonsStepConfig).wait_for_reply === true
}

/**
 * Park the run after an interactive send until the contact replies.
 * The newest menu wins: any other run already waiting on this contact
 * is superseded, so a reply can never resume a stale menu.
 */
export async function parkForReply(step: AutomationStep, args: ExecuteArgs): Promise<void> {
  if (!args.contactId) throw new Error(tErr('needsContact', { step: step.step_type }))
  const db = supabaseAdmin()
  const { error: supErr } = await db
    .from('automation_pending_executions')
    .update({ status: 'superseded' })
    .eq('account_id', args.automation.account_id)
    .eq('contact_id', args.contactId)
    .eq('status', 'awaiting_reply')
  if (supErr) throw new Error(tErr('parkForReplyFailed', { message: supErr.message }))
  const { error } = await db.from('automation_pending_executions').insert({
    automation_id: args.automation.id,
    account_id: args.automation.account_id,
    user_id: args.automation.user_id,
    contact_id: args.contactId,
    log_id: args.logId,
    parent_step_id: args.parentStepId,
    branch: args.branch,
    next_step_position: step.position + 1,
    parked_step_id: step.id,
    context: args.context,
    // For awaiting_reply rows run_at is the reply deadline (migration 045).
    run_at: new Date(Date.now() + REPLY_WAIT_MS).toISOString(),
    status: 'awaiting_reply',
  })
  if (error) throw new Error(tErr('parkForReplyFailed', { message: error.message }))
}

export type RunStepResult =
  | string
  | void
  | { status: 'success' | 'skipped'; detail?: string }

const CONTACT_VAR_RE = /\{\{\s*contact\.(name|company)\s*\}\}/

async function hydrateContactIfNeeded(
  templates: Array<string | undefined>,
  args: ExecuteArgs,
): Promise<void> {
  if (!args.contactId || args.context.contact) return
  if (!templates.some((tpl) => typeof tpl === 'string' && CONTACT_VAR_RE.test(tpl))) return
  const { data } = await supabaseAdmin()
    .from('contacts')
    .select('name, company')
    .eq('id', args.contactId)
    .eq('account_id', args.automation.account_id)
    .maybeSingle()
  const row = data as { name?: string | null; company?: string | null } | null
  args.context.contact = {
    name: row?.name ?? null,
    company: row?.company ?? null,
  }
}

export async function runStep(
  step: AutomationStep,
  args: ExecuteArgs,
  dispatchTrigger: (input: DispatchInput) => Promise<void>,
): Promise<RunStepResult> {
  const db = supabaseAdmin()

  switch (step.step_type) {
    case 'send_message': {
      const cfg = step.step_config as SendMessageStepConfig
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'send_message' }))
      await hydrateContactIfNeeded([cfg.text], args)
      const text = interpolate(cfg.text, args.context)
      if (!text.trim()) throw new Error(tErr('emptyText'))
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendText({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        text,
      })
      return `sent via Meta (${whatsapp_message_id})`
    }

    case 'send_voice': {
      const cfg = step.step_config as SendVoiceStepConfig
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'send_voice' }))
      const rawText = cfg.text ?? ''
      const hasPlaceholders = /\{\{[^}]+\}\}/.test(rawText)
      await hydrateContactIfNeeded([rawText], args)
      const text = interpolate(rawText, args.context)
      if (!text.trim()) throw new Error(tErr('emptyText'))
      const conversationId = await resolveConversationId(args)
      const res = await engineSendVoice({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        text,
        voiceId: cfg.voice_id || undefined,
        modelId: cfg.model_id || undefined,
        source: 'automation',
        enforce24hWindow: true,
        fallbackToText: cfg.fallback_to_text ?? true,
        staticCacheKey: hasPlaceholders
          ? undefined
          : `${args.automation.account_id}:automation:${cfg.voice_id ?? ''}:${cfg.model_id ?? ''}:${text}`,
      })
      if ('skipped' in res) {
        return { status: 'skipped', detail: res.reason }
      }
      if (res.fallback_used) {
        return {
          status: 'success',
          detail: `fallback text sent via Meta (${res.whatsapp_message_id}): ${res.fallback_reason}`,
        }
      }
      return {
        status: 'success',
        detail: `voice sent via Meta (${res.whatsapp_message_id})`,
      }
    }

    case 'send_buttons':
    case 'send_list':
    case 'send_catalog': {
      const raw = step.step_config as SendButtonsStepConfig | SendListStepConfig | SendCatalogStepConfig
      await hydrateContactIfNeeded([raw.body, raw.header, raw.footer], args)
      const payload = {
        ...raw,
        ...(typeof raw.body === 'string'
          ? { body: interpolate(raw.body, args.context) }
          : {}),
        ...(typeof raw.header === 'string' && raw.header.trim()
          ? { header: interpolate(raw.header, args.context) }
          : {}),
        ...(typeof raw.footer === 'string' && raw.footer.trim()
          ? { footer: interpolate(raw.footer, args.context) }
          : {}),
      } as InteractiveMessagePayload
      if (!args.contactId) throw new Error(tErr('needsContact', { step: step.step_type }))
      // Validate against Meta's limits before the network call so a bad
      // payload surfaces as a clear failed-step detail rather than a raw
      // Meta 400 mid-conversation.
      const check = validateInteractivePayload(payload)
      if (!check.ok) throw new Error(check.error)
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendInteractive({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        payload,
      })
      return `interactive sent via Meta (${whatsapp_message_id})`
    }

    case 'send_template': {
      const cfg = step.step_config as SendTemplateStepConfig
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'send_template' }))
      if (!cfg.template_name) throw new Error(tErr('needsTemplateName'))
      const conversationId = await resolveConversationId(args)
      // Meta templates use positional {{1}}, {{2}}, … placeholders, so
      // we MUST emit params in strict numeric order. Lexicographic sort
      // of "1", "2", …, "10" yields "1", "10", "2", … which silently
      // scrambles every template with >=10 variables.
      const params = cfg.variables
        ? Object.keys(cfg.variables)
            .sort((a, b) => {
              const na = Number(a)
              const nb = Number(b)
              const aNum = Number.isFinite(na)
              const bNum = Number.isFinite(nb)
              if (aNum && bNum) return na - nb
              if (aNum) return -1
              if (bNum) return 1
              return a.localeCompare(b)
            })
            .map((k) => String(cfg.variables![k]))
        : []
      const { whatsapp_message_id } = await engineSendTemplate({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        templateName: cfg.template_name,
        language: cfg.language,
        params,
      })
      return `template sent via Meta (${whatsapp_message_id})`
    }

    case 'add_tag': {
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error(tErr('needsContactAndTag', { step: 'add_tag' }))
      const added = await addContactTagIfAbsent(db, {
        accountId: args.automation.account_id,
        contactId: args.contactId,
        tagId: cfg.tag_id,
      })
      if (!added) return `tag ${cfg.tag_id} already present`

      const depth = getTagChainDepth(args.context)
      if (depth >= MAX_TAG_CHAIN_DEPTH) {
        console.warn('[automations] tag_added chain depth limit reached', {
          automationId: args.automation.id,
          contactId: args.contactId,
          tagId: cfg.tag_id,
          depth,
        })
        return `tag ${cfg.tag_id} added; tag_added dispatch skipped at depth ${depth}`
      }

      await dispatchTrigger({
        accountId: args.automation.account_id,
        triggerType: 'tag_added',
        contactId: args.contactId,
        context: {
          ...args.context,
          tag_id: cfg.tag_id,
          vars: {
            ...(args.context.vars ?? {}),
            _tag_chain_depth: depth + 1,
          },
        },
      })
      return `tag ${cfg.tag_id} added and tag_added dispatched`
    }

    case 'remove_tag': {
      // See add_tag: tenant scoping relies on the runAutomationsForTrigger
      // ownership guard, since contact_tags carries no account_id.
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error(tErr('needsContactAndTag', { step: 'remove_tag' }))
      await db
        .from('contact_tags')
        .delete()
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.tag_id)
      return `tag ${cfg.tag_id} removed`
    }

    case 'assign_conversation': {
      const cfg = step.step_config as AssignConversationStepConfig
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'assign_conversation' }))
      let agentId = cfg.agent_id
      if (cfg.mode === 'round_robin') {
        // Pick any member of the account. The existing implementation
        // only ever returned the automation's author; preserving that
        // shape until a real round-robin algorithm replaces it.
        const { data: profiles } = await db
          .from('profiles')
          .select('user_id')
          .eq('account_id', args.automation.account_id)
          .limit(1)
        agentId = profiles?.[0]?.user_id
      }
      if (!agentId) return 'no agent resolved'
      // Verify the target agent actually belongs to this automation's account.
      const { data: member } = await db
        .from('profiles')
        .select('user_id')
        .eq('account_id', args.automation.account_id)
        .eq('user_id', agentId)
        .maybeSingle()
      if (!member) return 'agent does not belong to account'
      await db
        .from('conversations')
        .update({ assigned_agent_id: agentId })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId)
      return `assigned to ${agentId}`
    }

    case 'update_contact_field': {
      const cfg = step.step_config as UpdateContactFieldStepConfig
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'update_contact_field' }))
      await hydrateContactIfNeeded([cfg.value], args)
      // Resolve workflow variables ({{ vars.* }}, {{ message.text }}) so custom
      // values can be populated dynamically from the triggering context.
      const value = interpolate(cfg.value, args.context)

      // Custom fields are encoded as `custom:<custom_field_id>`; anything else
      // is a built-in contact column.
      if (cfg.field.startsWith('custom:')) {
        const customFieldId = cfg.field.slice('custom:'.length)
        if (!customFieldId) {
          return `field ${cfg.field} not writable from automations`
        }
        // Defense in depth: the service-role client bypasses RLS, so confirm
        // the field definition belongs to this account before writing.
        const { data: field } = await db
          .from('custom_fields')
          .select('id')
          .eq('id', customFieldId)
          .eq('account_id', args.automation.account_id)
          .maybeSingle()
        if (!field) {
          return `field ${cfg.field} not writable from automations`
        }
        // Upsert on the table's UNIQUE(contact_id, custom_field_id) so repeated
        // runs overwrite rather than duplicate. Tenancy is enforced above and,
        // for the contact side, by the entry-point ownership guard.
        await db
          .from('contact_custom_values')
          .upsert(
            { contact_id: args.contactId, custom_field_id: customFieldId, value },
            { onConflict: 'contact_id,custom_field_id' },
          )
        return `custom field updated`
      }

      const allowed = new Set(['name', 'email', 'company'])
      if (!allowed.has(cfg.field)) {
        return `field ${cfg.field} not writable from automations`
      }
      // Defense in depth: scope the service-role write to the account so
      // a future caller that skips the entry-point ownership guard still
      // cannot write across tenants.
      await db
        .from('contacts')
        .update({ [cfg.field]: value, updated_at: new Date().toISOString() })
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id)
      return `${cfg.field} updated`
    }

    case 'create_deal': {
      const cfg = step.step_config as CreateDealStepConfig
      if (!cfg.pipeline_id || !cfg.stage_id) throw new Error(tErr('needsPipelineStage'))
      // Defense in depth: verify pipeline & stage belong to this account before writing via admin client.
      const { data: pipeline } = await db
        .from('pipelines')
        .select('id')
        .eq('id', cfg.pipeline_id)
        .eq('account_id', args.automation.account_id)
        .maybeSingle()
      if (!pipeline) throw new Error('Pipeline does not belong to account')
      const { data: stage } = await db
        .from('pipeline_stages')
        .select('id')
        .eq('id', cfg.stage_id)
        .eq('pipeline_id', cfg.pipeline_id)
        .maybeSingle()
      if (!stage) throw new Error('Stage does not belong to pipeline')
      // Match the account's configured default currency rather than
      // the static `deals.currency` DB default — keeps automation-
      // created deals consistent with the one-currency-per-account
      // rule (issue #218). Fall back to USD if the row is somehow
      // missing the value (pre-021 forks).
      const { data: acct } = await db
        .from('accounts')
        .select('default_currency')
        .eq('id', args.automation.account_id)
        .maybeSingle()
      await hydrateContactIfNeeded([cfg.title], args)
      const { error: dealErr } = await db.from('deals').insert({
        // Tenancy + audit, same split as automation_logs above.
        account_id: args.automation.account_id,
        user_id: args.automation.user_id,
        pipeline_id: cfg.pipeline_id,
        stage_id: cfg.stage_id,
        contact_id: args.contactId,
        title: interpolate(cfg.title, args.context),
        value: cfg.value ?? 0,
        currency: acct?.default_currency ?? 'USD',
        status: 'open',
      })
      if (dealErr) throw new Error(dealErr.message)
      return 'deal created'
    }

    case 'send_webhook': {
      const cfg = step.step_config as SendWebhookStepConfig
      if (!cfg.url) throw new Error(tErr('needsUrl'))
      // SSRF guard: the URL and headers are account-controlled and the
      // server makes the request, so refuse any destination that resolves
      // to a private / loopback / link-local / reserved address. Mirrors
      // the webhook_endpoints delivery path (see lib/webhooks/deliver.ts).
      if (!(await isDeliverableUrl(cfg.url))) {
        throw new Error(tErr('destinationNotAllowed'))
      }
      await hydrateContactIfNeeded([cfg.body_template], args)
      const body = cfg.body_template ? interpolate(cfg.body_template, args.context) : JSON.stringify(args.context)
      const res = await fetch(cfg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cfg.headers ?? {}) },
        body,
        // Do NOT follow redirects — a public URL could 3xx-bounce to an
        // internal address, defeating the guard above. Bound the request
        // so a hung/slow internal host can't tie up the runner.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(tErr('webhookStatus', { status: String(res.status) }))
      return `webhook ${res.status}`
    }

    case 'close_conversation': {
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'close_conversation' }))
      await db
        .from('conversations')
        .update({ status: 'closed', updated_at: new Date().toISOString() })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId)
      return 'conversation closed'
    }

    default:
      return `unknown step: ${step.step_type}`
  }
}

/**
 * Pick the conversation a send-type step should use. Prefer the id the
 * webhook handed us (it's the one that just got the inbound message);
 * fall back to the contact's conversation for resumed/wait paths and
 * manual engine POSTs. Throws if none exists — send steps have
 * no meaningful target without a conversation.
 */
export async function resolveConversationId(args: ExecuteArgs): Promise<string> {
  const fromCtx = args.context.conversation_id
  if (fromCtx) {
    // Re-verify rather than trust the context. Dispatch already checks
    // a caller-supplied id, but a resumed run replays a context that
    // was persisted rows ago, and this is the last point before a
    // service-role write keyed on it (GHSA-m4fx-g6pr-hrw8).
    const { data, error } = await supabaseAdmin()
      .from('conversations')
      .select('id')
      .eq('id', fromCtx)
      .eq('account_id', args.automation.account_id)
      .maybeSingle()
    if (error) throw new Error(getT('LibErrors.send')('conversationLookupFailed', { message: error.message }))
    if (!data?.id) throw new Error(tErr('conversationNotInAccount'))
    return data.id as string
  }
  if (!args.contactId) throw new Error(tErr('noContactForConversation'))
  const { data, error } = await supabaseAdmin()
    .from('conversations')
    .select('id')
    .eq('account_id', args.automation.account_id)
    .eq('contact_id', args.contactId)
    .maybeSingle()
  if (error) throw new Error(getT('LibErrors.send')('conversationLookupFailed', { message: error.message }))
  if (!data?.id) {
    throw new Error(
      tErr(args.triggerEvent === 'tag_added' ? 'tagAddedNoConversation' : 'noConversation'),
    )
  }
  return data.id as string
}

export async function evaluateCondition(cfg: ConditionStepConfig, args: ExecuteArgs): Promise<boolean> {
  const db = supabaseAdmin()
  switch (cfg.subject) {
    case 'tag_presence': {
      if (!args.contactId || !cfg.operand) return false
      // contact_tags has no account_id column (its RLS keys off the parent
      // contact), so tenant scoping here relies on the contact-ownership
      // guard in runAutomationsForTrigger.
      const { count } = await db
        .from('contact_tags')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.operand)
      return (count ?? 0) > 0
    }
    case 'contact_field': {
      if (!args.contactId || !cfg.operand || !(cfg.value ?? '').trim()) return false
      const allowedContactFields = new Set(['name', 'email', 'phone', 'company'])
      if (!allowedContactFields.has(cfg.operand)) return false
      // Scope to the account so the condition can't be turned into a
      // cross-tenant read oracle via the service-role client.
      const { data } = await db
        .from('contacts')
        .select(cfg.operand)
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id)
        .maybeSingle()
      const v = (data as Record<string, unknown> | null)?.[cfg.operand]
      return v != null && String(v) === String(cfg.value)
    }
    case 'message_content': {
      const needle = (cfg.value ?? '').trim().toLowerCase()
      if (!needle) return false
      const text = (args.context.message_text ?? '').toString()
      return text.toLowerCase().includes(needle)
    }
    case 'time_of_day':
      return isWithinTimeWindow(cfg.operand, new Date(), cfg.timezone)
    default:
      return false
  }
}
