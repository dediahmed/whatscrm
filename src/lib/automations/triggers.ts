import type {
  Automation,
  AutomationTriggerType,
  DealStageChangedTriggerConfig,
  DealStatusChangedTriggerConfig,
  InteractiveReplyTriggerConfig,
  KeywordMatchTriggerConfig,
  TagTriggerConfig,
  WaitStepConfig,
} from '@/types'

export interface AutomationContext {
  /** Raw message text, for keyword_match + message_content conditions. */
  message_text?: string
  /** Conversation the event belongs to, if any. */
  conversation_id?: string
  /** Arbitrary variables accumulated during execution. */
  vars?: Record<string, unknown>
  /** The tag id that was added, for tag_added trigger. */
  tag_id?: string
  /** Agent the conversation was assigned to, for conversation_assigned. */
  agent_id?: string
  /** Button / list-row id the customer tapped, for interactive_reply. */
  interactive_reply_id?: string
  /** Order metadata populated on inbound WhatsApp cart order deliveries. */
  order_total?: string
  order_currency?: string
  order_items_count?: string
  /** Hydrated contact fields for {{ contact.name }} / {{ contact.company }} interpolation. */
  contact?: {
    name?: string | null
    company?: string | null
  }
  /** Deal metadata populated on deal_stage_changed / deal_status_changed triggers. */
  deal?: {
    id?: string
    title?: string
    value?: number
    currency?: string
    pipeline_id?: string
    stage_id?: string
    from_stage_id?: string
    stage_name?: string
    status?: string
  }
}

export interface DispatchInput {
  /** Account-level tenancy key. Drives the lookup of which active
   *  automations to fire — `automations.account_id` is the tenant
   *  isolation after migration 017. Replaces the previous `userId`
   *  field; the per-automation user_id is read off each row when
   *  needed (sender identity for outbound messages, log audit). */
  accountId: string
  triggerType: AutomationTriggerType
  contactId?: string | null
  context?: AutomationContext
}

/** Letter, digit or underscore in any script — the "inside a word" test. */
const WORD_CHAR = '[\\p{L}\\p{N}_]'

/**
 * Whole-word keyword test, behind `match_type: 'word'` (issue #409 — a
 * one-letter keyword under `contains` fires on every message containing
 * that letter, e.g. "k" on "thanks").
 *
 * Deliberately NOT `\b`, which is defined against `[A-Za-z0-9_]` and so
 * breaks two cases that matter for WhatsApp traffic:
 *
 *   - A keyword carrying punctuation: `/\bhi!\b/` demands a word character
 *     after the "!", so it never matches "say hi!".
 *   - Any non-Latin script: every character of "안녕" is a non-word
 *     character to `\b`, so `/\b안녕\b/` matches nothing at all.
 *
 * Unicode-aware lookarounds handle both. Note this really is word-based:
 * it won't find "안녕" inside "안녕하세요", because a language that doesn't
 * delimit words with spaces has no word edge there. That's what `contains`
 * is for, and it stays the default.
 *
 * Exported for direct unit testing of the escaping / boundary edges.
 */
export function matchesWholeWord(
  text: string,
  keyword: string,
  caseSensitive = false,
): boolean {
  if (!keyword) return false
  // The keyword is account-supplied free text, so metacharacters have to
  // be literal — otherwise "(" is an unterminated group and RegExp throws.
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`,
    caseSensitive ? 'u' : 'iu',
  )
  return pattern.test(text)
}

export function triggerMatches(automation: Automation, ctx: AutomationContext | undefined): boolean {
  if (automation.trigger_type === 'keyword_match') {
    const cfg = automation.trigger_config as KeywordMatchTriggerConfig
    if (!cfg?.keywords || cfg.keywords.length === 0) return false
    const text = (ctx?.message_text ?? '').toString()
    if (!text) return false
    if (cfg.match_type === 'word') {
      return cfg.keywords.some((raw) =>
        matchesWholeWord(text, raw, cfg.case_sensitive),
      )
    }
    const haystack = cfg.case_sensitive ? text : text.toLowerCase()
    return cfg.keywords.some((raw) => {
      const k = cfg.case_sensitive ? raw : raw.toLowerCase()
      return cfg.match_type === 'exact' ? haystack === k : haystack.includes(k)
    })
  }

  // Match on the tapped button / list-row id (exact). Lets multi-step
  // menus be chained: automation A sends buttons, automation B fires on
  // the reply id and sends the next step.
  if (automation.trigger_type === 'interactive_reply') {
    const cfg = automation.trigger_config as InteractiveReplyTriggerConfig
    const replyId = ctx?.interactive_reply_id
    if (!replyId || !Array.isArray(cfg?.reply_ids) || cfg.reply_ids.length === 0) {
      return false
    }
    return cfg.reply_ids.includes(replyId)
  }

  if (automation.trigger_type === 'tag_added') {
    const cfg = automation.trigger_config as TagTriggerConfig
    const tagId = ctx?.tag_id
    return Boolean(tagId && cfg?.tag_id && cfg.tag_id === tagId)
  }

  if (automation.trigger_type === 'deal_stage_changed') {
    const cfg = automation.trigger_config as DealStageChangedTriggerConfig
    const deal = ctx?.deal
    if (!deal || !cfg?.pipeline_id || !cfg?.to_stage_id) return false
    if (deal.pipeline_id !== cfg.pipeline_id) return false
    if (deal.stage_id !== cfg.to_stage_id) return false
    if (cfg.from_stage_id && deal.from_stage_id !== cfg.from_stage_id) return false
    return true
  }

  if (automation.trigger_type === 'deal_status_changed') {
    const cfg = automation.trigger_config as DealStatusChangedTriggerConfig
    const deal = ctx?.deal
    if (!deal || !cfg?.status) return false
    if (deal.status !== cfg.status) return false
    if (cfg.pipeline_id && deal.pipeline_id !== cfg.pipeline_id) return false
    return true
  }

  return true
}

export function waitMs(cfg: WaitStepConfig): number {
  const unitMs = cfg.unit === 'days' ? 86_400_000 : cfg.unit === 'hours' ? 3_600_000 : 60_000
  return Math.max(1_000, cfg.amount * unitMs)
}

export function interpolate(s: string, context: AutomationContext): string {
  return s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const [ns, prop] = String(key).split('.')
    if (ns === 'message' && prop === 'text') return String(context.message_text ?? '')
    if (ns === 'vars' && prop) return String(context.vars?.[prop] ?? '')
    if (ns === 'order' && prop === 'total') return String(context.order_total ?? '')
    if (ns === 'order' && prop === 'currency') return String(context.order_currency ?? '')
    if (ns === 'order' && prop === 'items_count') return String(context.order_items_count ?? '')
    if (ns === 'contact' && prop === 'name') return String(context.contact?.name ?? '')
    if (ns === 'contact' && prop === 'company') return String(context.contact?.company ?? '')
    if (ns === 'deal' && prop === 'title') return String(context.deal?.title ?? '')
    if (ns === 'deal' && prop === 'value') {
      return context.deal?.value !== undefined && context.deal?.value !== null
        ? String(context.deal.value)
        : ''
    }
    if (ns === 'deal' && prop === 'currency') return String(context.deal?.currency ?? '')
    if (ns === 'deal' && prop === 'stage') return String(context.deal?.stage_name ?? '')
    if (ns === 'deal' && prop === 'status') return String(context.deal?.status ?? '')
    return ''
  })
}
