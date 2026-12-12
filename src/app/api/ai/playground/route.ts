import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadAiConfig } from '@/lib/ai/config'
import { retrieveKnowledge } from '@/lib/ai/knowledge'
import { generateReply } from '@/lib/ai/generate'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { latestUserMessage } from '@/lib/ai/query'
import { logAiUsage } from '@/lib/ai/usage'
import { secretDb } from '@/lib/supabase/secret-client'
import { isUuid } from '@/lib/api/v1/pagination'
import {
  deriveSessionTitle,
  type PlaygroundSessionSummary,
} from '@/lib/ai/playground-sessions'
import { AiError, type ChatMessage } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// Keep the tested transcript bounded, mirroring the live context window.
const MAX_TURNS = 20

/**
 * POST /api/ai/playground  (agent+)
 *
 * Test-chat with the account's agent WITHOUT touching WhatsApp. Runs the
 * exact same path the auto-reply bot uses — knowledge-base retrieval +
 * `auto_reply` system prompt + the configured provider — so what you see
 * here is what a real customer would get. Reads the config even when the
 * master switch is off (requireActive:false) so you can try it before
 * going live. Stateless: the client sends the running transcript each turn.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`ai-playground:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    const acctLimit = checkRateLimit(`ai-draft-acct:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!acctLimit.success) return rateLimitResponse(acctLimit)

    const body = await request.json().catch(() => null)
    const rawSessionId = body?.session_id ?? body?.sessionId
    let existingSession: PlaygroundSessionSummary | null = null
    if (rawSessionId !== undefined && rawSessionId !== null && rawSessionId !== '') {
      if (typeof rawSessionId !== 'string' || !isUuid(rawSessionId)) {
        return NextResponse.json({ error: 'Invalid session_id' }, { status: 400 })
      }
      const { data: foundSession, error: sessErr } = await supabase
        .from('ai_playground_sessions')
        .select('id, title, provider, model, message_count, last_message_at, created_at')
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

    const messages: ChatMessage[] = rawMessages
      .filter(
        (m: unknown): m is ChatMessage =>
          !!m &&
          typeof m === 'object' &&
          ((m as ChatMessage).role === 'user' ||
            (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string' &&
          (m as ChatMessage).content.trim().length > 0,
      )
      .slice(-MAX_TURNS)

    if (messages.length === 0) {
      return NextResponse.json(
        { error: t('ai.sendMessageToTest') },
        { status: 400 },
      )
    }
    if (messages.some((m) => m.content.length > 4_000)) {
      return NextResponse.json(
        { error: 'Message exceeds 4,000 characters' },
        { status: 400 },
      )
    }
    const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0)
    if (totalChars > 32_000) {
      return NextResponse.json(
        { error: 'Conversation exceeds 32,000 characters' },
        { status: 400 },
      )
    }

    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
    }).catch((err) => {
      console.error('[ai/playground] loadAiConfig error:', err)
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      })
    })
    if (!config) {
      return NextResponse.json(
        {
          error: t('ai.noAgentConfigured'),
          code: 'ai_not_configured',
        },
        { status: 400 },
      )
    }

    const knowledge = await retrieveKnowledge(
      supabase,
      accountId,
      config,
      latestUserMessage(messages),
    )
    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
    })

    const { text, handoff, usage } = await generateReply({ config, systemPrompt, messages })
    void logAiUsage(secretDb(supabase), {
      accountId,
      conversationId: null,
      mode: 'draft',
      provider: config.provider,
      model: config.model,
      usage,
    })

    // Persist turns to Playground history (best-effort so DB latency/errors
    // never discard an already-generated reply).
    let persistedSession: PlaygroundSessionSummary | null = existingSession
    try {
      const nowIso = new Date().toISOString()
      const lastTurn = messages[messages.length - 1]
      const turnsToStore: {
        role: 'user' | 'assistant'
        content: string
        handoff: boolean
        provider: string | null
        model: string | null
      }[] = existingSession
        ? lastTurn?.role === 'user'
          ? [{ role: 'user', content: lastTurn.content, handoff: false, provider: null, model: null }]
          : []
        : messages.map((m) => ({
            role: m.role,
            content: m.content,
            handoff: false,
            provider: m.role === 'assistant' ? config.provider : null,
            model: m.role === 'assistant' ? config.model : null,
          }))

      turnsToStore.push({
        role: 'assistant',
        content: text,
        handoff: Boolean(handoff),
        provider: config.provider,
        model: config.model,
      })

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
            message_count: turnsToStore.length,
            last_message_at: nowIso,
          })
          .select('id, title, provider, model, message_count, last_message_at, created_at')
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
            message_count: (existingSession.message_count ?? 0) + turnsToStore.length,
            last_message_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', existingSession.id)
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .select('id, title, provider, model, message_count, last_message_at, created_at')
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
          })),
        )
        if (msgErr) {
          console.error('[ai/playground] insert messages error:', msgErr)
        }
      }
    } catch (persistErr) {
      console.error('[ai/playground] persist history error:', persistErr)
    }

    return NextResponse.json({
      reply: text,
      handoff,
      provider: config.provider,
      model: config.model,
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
