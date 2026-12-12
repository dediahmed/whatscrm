import type { SupabaseClient } from '@supabase/supabase-js'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'
import { isUuid } from '@/lib/api/v1/pagination'
import { loadEmbeddingsKey } from './config'
import { ingestDocument } from './knowledge'
import { maskEmail, maskPhone, truncateText } from './pii'

export const BRAIN_READ_TOOLS = [
  'get_workspace_overview',
  'list_templates',
  'search_contacts',
  'list_deals_orders',
  'list_flows_and_automations',
  'list_broadcasts',
  'list_knowledge_docs',
] as const

export type BrainReadToolName = (typeof BRAIN_READ_TOOLS)[number]

export const BRAIN_WRITE_TOOLS = [
  'create_template_draft',
  'create_quick_reply',
  'create_knowledge_doc',
  'add_contact_tag',
  'create_contact_note',
  'create_deal',
  'create_automation_draft',
] as const

export type BrainWriteToolName = (typeof BRAIN_WRITE_TOOLS)[number]

export interface ParsedToolCall {
  tool: BrainReadToolName
  args: Record<string, unknown>
}

export interface ParsedProposedAction {
  tool: BrainWriteToolName
  title: string
  summary: string
  args: Record<string, unknown>
  requiredRole: 'agent' | 'admin'
}

export interface ToolTraceEvent {
  tool: BrainReadToolName
  summary: string
}

export interface BrainToolContext {
  db: SupabaseClient
  accountId: string
  userId: string
  role: AccountRole
}

const TOOL_CALL_RE = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi
const PROPOSE_ACTION_RE = /<propose_action>\s*([\s\S]*?)\s*<\/propose_action>/gi

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isBrainReadTool(name: unknown): name is BrainReadToolName {
  return typeof name === 'string' && (BRAIN_READ_TOOLS as readonly string[]).includes(name)
}

export function isBrainWriteTool(name: unknown): name is BrainWriteToolName {
  return typeof name === 'string' && (BRAIN_WRITE_TOOLS as readonly string[]).includes(name)
}

export function parseBrainToolCalls(raw: string): ParsedToolCall[] {
  const calls: ParsedToolCall[] = []
  for (const match of raw.matchAll(TOOL_CALL_RE)) {
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!isRecord(parsed) || !isBrainReadTool(parsed.tool)) continue
      calls.push({
        tool: parsed.tool,
        args: isRecord(parsed.args) ? parsed.args : {},
      })
      if (calls.length >= 4) break
    } catch {
      // Ignore malformed XML blocks from model output.
    }
  }
  return calls
}

export function requiredRoleForWriteTool(tool: BrainWriteToolName): 'agent' | 'admin' {
  switch (tool) {
    case 'create_template_draft':
    case 'create_knowledge_doc':
      return 'admin'
    default:
      return 'agent'
  }
}

function slugifyTemplateName(raw: unknown): string {
  const base = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  const slug = base.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return slug.slice(0, 120)
}

function sanitizeActionArgs(
  tool: BrainWriteToolName,
  rawArgs: Record<string, unknown>,
): { ok: true; args: Record<string, unknown>; defaultTitle: string; defaultSummary: string } | { ok: false } {
  switch (tool) {
    case 'create_template_draft': {
      const name = slugifyTemplateName(rawArgs.name)
      const bodyText = typeof rawArgs.body_text === 'string' ? rawArgs.body_text.trim().slice(0, 1024) : ''
      if (!name || !bodyText) return { ok: false }
      const rawCat = typeof rawArgs.category === 'string' ? rawArgs.category.trim() : 'Utility'
      const category =
        rawCat === 'Marketing' || rawCat === 'Utility' || rawCat === 'Authentication'
          ? rawCat
          : 'Utility'
      const language =
        typeof rawArgs.language === 'string' && /^[a-z]{2}(_[A-Z]{2})?$/.test(rawArgs.language.trim())
          ? rawArgs.language.trim()
          : 'en_US'
      const footerText =
        typeof rawArgs.footer_text === 'string' && rawArgs.footer_text.trim()
          ? rawArgs.footer_text.trim().slice(0, 60)
          : undefined
      const headerContent =
        typeof rawArgs.header_text === 'string' && rawArgs.header_text.trim()
          ? rawArgs.header_text.trim().slice(0, 60)
          : undefined
      return {
        ok: true,
        args: {
          name,
          category,
          language,
          body_text: bodyText,
          ...(footerText ? { footer_text: footerText } : {}),
          ...(headerContent ? { header_type: 'text', header_content: headerContent } : {}),
        },
        defaultTitle: `Create template draft "${name}"`,
        defaultSummary: `${category} template (${language}): ${truncateText(bodyText, 120)}`,
      }
    }

    case 'create_quick_reply': {
      const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim().slice(0, 120) : ''
      const contentText = typeof rawArgs.content_text === 'string' ? rawArgs.content_text.trim().slice(0, 4096) : ''
      if (!title || !contentText) return { ok: false }
      return {
        ok: true,
        args: { title, content_text: contentText },
        defaultTitle: `Create quick reply "${title}"`,
        defaultSummary: truncateText(contentText, 120),
      }
    }

    case 'create_knowledge_doc': {
      const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim().slice(0, 200) : ''
      const content = typeof rawArgs.content === 'string' ? rawArgs.content.trim().slice(0, 100_000) : ''
      if (!title || !content) return { ok: false }
      return {
        ok: true,
        args: { title, content },
        defaultTitle: `Add KB doc "${title}"`,
        defaultSummary: `${content.length.toLocaleString()} characters`,
      }
    }

    case 'add_contact_tag': {
      const contactId = typeof rawArgs.contact_id === 'string' ? rawArgs.contact_id.trim() : ''
      const tagName = typeof rawArgs.tag_name === 'string' ? rawArgs.tag_name.trim().slice(0, 64) : ''
      if (!isUuid(contactId) || !tagName) return { ok: false }
      return {
        ok: true,
        args: { contact_id: contactId, tag_name: tagName },
        defaultTitle: `Tag contact with "${tagName}"`,
        defaultSummary: `Attach tag "${tagName}" to contact ${contactId.slice(0, 8)}…`,
      }
    }

    case 'create_contact_note': {
      const contactId = typeof rawArgs.contact_id === 'string' ? rawArgs.contact_id.trim() : ''
      const noteText = typeof rawArgs.note_text === 'string' ? rawArgs.note_text.trim().slice(0, 2000) : ''
      if (!isUuid(contactId) || !noteText) return { ok: false }
      return {
        ok: true,
        args: { contact_id: contactId, note_text: noteText },
        defaultTitle: 'Add internal contact note',
        defaultSummary: truncateText(noteText, 120),
      }
    }

    case 'create_deal': {
      const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim().slice(0, 160) : ''
      if (!title) return { ok: false }
      const rawVal = Number(rawArgs.value ?? 0)
      const value = Number.isFinite(rawVal) && rawVal >= 0 ? Math.round(rawVal * 100) / 100 : 0
      const contactId =
        typeof rawArgs.contact_id === 'string' && isUuid(rawArgs.contact_id.trim())
          ? rawArgs.contact_id.trim()
          : undefined
      const notes =
        typeof rawArgs.notes === 'string' && rawArgs.notes.trim()
          ? rawArgs.notes.trim().slice(0, 1000)
          : undefined
      return {
        ok: true,
        args: {
          title,
          value,
          ...(contactId ? { contact_id: contactId } : {}),
          ...(notes ? { notes } : {}),
        },
        defaultTitle: `Create deal "${title}"`,
        defaultSummary: `Open deal · value ${value}`,
      }
    }

    case 'create_automation_draft': {
      const name = typeof rawArgs.name === 'string' ? rawArgs.name.trim().slice(0, 140) : ''
      const rawTrigger = typeof rawArgs.trigger_type === 'string' ? rawArgs.trigger_type.trim() : ''
      const allowedTriggers = new Set([
        'new_message_received',
        'keyword_match',
        'tag_added',
        'first_inbound_message',
        'manual',
      ])
      if (!name || !allowedTriggers.has(rawTrigger)) return { ok: false }
      const description =
        typeof rawArgs.description === 'string' && rawArgs.description.trim()
          ? rawArgs.description.trim().slice(0, 400)
          : undefined
      return {
        ok: true,
        args: {
          name,
          trigger_type: rawTrigger,
          ...(description ? { description } : {}),
        },
        defaultTitle: `Create automation draft "${name}"`,
        defaultSummary: `Inactive draft triggered on ${rawTrigger}`,
      }
    }
  }
}

export function parseProposedActions(raw: string): ParsedProposedAction[] {
  const actions: ParsedProposedAction[] = []
  for (const match of raw.matchAll(PROPOSE_ACTION_RE)) {
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!isRecord(parsed) || !isBrainWriteTool(parsed.tool)) continue
      const rawArgs = isRecord(parsed.args) ? parsed.args : {}
      const checked = sanitizeActionArgs(parsed.tool, rawArgs)
      if (!checked.ok) continue
      const title =
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim().slice(0, 120)
          : checked.defaultTitle
      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 280)
          : checked.defaultSummary
      actions.push({
        tool: parsed.tool,
        title,
        summary,
        args: checked.args,
        requiredRole: requiredRoleForWriteTool(parsed.tool),
      })
      if (actions.length >= 4) break
    } catch {
      // Ignore malformed XML blocks.
    }
  }
  return actions
}

export function stripBrainProtocolTags(raw: string): string {
  return raw
    .replace(TOOL_CALL_RE, '')
    .replace(PROPOSE_ACTION_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Execute one read-only CRM lookup strictly via the caller's RLS-scoped
 * Supabase client, with all PII masked and row counts bounded.
 */
export async function executeBrainReadTool(
  ctx: BrainToolContext,
  call: ParsedToolCall,
): Promise<{ trace: ToolTraceEvent; data: unknown }> {
  const { db, accountId } = ctx

  switch (call.tool) {
    case 'get_workspace_overview': {
      const [
        { count: contactsCount },
        { count: openConvs },
        { count: pendingConvs },
        { count: closedConvs },
        { count: templatesCount },
        { count: flowsCount },
        { count: automationsCount },
        { count: kbCount },
        { data: deals },
      ] = await Promise.all([
        db.from('contacts').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
        db.from('conversations').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open'),
        db.from('conversations').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'pending'),
        db.from('conversations').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'closed'),
        db.from('message_templates').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
        db.from('flows').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
        db.from('automations').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
        db.from('ai_knowledge_documents').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
        db.from('deals').select('status, value').eq('account_id', accountId).limit(500),
      ])
      const dealRows = (deals ?? []) as { status: string; value: number }[]
      const openDeals = dealRows.filter((d) => d.status === 'open')
      const wonDeals = dealRows.filter((d) => d.status === 'won')
      return {
        trace: { tool: 'get_workspace_overview', summary: 'Loaded CRM workspace summary & counts' },
        data: {
          contacts_count: contactsCount ?? 0,
          conversations: {
            open: openConvs ?? 0,
            pending: pendingConvs ?? 0,
            closed: closedConvs ?? 0,
          },
          deals_sample: {
            open_count: openDeals.length,
            open_value: openDeals.reduce((s, d) => s + Number(d.value ?? 0), 0),
            won_count: wonDeals.length,
            won_value: wonDeals.reduce((s, d) => s + Number(d.value ?? 0), 0),
          },
          templates_count: templatesCount ?? 0,
          flows_count: flowsCount ?? 0,
          automations_count: automationsCount ?? 0,
          knowledge_docs_count: kbCount ?? 0,
        },
      }
    }

    case 'list_templates': {
      const { data } = await db
        .from('message_templates')
        .select('id, name, category, language, status, quality_score, body_text, updated_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(20)
      const items = (data ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        language: t.language,
        status: t.status,
        quality_score: t.quality_score,
        body_preview: truncateText(t.body_text as string, 220),
      }))
      return {
        trace: { tool: 'list_templates', summary: `Checked ${items.length} WhatsApp template(s)` },
        data: { templates: items },
      }
    }

    case 'search_contacts': {
      const rawQuery = typeof call.args.query === 'string' ? call.args.query.trim().slice(0, 64) : ''
      let q = db
        .from('contacts')
        .select('id, name, phone, email, company, created_at')
        .eq('account_id', accountId)
        .order('updated_at', { ascending: false })
        .limit(15)
      if (rawQuery) {
        const safeLike = rawQuery.replace(/[,%()]/g, ' ').trim()
        if (safeLike) {
          q = q.or(`name.ilike.%${safeLike}%,company.ilike.%${safeLike}%`)
        }
      }
      const { data } = await q
      const items = (data ?? []).map((c) => ({
        id: c.id,
        name: c.name || 'Unnamed contact',
        phone_masked: maskPhone(c.phone as string),
        email_masked: maskEmail(c.email as string),
        company: c.company || null,
      }))
      return {
        trace: {
          tool: 'search_contacts',
          summary: rawQuery
            ? `Searched contacts for "${rawQuery}" (${items.length} redacted match(es))`
            : `Listed ${items.length} recent contact(s) with PII masked`,
        },
        data: { contacts: items, note: 'Phone numbers and emails are masked for privacy.' },
      }
    }

    case 'list_deals_orders': {
      const rawStatus = typeof call.args.status === 'string' ? call.args.status.trim() : ''
      let q = db
        .from('deals')
        .select('id, title, value, currency, status, external_source, external_order_id, created_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(20)
      if (rawStatus === 'open' || rawStatus === 'won' || rawStatus === 'lost') {
        q = q.eq('status', rawStatus)
      }
      const { data } = await q
      return {
        trace: { tool: 'list_deals_orders', summary: `Loaded ${(data ?? []).length} deal/order record(s)` },
        data: { deals: data ?? [] },
      }
    }

    case 'list_flows_and_automations': {
      const [{ data: flows }, { data: automations }] = await Promise.all([
        db
          .from('flows')
          .select('id, name, status, trigger_type, updated_at')
          .eq('account_id', accountId)
          .order('updated_at', { ascending: false })
          .limit(20),
        db
          .from('automations')
          .select('id, name, is_active, trigger_type, updated_at')
          .eq('account_id', accountId)
          .order('updated_at', { ascending: false })
          .limit(20),
      ])
      return {
        trace: {
          tool: 'list_flows_and_automations',
          summary: `Inspected ${(flows ?? []).length} flow(s) and ${(automations ?? []).length} automation(s)`,
        },
        data: { flows: flows ?? [], automations: automations ?? [] },
      }
    }

    case 'list_broadcasts': {
      const { data } = await db
        .from('broadcasts')
        .select('id, name, status, total_recipients, sent_count, delivered_count, failed_count, created_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(15)
      return {
        trace: { tool: 'list_broadcasts', summary: `Reviewed ${(data ?? []).length} recent broadcast(s)` },
        data: { broadcasts: data ?? [] },
      }
    }

    case 'list_knowledge_docs': {
      const { data } = await db
        .from('ai_knowledge_documents')
        .select('id, title, updated_at')
        .eq('account_id', accountId)
        .order('updated_at', { ascending: false })
        .limit(25)
      return {
        trace: { tool: 'list_knowledge_docs', summary: `Listed ${(data ?? []).length} Knowledge Base document(s)` },
        data: { documents: data ?? [] },
      }
    }
  }
}

/**
 * Execute an explicit user-approved write action using the caller's RLS-scoped
 * Supabase client (`db`) and role. Returns the persisted result object or throws.
 */
export async function executeApprovedAction(
  ctx: BrainToolContext,
  action: {
    tool_name: string
    args: Record<string, unknown>
    required_role: 'agent' | 'admin'
  },
): Promise<Record<string, unknown>> {
  if (!isBrainWriteTool(action.tool_name)) {
    throw new Error('Unsupported action type')
  }
  const required = requiredRoleForWriteTool(action.tool_name)
  if (!hasMinRole(ctx.role, required)) {
    throw new Error(`Requires ${required} role or higher`)
  }
  const checked = sanitizeActionArgs(action.tool_name, action.args ?? {})
  if (!checked.ok) {
    throw new Error('Invalid action arguments')
  }
  const args = checked.args
  const { db, accountId, userId } = ctx

  switch (action.tool_name) {
    case 'create_template_draft': {
      const { data, error } = await db
        .from('message_templates')
        .insert({
          account_id: accountId,
          user_id: userId,
          name: args.name,
          category: args.category,
          language: args.language,
          header_type: args.header_type ?? null,
          header_content: args.header_content ?? null,
          body_text: args.body_text,
          footer_text: args.footer_text ?? null,
          status: 'DRAFT',
        })
        .select('id, name, category, status')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Failed to create template draft')
      return { template: data }
    }

    case 'create_quick_reply': {
      const { data, error } = await db
        .from('quick_replies')
        .insert({
          account_id: accountId,
          user_id: userId,
          title: args.title,
          kind: 'text',
          content_text: args.content_text,
        })
        .select('id, title')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Failed to create quick reply')
      return { quick_reply: data }
    }

    case 'create_knowledge_doc': {
      const { data: doc, error } = await db
        .from('ai_knowledge_documents')
        .insert({
          account_id: accountId,
          created_by: userId,
          title: args.title,
          content: args.content,
        })
        .select('id, title')
        .single()
      if (error || !doc) throw new Error(error?.message ?? 'Failed to save knowledge document')
      const { key: embeddingsApiKey } = await loadEmbeddingsKey(db, accountId)
      const ingest = await ingestDocument(
        db,
        accountId,
        { embeddingsApiKey },
        doc.id as string,
        String(args.content),
      )
      return { document: doc, keyword_only: ingest.keywordOnly }
    }

    case 'add_contact_tag': {
      const contactId = String(args.contact_id)
      const tagName = String(args.tag_name)
      const { data: contact } = await db
        .from('contacts')
        .select('id')
        .eq('id', contactId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!contact) throw new Error('Contact not found in this account')

      const { data: existingTag } = await db
        .from('tags')
        .select('id, name')
        .eq('account_id', accountId)
        .ilike('name', tagName)
        .maybeSingle()

      let tagId = existingTag?.id as string | undefined
      if (!tagId) {
        if (!hasMinRole(ctx.role, 'admin')) {
          throw new Error('Creating a brand-new tag requires admin role')
        }
        const { data: createdTag, error: tagErr } = await db
          .from('tags')
          .insert({
            account_id: accountId,
            user_id: userId,
            name: tagName,
            color: '#60a5fa',
          })
          .select('id')
          .single()
        if (tagErr || !createdTag) throw new Error(tagErr?.message ?? 'Failed to create tag')
        tagId = createdTag.id as string
      }

      const { error: linkErr } = await db
        .from('contact_tags')
        .upsert({ contact_id: contactId, tag_id: tagId }, { onConflict: 'contact_id,tag_id' })
      if (linkErr) throw new Error(linkErr.message)
      return { contact_id: contactId, tag_id: tagId, tag_name: tagName }
    }

    case 'create_contact_note': {
      const contactId = String(args.contact_id)
      const { data: contact } = await db
        .from('contacts')
        .select('id')
        .eq('id', contactId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!contact) throw new Error('Contact not found in this account')

      const { data, error } = await db
        .from('contact_notes')
        .insert({
          account_id: accountId,
          contact_id: contactId,
          user_id: userId,
          note_text: args.note_text,
        })
        .select('id, contact_id')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Failed to add contact note')
      return { note: data }
    }

    case 'create_deal': {
      const { data: firstPipeline } = await db
        .from('pipelines')
        .select('id')
        .eq('account_id', accountId)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
      if (!firstPipeline) throw new Error('Create a pipeline first before adding deals')

      const { data: firstStage } = await db
        .from('pipeline_stages')
        .select('id')
        .eq('pipeline_id', firstPipeline.id)
        .order('position', { ascending: true })
        .limit(1)
        .maybeSingle()
      if (!firstStage) throw new Error('Target pipeline has no stages')

      let contactId: string | null = null
      if (typeof args.contact_id === 'string') {
        const { data: c } = await db
          .from('contacts')
          .select('id')
          .eq('id', args.contact_id)
          .eq('account_id', accountId)
          .maybeSingle()
        if (!c) throw new Error('Contact not found in this account')
        contactId = c.id as string
      }

      const { data: acct } = await db
        .from('accounts')
        .select('default_currency')
        .eq('id', accountId)
        .maybeSingle()

      const { data: deal, error } = await db
        .from('deals')
        .insert({
          account_id: accountId,
          user_id: userId,
          pipeline_id: firstPipeline.id,
          stage_id: firstStage.id,
          contact_id: contactId,
          title: args.title,
          value: args.value ?? 0,
          currency: acct?.default_currency ?? 'USD',
          notes: args.notes ?? null,
          status: 'open',
        })
        .select('id, title, value, currency, status')
        .single()
      if (error || !deal) throw new Error(error?.message ?? 'Failed to create deal')
      return { deal }
    }

    case 'create_automation_draft': {
      const { data, error } = await db
        .from('automations')
        .insert({
          account_id: accountId,
          user_id: userId,
          name: args.name,
          description: args.description ?? null,
          trigger_type: args.trigger_type,
          trigger_config: {},
          is_active: false,
        })
        .select('id, name, trigger_type, is_active')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Failed to create automation draft')
      return { automation: data }
    }
  }
}
