import { supabaseAdmin } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  hasUsableIdentity,
  resolveInboundIdentity,
  type WaContactPayload,
} from '@/lib/whatsapp/wa-identity'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { resumeAwaitingReply, runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { ElevenLabsError, transcribeSpeech } from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'
import { logVoiceUsage } from '@/lib/ai/voice-usage'
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  applyBroadcastRecipientStatus,
  flagBroadcastReply,
} from '@/lib/whatsapp/broadcast-recipient-webhook'
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook'
import { applyMessageStatus } from '@/lib/whatsapp/message-status-sync'
import { findOrCreateContact, findOrCreateConversation } from './contacts'
import { parseMessageContent, resolveContentType } from './parse-content'
import {
  metaTimestampToIso,
  type WhatsAppMessage,
  type WhatsAppStatusEntry,
  type WhatsAppWebhookEntry,
} from './types'

async function resolveAccountForPhoneNumber(
  phoneNumberId: string | undefined
): Promise<string | null> {
  if (!phoneNumberId) return null
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id')
    .eq('phone_number_id', phoneNumberId)

  if (error) {
    console.error('Error resolving account for status update:', phoneNumberId, error)
    return null
  }
  if (!data || data.length !== 1) {
    console.error(
      `Status update for phone_number_id ${phoneNumberId} matched ${data?.length ?? 0} configs; message statuses skipped`
    )
    return null
  }
  return data[0].account_id
}

export async function processWebhook(body: { entry?: WhatsAppWebhookEntry[] }) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      // Template-lifecycle events (status / quality / components
      // updates from Meta) come in on a different change.field and
      // have a different value shape — route them through the
      // dedicated handler. Skip the messaging branches below so we
      // don't try to read message-shaped fields off a template event.
      // `entry.id` is the WABA id for template events — the handler
      // needs it to resolve the owning account when the template has
      // no local row yet (#534).
      if (isTemplateWebhookField(change.field)) {
        let resolvedAccountId: string | undefined
        if (entry.id) {
          const { data: wabaConfigs } = await supabaseAdmin()
            .from('whatsapp_config')
            .select('account_id')
            .eq('waba_id', entry.id)
          if (wabaConfigs && wabaConfigs.length === 1) {
            resolvedAccountId = wabaConfigs[0].account_id as string
          }
        }
        await handleTemplateWebhookChange(
          {
            field: change.field,
            value: change.value as unknown,
            wabaId: entry.id,
            accountId: resolvedAccountId,
          },
          supabaseAdmin(),
        )
        continue
      }

      const value = change.value

      // Handle status updates
      if (value.statuses) {
        const statusAccountId = await resolveAccountForPhoneNumber(
          value.metadata?.phone_number_id
        )
        for (const status of value.statuses) {
          await handleStatusUpdate(status, statusAccountId)
        }
      }

      // Handle incoming messages
      if (!value.messages || !value.contacts) continue

      const phoneNumberId = value.metadata.phone_number_id

      // Find user's config by phone_number_id. `.single()` returns
      // PGRST116 for both 0 rows AND >=2 rows — distinguish them so
      // operators see the real cause in logs. >=2 rows shouldn't happen
      // post-migration 013 (UNIQUE constraint), but a row created
      // before the constraint, or a race, would still surface here.
      const { data: configRows, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('*')
        .eq('phone_number_id', phoneNumberId)

      if (configError) {
        console.error(
          'Error fetching whatsapp_config for phone_number_id:',
          phoneNumberId,
          configError
        )
        continue
      }

      if (!configRows || configRows.length === 0) {
        console.error('No config found for phone_number_id:', phoneNumberId)
        continue
      }

      if (configRows.length > 1) {
        console.error(
          `Multiple configs (${configRows.length}) found for phone_number_id:`,
          phoneNumberId,
          '— inbound message dropped. Resolve duplicates so each number maps to a single account.',
          'Account owners:',
          configRows.map((r: { account_id: string; user_id: string }) => `${r.account_id} (admin ${r.user_id})`)
        )
        continue
      }

      const config = configRows[0]

      const decryptedAccessToken = decrypt(config.access_token)

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = value.contacts[i] || value.contacts[0]

        await processMessage(
          message,
          contact,
          // Tenancy — drives every contact / conversation lookup
          // and the engines' active-row dispatch.
          config.account_id,
          // Audit / sender-of-record — used as the user_id on row
          // inserts that need it for NOT NULL FK compliance. Always
          // the admin who saved the WhatsApp config.
          config.user_id,
          decryptedAccessToken,
          // Default ON: the column is NOT NULL DEFAULT TRUE, but a row
          // read before migration 039 lands would have it undefined,
          // and losing attachments is the failure mode worth avoiding.
          config.mirror_inbound_media !== false
        )
      }
    }
  }
}

async function handleStatusUpdate(
  status: WhatsAppStatusEntry,
  accountId: string | null
) {
  // Meta's reason for a failed send (#535). Only read on `failed`; a
  // later non-failed status for the same wamid leaves the error
  // columns alone rather than clearing them, so the reason survives.
  const failure =
    status.status === 'failed' && status.errors?.[0]
      ? {
          code: status.errors[0].code,
          title: status.errors[0].title,
          details: status.errors[0].error_data?.details ?? null,
        }
      : null

  if (failure) {
    console.warn(
      `WhatsApp message ${status.id} failed: [${failure.code}] ${failure.title}` +
        (failure.details ? ` — ${failure.details}` : '')
    )
  }

  const advancedMessages = accountId
    ? await applyMessageStatus(supabaseAdmin(), accountId, {
        wamid: status.id,
        status: status.status,
        failure,
        statusAt: metaTimestampToIso(status.timestamp),
      })
    : []

  // Webhook fan-out for this status change happens at the END of this
  // handler (after the broadcast mirror below), so a slow subscriber
  // endpoint can't delay the broadcast_recipients update.

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003), strictly scoped to statusAccountId.
  if (!accountId) return
  const occurredAt = metaTimestampToIso(status.timestamp) ?? new Date().toISOString()
  await applyBroadcastRecipientStatus(supabaseAdmin(), {
    whatsappMessageId: status.id,
    status: status.status,
    occurredAt,
    failure,
    accountId,
  })

  // 3) Webhook fan-out for messages we store (inbox / API sends).
  //    Runs last so a slow subscriber can't delay the mirrors above.
  for (const advanced of advancedMessages) {
    await dispatchWebhookEvent(
      supabaseAdmin(),
      accountId,
      'message.status_updated',
      {
        whatsapp_message_id: status.id,
        conversation_id: advanced.conversation_id,
        status: status.status,
      }
    )
  }
}

/**
 * Flip the contact's most recent broadcast recipient row to `replied`
 * when it was sent within the reply window and isn't already replied.
 *
 * Runs on a best-effort basis — failures here must not break the
 * main inbound-message flow, so errors are swallowed with a log.
 */
async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    await flagBroadcastReply(supabaseAdmin(), accountId, contactId)
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
  }
}

/**
 * Resolve a Meta-side message_id into the matching internal UUID, scoped
 * to one conversation. Returns null when we never received the parent
 * (e.g. a swipe-reply to a message older than this CRM install).
 */
async function lookupInternalIdByMetaId(
  metaId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Persist an inbound reaction. WhatsApp reactions are not new messages —
 * they're per-(target, actor) state. We upsert / delete on
 * `message_reactions`, never write a row into `messages`.
 *
 * Best-effort: a missing parent (we never received it) is logged and
 * skipped so the webhook still acks 200 to Meta.
 */
async function handleReaction(
  message: WhatsAppMessage,
  conversationId: string,
  contactId: string
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    reaction.message_id,
    conversationId
  )
  if (!targetInternalId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id
    )
    return
  }

  // Empty emoji = removal (per Meta's Cloud API spec).
  if (!reaction.emoji) {
    const { error: delError } = await supabaseAdmin()
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
    }
    return
  }

  const { error: upsertError } = await supabaseAdmin()
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' }
    )
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
  }
}

async function processMessage(
  message: WhatsAppMessage,
  contact: WaContactPayload | undefined,
  // Tenancy. Resolved from the matched whatsapp_config row; every
  // contact / conversation / message row created downstream is
  // stamped with this so any member of the account can see it.
  accountId: string,
  // Sender-of-record for inserts that need a NOT NULL user_id FK
  // (contacts, conversations). Always the admin who saved the
  // WhatsApp config; the choice is arbitrary post-017 but stable.
  configOwnerUserId: string,
  accessToken: string,
  // Per-account opt-out for the inbound-media mirror (migration 039).
  // See parseMessageContent for what it turns off.
  mirrorMedia: boolean
) {
  // Phone number OR business-scoped user ID — Meta sends only the
  // latter for a sender who has adopted a WhatsApp username (#519).
  const identity = resolveInboundIdentity(message, contact)
  if (!hasUsableIdentity(identity)) {
    // Neither key present. Creating a row anyway would mean an
    // unreachable contact that can never be matched again, so drop the
    // delivery loudly instead of silently accumulating them.
    console.error(
      '[webhook] inbound message carries neither a phone number nor a BSUID; skipping:',
      message.id
    )
    return
  }

  // Find or create contact
  const contactOutcome = await findOrCreateContact(
    accountId,
    configOwnerUserId,
    identity
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  // Find or create conversation
  const convResult = await findOrCreateConversation(
    accountId,
    configOwnerUserId,
    contactRecord.id
  )
  if (!convResult) return
  const conversation = convResult.conversation

  // Emit conversation.created as soon as the thread is opened — BEFORE
  // the reaction short-circuit below — so a conversation first opened by
  // a reaction still fires the event, and a subscriber always sees the
  // thread open before its first message.received.
  if (convResult.created) {
    await dispatchWebhookEvent(supabaseAdmin(), accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    })
  }

  // Reactions short-circuit here — they aren't messages. We never insert
  // into `messages`, never bump unread_count, never update last_message_text.
  // Done before parseMessageContent so the media-URL fetch is skipped.
  if (message.type === 'reaction') {
    await handleReaction(message, conversation.id, contactRecord.id)
    return
  }

  // Parse message content based on type
  const {
    contentText,
    mediaUrl,
    mediaType,
    interactiveReplyId,
    interactivePayload,
    errorCode,
    errorTitle,
    errorDetails,
  } = await parseMessageContent(
    message,
    accessToken,
    mirrorMedia ? { accountId } : null
  )

  // Resolve swipe-reply context if present. A missing parent is fine —
  // we just store NULL and the UI renders the message without a quote.
  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      message.context.id,
      conversation.id
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id
      )
    }
  }

  // Insert message — field names MUST match the messages table schema
  // (see supabase/migrations/001_initial_schema.sql):
  //   conversation_id, sender_type, content_type, content_text,
  //   media_url, media_type, template_name, message_id, status,
  //   created_at
  const contentType = resolveContentType(message.type)
  const receivedAt = metaTimestampToIso(message.timestamp) ?? new Date().toISOString()

  // Idempotent insert. Meta retries webhook deliveries (a slow ack, a
  // transient 5xx), and each retry replays the exact same message.id. The
  // unique index on (conversation_id, message_id) added in migration 037
  // makes a replay conflict; `ignoreDuplicates` turns that into an ON
  // CONFLICT DO NOTHING, and the `.select()` then returns the inserted row
  // ONLY on a genuine first insert — an empty result means this delivery
  // was a replay. This is the single idempotency boundary that must sit
  // BEFORE the unread bump and all downstream fan-out below (issue #367).
  const { data: insertedRows, error: msgError } = await supabaseAdmin()
    .from('messages')
    .upsert(
      {
        conversation_id: conversation.id,
        sender_type: 'customer',
        content_type: contentType,
        content_text: contentText,
        media_url: mediaUrl,
        // Meta's MIME type for the attachment (migration 039). Was
        // discarded before, which forced the download path to guess an
        // extension from the fetched blob — impossible to do until the
        // bytes had already been fetched successfully.
        media_type: mediaType,
        message_id: message.id,
        status: 'delivered',
        created_at: receivedAt,
        reply_to_message_id: replyToInternalId,
        // Only populated for content_type='interactive'. Migration 010 added
        // the column; null for every other content_type so existing inserts
        // behave identically.
        interactive_reply_id: interactiveReplyId,
        ...(interactivePayload ? { interactive_payload: interactivePayload } : {}),
        // Non-null only for a `type: 'unsupported'` delivery, where they
        // hold Meta's reason. Inbound rows are never status='failed', so
        // the thread's delivery-failure banner (which gates on that) is
        // unaffected; these are here so the reason survives and can be
        // queried.
        error_code: errorCode,
        error_title: errorTitle,
        error_details: errorDetails,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
    .select('id')

  if (msgError) {
    console.error('Error inserting message:', msgError)
    return
  }

  // Replayed delivery: the message already exists, so acknowledge it as a
  // no-op. Returning here is what keeps a retry from double-bumping unread,
  // re-advancing flows, re-firing automations, re-invoking AI handling, and
  // re-dispatching public webhooks (issue #367).
  if (!insertedRows || insertedRows.length === 0) {
    console.info(
      '[webhook] duplicate inbound message ignored (idempotent replay):',
      message.id
    )
    return
  }

  const isFirstInboundMessage = await claimFirstInboundMessage(
    supabaseAdmin(),
    conversation,
    receivedAt
  )

  // Update conversation. The unread bump is done DB-side (migration 037's
  // bump_conversation_on_inbound) rather than as a read-modify-write of the
  // snapshot loaded above: two inbound messages for the same conversation
  // can process concurrently, and computing `snapshot + 1` in the app let
  // both reads see the same value and write the same increment, losing one
  // (issue #369). The RPC increments in a single UPDATE and refreshes the
  // last-message summary in the same statement.
  const { error: convError } = await supabaseAdmin().rpc(
    'bump_conversation_on_inbound',
    {
      p_conversation_id: conversation.id,
      p_last_message_text: contentText || `[${message.type}]`,
    }
  )

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  let effectiveContentText = contentText
  if (contentType === 'audio') {
    const transcript = await maybeTranscribeInboundAudio({
      accountId,
      conversationId: conversation.id,
      messageRowId: insertedRows[0]!.id,
      mediaUrl,
      mediaId: message.audio?.id ?? null,
      mediaType,
      accessToken,
    })
    if (transcript) {
      effectiveContentText = transcript
    }
  }

  // A customer writing again re-opens the thread (issue #409). Kept as a
  // separate conditional statement rather than a `status` field on the
  // update above so the write can be gated on the row's CURRENT status in
  // SQL — see the helper for why that matters.
  await reopenClosedConversation(supabaseAdmin(), conversation)

  // If this contact was a recent broadcast recipient, flag the reply
  // so the broadcast's `replied_count` advances (via the aggregate
  // trigger installed in migration 003).
  await flagBroadcastReplyIfAny(accountId, contactRecord.id)

  // ============================================================
  // Flow runner dispatch.
  //
  // If the runner consumes the message (it either advanced an active
  // run or started a new one), we suppress the `new_message_received`
  // + `keyword_match` automation triggers for this inbound. Customer
  // is navigating the bot menu, not sending a fresh trigger word
  // that should fork into automations.
  //
  // The relationship-level triggers (`new_contact_created`,
  // `first_inbound_message`) still fire even when consumed — those
  // are about WHO is messaging, not what they said.
  //
  // Awaited (not fire-and-forget) because we need the `consumed`
  // result before deciding whether to dispatch automations. The
  // runner has its own try/catch and never throws. Accounts with
  // no active flows take the runner's early-exit "no_match" path
  // basically for free (one indexed SELECT for the active run).
  // ============================================================
  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message:
      interactiveReplyId
        ? {
            kind: 'interactive_reply',
            reply_id: interactiveReplyId,
            reply_title: effectiveContentText ?? '',
            meta_message_id: message.id,
          }
        : {
            kind: 'text',
            text: effectiveContentText ?? message.text?.body ?? '',
            meta_message_id: message.id,
          },
    isFirstInboundMessage,
  })
  const flowConsumed = flowResult.consumed

  // Fire any automations that react to this webhook event. All dispatches
  // run here (not earlier) so the contact, conversation, and inbound
  // message all exist before any step — including send_message — runs.
  // Fire-and-forget: a slow or failing automation must not block the
  // webhook's 200 OK response to Meta.
  const inboundText = effectiveContentText ?? message.text?.body ?? ''

  // An automation parked at a "wait for reply" Send Buttons / Send List
  // step takes this message as its reply — a tap or typed text — and
  // continues from the step after the send. Like a Flow consuming the
  // message, that suppresses the content-level triggers and AI reply
  // below so the customer doesn't get a second bot answering. Runs
  // BEFORE the trigger dispatch so the message that parks a run can
  // never also resume it. Flows still win: only checked if no flow
  // consumed the message. Never throws.
  const automationConsumed = flowConsumed
    ? false
    : await resumeAwaitingReply({
        accountId,
        contactId: contactRecord.id,
        context: {
          message_text: inboundText,
          conversation_id: conversation.id,
          interactive_reply_id: interactiveReplyId ?? undefined,
        },
      })
  const contentConsumed = flowConsumed || automationConsumed

  // If the customer submitted a WhatsApp shopping cart order, create a deal
  // in the account's default pipeline (idempotent via external_order_id).
  const isOrderMessage = message.type === 'order' && interactivePayload?.kind === 'order'
  if (isOrderMessage) {
    await recordInboundOrderDeal({
      accountId,
      userId: configOwnerUserId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contactName: contactRecord.name || contactRecord.phone || 'Customer',
      messageId: message.id,
      totalAmount: interactivePayload.total_amount,
      currency: interactivePayload.currency,
      summary: contentText ?? 'WhatsApp Catalog Order',
    })
  }

  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
    | 'order_received'
  )[] = []
  // Content-level triggers are suppressed when a flow or a waiting
  // automation consumed the message — see the comment blocks above.
  if (!contentConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
    // Interactive tap -> fire the interactive_reply trigger too (only
    // meaningful when a button/list reply actually arrived). Enables
    // automation-only chained menus; when a Flow owns the menu it will
    // have consumed the reply and this is skipped.
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply')
    }
    if (isOrderMessage) {
      automationTriggers.push('order_received')
    }
  }
  // new_contact_created fires only when the webhook just auto-created the
  // contact row. first_inbound_message fires whenever this is the contact's
  // first-ever customer-sent message — a superset that also catches
  // manually-imported contacts sending for the first time. We dispatch both
  // so users can pick whichever semantic they want; an automation that
  // listens to only one trigger runs only when that trigger matches.
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')
  // Awaited — not fire-and-forget. We're inside the route's `after()`
  // block, which only keeps the function alive for promises it can see, so
  // a detached dispatch can be frozen part-way through: the log row is
  // inserted, then the steps never run. That is issue #301's failure mode
  // recurring one level down, and it's what issue #409 reported as runs
  // logging zero steps. `runAutomationsForTrigger` owns its own try/catch
  // and never throws; the `.catch` is belt-and-braces so one trigger
  // type's failure can't skip the rest of the loop.
  const orderItemsCount = isOrderMessage
    ? interactivePayload.items.reduce((sum, it) => sum + it.quantity, 0)
    : undefined

  for (const triggerType of automationTriggers) {
    await runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
        // Only set on interactive taps; drives the interactive_reply
        // trigger's exact-id match.
        interactive_reply_id: interactiveReplyId ?? undefined,
        ...(isOrderMessage
          ? {
              order_total: String(interactivePayload.total_amount),
              order_currency: interactivePayload.currency,
              order_items_count: String(orderItemsCount ?? 0),
            }
          : {}),
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err))
  }

  // AI auto-reply. Runs for text or transcribed-audio inbound that the
  // deterministic flow runner did NOT consume (flows win over the LLM),
  // and only when the account has enabled it. Awaited inside `after()`.
  if (!contentConsumed && !interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      // Lets the bot show "typing…" (and mark the message read) while
      // the reply is generated.
      inboundMessageId: message.id,
      inboundContentType: contentType === 'audio' ? 'audio' : 'text',
    })
  }

  // message.received webhook (public API). Awaited — not fire-and-forget
  // — because we're inside the route's `after()` block, which only keeps
  // the function alive for promises it can see; a detached promise could
  // be frozen before it delivers. `dispatchWebhookEvent` early-exits
  // when the account has no matching endpoint and never throws.
  // (conversation.created is emitted earlier, right after the thread is
  // opened.)
  await dispatchWebhookEvent(supabaseAdmin(), accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: effectiveContentText,
  })
}

const MAX_STT_AUDIO_BYTES = 5 * 1024 * 1024

function audioFilenameForMime(mimeType: string | null): string {
  const clean = (mimeType ?? '').split(';')[0]!.trim().toLowerCase()
  if (clean.includes('mp4') || clean.includes('aac') || clean.includes('m4a')) {
    return 'audio.m4a'
  }
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'audio.mp3'
  if (clean.includes('wav')) return 'audio.wav'
  if (clean.includes('webm')) return 'audio.webm'
  return 'audio.ogg'
}

async function downloadInboundAudioBytes(args: {
  mediaUrl: string | null
  mediaId: string | null
  accessToken: string
}): Promise<Buffer | null> {
  const { mediaUrl, mediaId, accessToken } = args

  if (mediaUrl && (mediaUrl.startsWith('https://') || mediaUrl.startsWith('http://'))) {
    try {
      const res = await fetch(mediaUrl, {
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        const declared = Number(res.headers.get('content-length'))
        if (Number.isFinite(declared) && declared > MAX_STT_AUDIO_BYTES) {
          await res.body?.cancel().catch(() => {})
          return null
        }
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.byteLength > 0 && buf.byteLength <= MAX_STT_AUDIO_BYTES) {
          return buf
        }
        return null
      }
    } catch {
      // Fall through to Meta downloadMedia fallback if mediaId is present.
    }
  }

  if (!mediaId) return null
  const info = await getMediaUrl({ mediaId, accessToken })
  if (info.fileSize != null && info.fileSize > MAX_STT_AUDIO_BYTES) {
    return null
  }
  const { buffer } = await downloadMedia({
    downloadUrl: info.url,
    accessToken,
  })
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_STT_AUDIO_BYTES) {
    return null
  }
  return buffer
}

async function maybeTranscribeInboundAudio(args: {
  accountId: string
  conversationId: string
  messageRowId: string
  mediaUrl: string | null
  mediaId: string | null
  mediaType: string | null
  accessToken: string
}): Promise<string | null> {
  const db = supabaseAdmin()
  let voiceConfig
  try {
    voiceConfig = await loadVoiceConfig(db, args.accountId)
  } catch (err) {
    console.warn(
      '[webhook] failed to load voice config for inbound STT:',
      err instanceof Error ? err.message : err,
    )
    return null
  }

  if (!voiceConfig || !voiceConfig.isActive || !voiceConfig.apiKey || !voiceConfig.transcribeInbound) {
    return null
  }

  try {
    const audioBuffer = await downloadInboundAudioBytes({
      mediaUrl: args.mediaUrl,
      mediaId: args.mediaId,
      accessToken: args.accessToken,
    })
    if (!audioBuffer) return null

    const stt = await transcribeSpeech({
      apiKey: voiceConfig.apiKey,
      audioBuffer,
      filename: audioFilenameForMime(args.mediaType),
      modelId: 'scribe_v1',
    })

    await logVoiceUsage({
      accountId: args.accountId,
      conversationId: args.conversationId,
      source: 'transcribe',
      model: 'scribe_v1',
      characters: 0,
      audioSeconds: stt.audioSeconds,
      latencyMs: stt.latencyMs,
      status: 'ok',
    })

    const transcript = stt.text.trim()
    if (!transcript) return null

    const { error: msgUpErr } = await db
      .from('messages')
      .update({ content_text: transcript })
      .eq('id', args.messageRowId)
    if (msgUpErr) {
      console.error('[webhook] failed to persist audio transcript:', msgUpErr.message)
    }

    const snippet =
      transcript.length > 110 ? `${transcript.slice(0, 107)}...` : transcript
    const { error: convUpErr } = await db
      .from('conversations')
      .update({ last_message_text: `🎤 ${snippet}` })
      .eq('id', args.conversationId)
      .eq('account_id', args.accountId)
    if (convUpErr) {
      console.error('[webhook] failed to update audio last_message_text:', convUpErr.message)
    }

    return transcript
  } catch (err) {
    const errorCode =
      err instanceof ElevenLabsError
        ? err.code || `elevenlabs_${err.status}`
        : 'stt_failed'
    await logVoiceUsage({
      accountId: args.accountId,
      conversationId: args.conversationId,
      source: 'transcribe',
      model: 'scribe_v1',
      characters: 0,
      audioSeconds: 0,
      latencyMs: 0,
      status: 'failed',
      errorCode,
    })
    console.warn(
      '[webhook] inbound Scribe STT failed (continuing):',
      err instanceof Error ? err.message : err,
    )
    return null
  }
}

async function recordInboundOrderDeal(args: {
  accountId: string
  userId: string
  contactId: string
  conversationId: string
  contactName: string
  messageId: string
  totalAmount: number
  currency: string
  summary: string
}) {
  try {
    const db = supabaseAdmin()
    const { data: pipelines } = await db
      .from('pipelines')
      .select('id')
      .eq('account_id', args.accountId)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)

    const pipelineId = pipelines?.[0]?.id
    if (!pipelineId) return

    const { data: stages } = await db
      .from('pipeline_stages')
      .select('id')
      .eq('pipeline_id', pipelineId)
      .order('position', { ascending: true })
      .limit(1)

    const stageId = stages?.[0]?.id
    if (!stageId) return

    const { error } = await db.from('deals').insert({
      account_id: args.accountId,
      user_id: args.userId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      title: `WhatsApp Order — ${args.contactName}`,
      value: args.totalAmount,
      currency: args.currency,
      notes: args.summary,
      status: 'open',
      external_source: 'whatsapp_catalog',
      external_order_id: args.messageId,
    })

    if (error && error.code !== '23505') {
      console.error('[webhook] recordInboundOrderDeal insert error:', error.message)
    }
  } catch (err) {
    console.error(
      '[webhook] recordInboundOrderDeal failed:',
      err instanceof Error ? err.message : err,
    )
  }
}
