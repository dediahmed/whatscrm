import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig, loadEmbeddingsKey } from '@/lib/ai/config'
import { loadProviderCredential } from '@/lib/ai/provider-credentials'
import { getModelContextLimit } from '@/lib/ai/models'
import { buildBrainSystemPrompt } from '@/lib/ai/brain-prompt'
import { runBrainTurn } from '@/lib/ai/brain-runner'
import {
  resolvePlaygroundAttachments,
  transcribePlaygroundAudioAttachments,
} from '@/lib/ai/playground-attachments'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { latestUserMessage } from '@/lib/ai/query'
import { logAiUsage } from '@/lib/ai/usage'
import { secretDb } from '@/lib/supabase/secret-client'
import { isUuid } from '@/lib/api/v1/pagination'
import {
  deriveSessionTitle,
  type PlaygroundActionRecord,
  type PlaygroundSessionSummary,
} from '@/lib/ai/playground-sessions'
import {
  AiError,
  isAiEffort,
  isAiProvider,
  type AiConfig,
  type ChatMessage,
  type StoredChatAttachment,
} from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// Keep the tested transcript bounded, mirroring the live context window.
const MAX_TURNS = 20
const MODEL_ID_REGEX = /^[a-zA-Z0-9._:/-]{1,128}$/

/**
 * POST /api/ai/playground  (agent+)
 *
 * Workspace Brain chat endpoint inside the Agents Playground. Supports
 * connected provider/model switching, reasoning effort (`low|medium|high`),
 * multimodal & KB attachments, read-only masked-PII CRM lookups, and
 * approval-gated CRM write proposals without touching inbound WhatsApp bots.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await requireRole('agent')

    const limit = checkRateLimit(`ai-playground:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    const acctLimit = checkRateLimit(`ai-draft-acct:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!acctLimit.success) return rateLimitResponse(acctLimit)

    const body = await request.json().catch(() => null)
    const rawSessionId = body?.session_id ?? body?.sessionId
    const effort = isAiEffort(body?.effort) ? body.effort : 'medium'

    let existingSession: PlaygroundSessionSummary | null = null
    if (rawSessionId !== undefined && rawSessionId !== null && rawSessionId !== '') {
      if (typeof rawSessionId !== 'string' || !isUuid(rawSessionId)) {
        return NextResponse.json({ error: 'Invalid session_id' }, { status: 400 })
      }
      const { data: foundSession, error: sessErr } = await supabase
        .from('ai_playground_sessions')
        .select(
          'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at',
        )
        .eq('id', rawSessionId)
        .eq('account_id', accountId)
        .eq('user_id', userId)
        .maybeSingle()
      if (sessErr) {
        console.error('[ai/playground] session lookup error:', sessErr)
        return NextResponse.json({ error: 'Failed to load conversation' }, { status: 500 })
      }
      if (!foundSession) {
        return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
      }
      existingSession = foundSession as PlaygroundSessionSummary
    }

    const rawMessages = Array.isArray(body?.messages) ? body.messages : null
    if (!rawMessages) {
      return NextResponse.json({ error: t('ai.messagesRequired') }, { status: 400 })
    }

    const lastRaw = rawMessages[rawMessages.length - 1]
    const {
      attachments,
      stored: storedAttachments,
      error: attachmentErr,
    } = await resolvePlaygroundAttachments(
      supabase,
      accountId,
      body?.attachments ?? (lastRaw && typeof lastRaw === 'object' ? (lastRaw as { attachments?: unknown }).attachments : undefined),
    )
    if (attachmentErr) {
      return NextResponse.json({ error: attachmentErr }, { status: 400 })
    }

    const normalizedRaw = rawMessages
      .filter(
        (m: unknown): m is ChatMessage =>
          !!m &&
          typeof m === 'object' &&
          ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string',
      )
      .slice(-MAX_TURNS)

    const messages: ChatMessage[] = []
    for (let i = 0; i < normalizedRaw.length; i++) {
      const m = normalizedRaw[i]!
      const isLastUser = i === normalizedRaw.length - 1 && m.role === 'user'
      const trimmed = m.content.trim()
      if (trimmed.length === 0 && !(isLastUser && attachments.length > 0)) continue
      messages.push({
        role: m.role,
        content: trimmed.length > 0 ? m.content : `(Attached ${attachments.length} item${attachments.length === 1 ? '' : 's'})`,
      })
    }

    if (messages.length === 0) {
      return NextResponse.json({ error: t('ai.sendMessageToTest') }, { status: 400 })
    }
    if (messages.some((m) => m.content.length > 4_000)) {
      return NextResponse.json({ error: 'Message exceeds 4,000 characters' }, { status: 400 })
    }
    const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0)
    if (totalChars > 32_000) {
      return NextResponse.json(
        { error: 'Conversation exceeds 32,000 characters' },
        { status: 400 },
      )
    }

    const requestedProvider = isAiProvider(body?.provider) ? body.provider : null
    const requestedModel =
      typeof body?.model === 'string' && MODEL_ID_REGEX.test(body.model.trim())
        ? body.model.trim()
        : null

    const decryptFail = (err: unknown) => {
      console.error('[ai/playground] credential decrypt error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      })
    }

    const baseConfig = await loadAiConfig(supabase, accountId, {
      requireActive: false,
    }).catch(decryptFail)

    let config: AiConfig | null = baseConfig
    if (requestedProvider) {
      const cred = await loadProviderCredential(
        supabase,
        accountId,
        requestedProvider,
      ).catch(decryptFail)
      if (cred) {
        const emb = baseConfig?.embeddingsApiKey
          ? baseConfig.embeddingsApiKey
          : (await loadEmbeddingsKey(supabase, accountId)).key
        config = {
          provider: cred.provider,
          model: requestedModel ?? cred.model,
          baseUrl: cred.baseUrl,
          apiKey: cred.apiKey,
          systemPrompt: baseConfig?.systemPrompt ?? null,
          isActive: true,
          autoReplyEnabled: baseConfig?.autoReplyEnabled ?? false,
          autoReplyMaxPerConversation: baseConfig?.autoReplyMaxPerConversation ?? 3,
          handoffAgentId: baseConfig?.handoffAgentId ?? null,
          embeddingsApiKey: emb ?? null,
        }
      } else if (!baseConfig || baseConfig.provider !== requestedProvider) {
        config = null
      }
    }

    if (!config) {
      return NextResponse.json(
        {
          error: t('ai.noAgentConfigured'),
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    if (requestedModel) {
      config = { ...config, model: requestedModel }
    }

    if (attachments.length > 0) {
      await transcribePlaygroundAudioAttachments(
        supabase,
        accountId,
        attachments,
        config.provider,
      )
    }

    const messagesForModel: ChatMessage[] = messages.map((m, idx) =>
      idx === messages.length - 1 && m.role === 'user' && attachments.length > 0
        ? { ...m, attachments }
        : m,
    )

    const kbQuery =
      latestUserMessage(messagesForModel) ||
      attachments.map((a) => a.name).join(' ')
    const knowledge = await retrieveKnowledge(supabase, accountId, config, kbQuery)
    const systemPrompt = buildBrainSystemPrompt({
      businessPrompt: config.systemPrompt,
      knowledge,
    })

    const { reply, handoff, usage, toolEvents, proposedActions } = await runBrainTurn({
      config,
      systemPrompt,
      messages: messagesForModel,
      effort,
      toolContext: { db: supabase, accountId, userId, role },
    })

    void logAiUsage(secretDb(supabase), {
      accountId,
      conversationId: null,
      mode: 'draft',
      provider: config.provider,
      model: config.model,
      usage,
    })

    // Persist turns & action proposals (best-effort so DB latency/errors
    // never discard an already-generated reply).
    let persistedSession: PlaygroundSessionSummary | null = existingSession
    let insertedActions: PlaygroundActionRecord[] = []
    try {
      const nowIso = new Date().toISOString()
      const lastTurn = messages[messages.length - 1]
      const turnsToStore: {
        role: 'user' | 'assistant'
        content: string
        handoff: boolean
        provider: string | null
        model: string | null
        effort: string | null
        attachments: StoredChatAttachment[] | null
        tool_events: typeof toolEvents | null
      }[] = existingSession
        ? lastTurn?.role === 'user'
          ? [
              {
                role: 'user',
                content: lastTurn.content,
                handoff: false,
                provider: null,
                model: null,
                effort,
                attachments: storedAttachments.length > 0 ? storedAttachments : null,
                tool_events: null,
              },
            ]
          : []
        : messages.map((m, idx) => ({
            role: m.role,
            content: m.content,
            handoff: false,
            provider: m.role === 'assistant' ? config!.provider : null,
            model: m.role === 'assistant' ? config!.model : null,
            effort: idx === messages.length - 1 ? effort : null,
            attachments:
              idx === messages.length - 1 && m.role === 'user' && storedAttachments.length > 0
                ? storedAttachments
                : null,
            tool_events: null,
          }))

      turnsToStore.push({
        role: 'assistant',
        content: reply,
        handoff: Boolean(handoff),
        provider: config.provider,
        model: config.model,
        effort,
        attachments: null,
        tool_events: toolEvents.length > 0 ? toolEvents : null,
      })

      const prevPromptTokens = existingSession?.total_prompt_tokens ?? 0
      const prevCompletionTokens = existingSession?.total_completion_tokens ?? 0
      const nextPromptTokens = prevPromptTokens + (usage?.promptTokens ?? 0)
      const nextCompletionTokens = prevCompletionTokens + (usage?.completionTokens ?? 0)

      if (!existingSession) {
        const firstUserTurn = messages.find((m) => m.role === 'user')
        const { data: created, error: createErr } = await supabase
          .from('ai_playground_sessions')
          .insert({
            account_id: accountId,
            user_id: userId,
            title: deriveSessionTitle(firstUserTurn?.content ?? ''),
            provider: config.provider,
            model: config.model,
            effort,
            message_count: turnsToStore.length,
            total_prompt_tokens: nextPromptTokens,
            total_completion_tokens: nextCompletionTokens,
            last_message_at: nowIso,
          })
          .select(
            'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at',
          )
          .single()
        if (createErr || !created) {
          console.error('[ai/playground] create session error:', createErr)
        } else {
          persistedSession = created as PlaygroundSessionSummary
        }
      } else {
        const { data: updated, error: updateErr } = await supabase
          .from('ai_playground_sessions')
          .update({
            provider: config.provider,
            model: config.model,
            effort,
            message_count: (existingSession.message_count ?? 0) + turnsToStore.length,
            total_prompt_tokens: nextPromptTokens,
            total_completion_tokens: nextCompletionTokens,
            last_message_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', existingSession.id)
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .select(
            'id, title, provider, model, effort, message_count, total_prompt_tokens, total_completion_tokens, last_message_at, created_at',
          )
          .single()
        if (updateErr || !updated) {
          console.error('[ai/playground] update session error:', updateErr)
        } else {
          persistedSession = updated as PlaygroundSessionSummary
        }
      }

      if (persistedSession && turnsToStore.length > 0) {
        const { error: msgErr } = await supabase.from('ai_playground_messages').insert(
          turnsToStore.map((turn) => ({
            session_id: persistedSession!.id,
            account_id: accountId,
            role: turn.role,
            content: turn.content,
            handoff: turn.handoff,
            provider: turn.provider,
            model: turn.model,
            effort: turn.effort,
            attachments: turn.attachments,
            tool_events: turn.tool_events,
          })),
        )
        if (msgErr) {
          console.error('[ai/playground] insert messages error:', msgErr)
        }
      }

      if (persistedSession && proposedActions.length > 0) {
        const { data: actRows, error: actErr } = await supabase
          .from('ai_playground_actions')
          .insert(
            proposedActions.map((act) => ({
              session_id: persistedSession!.id,
              account_id: accountId,
              user_id: userId,
              tool_name: act.tool,
              title: act.title,
              summary: act.summary,
              args: act.args,
              required_role: act.requiredRole,
              status: 'pending',
            })),
          )
          .select(
            'id, session_id, tool_name, title, summary, args, required_role, status, result, error_message, created_at, executed_at',
          )
        if (actErr) {
          console.error('[ai/playground] insert actions error:', actErr)
        } else if (Array.isArray(actRows)) {
          insertedActions = actRows as PlaygroundActionRecord[]
        }
      }
    } catch (persistErr) {
      console.error('[ai/playground] persist history error:', persistErr)
    }

    return NextResponse.json({
      reply,
      handoff,
      provider: config.provider,
      model: config.model,
      effort,
      usage,
      context_limit: getModelContextLimit(config.provider, config.model),
      tool_events: toolEvents,
      pending_actions: insertedActions,
      session: persistedSession,
    })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      )
    }
    return toErrorResponse(err)
  }
}
