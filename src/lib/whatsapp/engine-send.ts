import {
  sendInteractiveButtons,
  sendInteractiveCatalog,
  sendInteractiveList,
  sendInteractiveProduct,
  sendInteractiveProductList,
  sendMediaMessage,
  sendTemplateMessage,
  sendTextMessage,
  type InteractiveButton,
  type InteractiveListSection,
  type MediaKind,
} from '@/lib/whatsapp/meta-api'
import {
  interactivePayloadPreviewText,
  type InteractiveMessagePayload,
} from '@/lib/whatsapp/interactive'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity'
import { assertConversationInAccount } from '@/lib/whatsapp/conversation-scope'
import {
  resolveTemplateRow,
  templateContentText,
  templateHeaderMediaUrl,
} from '@/lib/whatsapp/template-body'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import {
  ELEVENLABS_MAX_CHARS,
  ElevenLabsError,
  getCachedTtsAudioUrl,
  stripVoiceAudioTags,
  synthesizeSpeech,
  uploadTtsAudioToStorage,
  validateVoiceOrModelId,
} from '@/lib/ai/elevenlabs'
import { loadVoiceConfig } from '@/lib/ai/voice-config'
import { logVoiceUsage } from '@/lib/ai/voice-usage'

const t = getT('LibErrors')

// ------------------------------------------------------------
// Canonical engine-side Meta sender (Automations, Flows, AI auto-reply).
//
// Uses the service-role client (background engines have no cookies) with
// explicit account_id scoping on every lookup and write:
//   1. contacts.eq('account_id', accountId)
//   2. assertConversationInAccount(db, conversationId, accountId)
//   3. resolveContactSendTarget (phone or BSUID, issue #519)
//   4. whatsapp_config lookup + decrypt via loadAccountMetaCredentials
//   5. Phone-variant retry for trunk-0 / Meta sandbox error 131030
//   6. Persists sender_type='bot' row to messages + updates conversation preview
// ------------------------------------------------------------

type AdminDb = ReturnType<typeof supabaseAdmin>

interface BaseEngineTargetArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so an automation/flow authored by user A still sends through
   *  the WhatsApp number user B saved on the same account. */
  accountId: string
  /** Original author of the automation/flow — retained for audit/logging context.
   *  Not consulted for tenancy. */
  userId: string
  conversationId: string
  contactId: string
}

interface SendTextEngineArgs extends BaseEngineTargetArgs {
  text: string
  /** Marks the persisted message row `ai_generated = true` so the inbox
   *  badges it as an AI reply. Only the auto-reply bot sets this;
   *  deterministic Flow/automation sends leave it false. */
  aiGenerated?: boolean
}

interface SendTemplateEngineArgs extends BaseEngineTargetArgs {
  templateName: string
  language?: string
  params?: string[]
}

interface SendMediaEngineArgs extends BaseEngineTargetArgs {
  kind: MediaKind
  /** Public URL Meta fetches at send time. */
  link: string
  caption?: string
  /** Document-only; ignored by Meta for image/video. */
  filename?: string
  voice?: boolean
  aiGenerated?: boolean
}

export interface SendVoiceEngineArgs extends BaseEngineTargetArgs {
  text: string
  voiceId?: string
  modelId?: string
  source: 'auto_reply' | 'flow' | 'automation' | 'inbox'
  aiGenerated?: boolean
  enforce24hWindow?: boolean
  fallbackToText?: boolean
  staticCacheKey?: string
}

export type EngineSendVoiceResult =
  | { skipped: true; reason: 'window_expired' }
  | { whatsapp_message_id: string; media_url: string; fallback_used: false }
  | { whatsapp_message_id: string; fallback_used: true; fallback_reason: string }

interface SendInteractiveButtonsEngineArgs extends BaseEngineTargetArgs {
  bodyText: string
  buttons: InteractiveButton[]
  headerText?: string
  footerText?: string
}

interface SendInteractiveListEngineArgs extends BaseEngineTargetArgs {
  bodyText: string
  buttonLabel: string
  sections: InteractiveListSection[]
  headerText?: string
  footerText?: string
}

interface SendInteractiveArgs extends BaseEngineTargetArgs {
  payload: InteractiveMessagePayload
}

interface MessagePersistSpec {
  row: {
    content_type: string
    content_text: string | null
    media_url?: string | null
    template_name?: string | null
    interactive_payload?: InteractiveMessagePayload
    ai_generated?: boolean
  }
  lastMessageText: string
}

interface DispatchEngineSendOptions<TPrepared> {
  target: BaseEngineTargetArgs
  prepare?: (db: AdminDb) => Promise<TPrepared>
  sendMeta: (ctx: {
    phoneNumberId: string
    accessToken: string
    to: string
    prepared: TPrepared
  }) => Promise<{ messageId: string }>
  buildMessage: (prepared: TPrepared) => MessagePersistSpec
}

/**
 * Resolve the account's Meta sending credentials: the phone number id
 * plus the DECRYPTED access token from `whatsapp_config`. The single
 * home for that decrypt step — callers outside this file (the AI
 * auto-reply's typing indicator) reuse it rather than growing a copy.
 */
export async function loadAccountMetaCredentials(
  db: AdminDb,
  accountId: string,
): Promise<{ phoneNumberId: string; accessToken: string }> {
  const { data: config, error: configErr } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .single()
  if (configErr || !config) {
    throw new Error(t('send.notConfigured'))
  }
  return {
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
  }
}

async function dispatchEngineSend<TPrepared = undefined>(
  options: DispatchEngineSendOptions<TPrepared>,
): Promise<{ whatsapp_message_id: string }> {
  const { target, prepare, sendMeta, buildMessage } = options
  const db = supabaseAdmin()

  // Scope the contact + config lookups by account_id, not user_id.
  // The engine uses the service-role client (bypassing RLS); without
  // this filter, an authenticated user could fire their own
  // automations against another tenant's contact UUID and send via
  // their own WhatsApp config to that contact's phone.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, phone, wa_user_id')
    .eq('id', target.contactId)
    .eq('account_id', target.accountId)
    .maybeSingle()
  if (contactErr || !contact) {
    throw new Error(t('send.contactNotFound'))
  }

  // Same for the conversation the message lands in — see
  // conversation-scope.ts (GHSA-m4fx-g6pr-hrw8).
  await assertConversationInAccount(db, target.conversationId, target.accountId)

  // Phone number, or the business-scoped user ID when Meta has never
  // given us a number for this customer (issue #519).
  const sendTarget = resolveContactSendTarget(contact)
  if (!sendTarget) {
    throw new Error(
      t('send.noWhatsAppAddress', { phone: contact.phone || t('send.none') }),
    )
  }
  const sanitized = sendTarget.target

  const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
    db,
    target.accountId,
  )

  const prepared = prepare ? await prepare(db) : (undefined as TPrepared)

  // Same phone-variant retry as /api/whatsapp/send — Meta sandbox and
  // numbers registered with/without a trunk 0 both require this to
  // reliably land a message.
  const variants = sendTarget.isPhone ? phoneVariants(sanitized) : [sanitized]
  let workingPhone = sanitized
  let waMessageId = ''
  let lastError: unknown = null
  for (const v of variants) {
    try {
      const r = await sendMeta({ phoneNumberId, accessToken, to: v, prepared })
      waMessageId = r.messageId
      workingPhone = v
      lastError = null
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!isRecipientNotAllowedError(msg)) throw err
      lastError = err
    }
  }
  if (lastError) throw lastError

  if (sendTarget.isPhone && workingPhone !== sanitized) {
    await db.from('contacts').update({ phone: workingPhone }).eq('id', contact.id)
  }

  const { row, lastMessageText } = buildMessage(prepared)

  const { error: msgErr } = await db.from('messages').insert({
    conversation_id: target.conversationId,
    sender_type: 'bot',
    ...row,
    message_id: waMessageId,
    status: 'sent',
  })
  if (msgErr) {
    // Meta already has the message; record the DB error but don't pretend
    // the send failed. Callers wrap this in a log line.
    throw new Error(t('send.dbInsertFailed', { message: msgErr.message }))
  }

  await db
    .from('conversations')
    .update({
      last_message_text: lastMessageText,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', target.conversationId)
    .eq('account_id', target.accountId)

  return { whatsapp_message_id: waMessageId }
}

/** Send a plain-text WhatsApp message from the Automation, Flow, or AI auto-reply engine. */
export async function engineSendText(
  args: SendTextEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendTextMessage({
        phoneNumberId,
        accessToken,
        to,
        text: args.text,
      }),
    buildMessage: () => ({
      row: {
        content_type: 'text',
        content_text: args.text,
        ai_generated: args.aiGenerated ?? false,
      },
      lastMessageText: args.text,
    }),
  })
}

/** Send an approved WhatsApp template message from the Automation engine. */
export async function engineSendTemplate(
  args: SendTemplateEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return dispatchEngineSend({
    target: args,
    prepare: async (db) =>
      // Local template row. A missing row is fine: the send still goes
      // out, we just can't reconstruct the text the customer saw.
      (
        await resolveTemplateRow(
          db,
          args.accountId,
          args.templateName,
          args.language,
        )
      ).row,
    sendMeta: ({ phoneNumberId, accessToken, to, prepared: templateRow }) =>
      sendTemplateMessage({
        phoneNumberId,
        accessToken,
        to,
        templateName: args.templateName,
        language: args.language,
        template: templateRow ?? undefined,
        params: args.params,
      }),
    buildMessage: (templateRow) => {
      // Persist the substituted body, same as manual and public-API sends
      // (issue #483), rather than leaving content_text null.
      const contentText = templateContentText(templateRow, args.params ?? [])
      return {
        row: {
          content_type: 'template',
          content_text: contentText,
          media_url: templateHeaderMediaUrl(templateRow),
          template_name: args.templateName,
        },
        lastMessageText: contentText ?? `[template:${args.templateName}]`,
      }
    },
  })
}

/** Send an image, video, document, or audio WhatsApp message from the Flows engine. */
export async function engineSendMedia(
  args: SendMediaEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  return dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendMediaMessage({
        phoneNumberId,
        accessToken,
        to,
        kind: args.kind,
        link: args.link,
        caption: args.caption,
        filename: args.filename,
        voice: args.voice,
      }),
    buildMessage: () => ({
      row: {
        content_type: args.kind,
        content_text: args.caption ?? null,
        media_url: args.link,
        ai_generated: args.aiGenerated ?? false,
      },
      lastMessageText: args.caption?.trim() || `[${args.kind}]`,
    }),
  })
}

const WINDOW_24H_MS = 24 * 60 * 60 * 1000

/**
 * Synthesize text with ElevenLabs and send it as a native WhatsApp voice message
 * (`audio.voice = true`), persisting transcript + media_url and logging usage.
 * Optionally enforces the 24h customer-service window before calling ElevenLabs
 * and falls back to `engineSendText` when configured/requested.
 */
export async function engineSendVoice(
  args: SendVoiceEngineArgs,
): Promise<EngineSendVoiceResult> {
  const fallbackToText = args.fallbackToText ?? true
  const db = supabaseAdmin()

  if (args.enforce24hWindow) {
    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('last_inbound_at')
      .eq('id', args.conversationId)
      .eq('account_id', args.accountId)
      .maybeSingle()

    if (convErr) {
      throw new Error(t('send.conversationLookupFailed', { message: convErr.message }))
    }
    if (!conv) {
      throw new Error(t('send.conversationNotFound'))
    }
    const lastInboundMs = conv.last_inbound_at ? Date.parse(conv.last_inbound_at) : NaN
    if (!Number.isFinite(lastInboundMs) || Date.now() - lastInboundMs > WINDOW_24H_MS) {
      return { skipped: true, reason: 'window_expired' }
    }
  }

  const plainTranscript = stripVoiceAudioTags(args.text) || args.text.trim()

  const fallbackOrThrow = async (
    reason: string,
    err: unknown,
    meta: { model: string; voiceId: string | null; characters: number; latencyMs: number },
  ): Promise<EngineSendVoiceResult> => {
    await logVoiceUsage({
      accountId: args.accountId,
      conversationId: args.conversationId,
      source: args.source,
      model: meta.model,
      voiceId: meta.voiceId,
      characters: meta.characters,
      latencyMs: meta.latencyMs,
      status: fallbackToText ? 'fallback' : 'failed',
      errorCode: reason,
      fallbackToText,
    })

    if (!fallbackToText) {
      throw err instanceof Error ? err : new Error(reason)
    }

    const textResult = await engineSendText({
      accountId: args.accountId,
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: plainTranscript,
      aiGenerated: args.aiGenerated,
    })
    return {
      whatsapp_message_id: textResult.whatsapp_message_id,
      fallback_used: true,
      fallback_reason: reason,
    }
  }

  let config
  try {
    config = await loadVoiceConfig(db, args.accountId)
  } catch (err) {
    return fallbackOrThrow('voice_config_decrypt_failed', err, {
      model: args.modelId?.trim() || 'eleven_v4_turbo',
      voiceId: args.voiceId?.trim() || null,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  const resolvedModelId = args.modelId?.trim() || config?.modelId || 'eleven_v4_turbo'
  const resolvedVoiceId = args.voiceId?.trim() || config?.voiceId || ''

  if (!config || !config.apiKey) {
    return fallbackOrThrow('voice_not_configured', new Error('ElevenLabs voice is not configured'), {
      model: resolvedModelId,
      voiceId: resolvedVoiceId || null,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  if (!config.isActive) {
    return fallbackOrThrow('voice_inactive', new Error('ElevenLabs voice is disabled'), {
      model: resolvedModelId,
      voiceId: resolvedVoiceId || null,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  if (!resolvedVoiceId || !validateVoiceOrModelId(resolvedVoiceId)) {
    return fallbackOrThrow('voice_id_invalid', new Error('Invalid or missing ElevenLabs voice_id'), {
      model: resolvedModelId,
      voiceId: resolvedVoiceId || null,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  if (!validateVoiceOrModelId(resolvedModelId)) {
    return fallbackOrThrow('model_id_invalid', new Error('Invalid ElevenLabs model_id'), {
      model: resolvedModelId,
      voiceId: resolvedVoiceId,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  const rateLimitBucket =
    args.source === 'auto_reply'
      ? RATE_LIMITS.aiVoiceAutoReplyAccount
      : RATE_LIMITS.aiVoiceAccount
  const rateLimitKey =
    args.source === 'auto_reply'
      ? `ai-voice-auto:${args.accountId}`
      : `ai-voice:${args.accountId}`
  const limit = checkRateLimit(rateLimitKey, rateLimitBucket)
  if (!limit.success) {
    return fallbackOrThrow('rate_limited', new Error('Voice rate limit exceeded'), {
      model: resolvedModelId,
      voiceId: resolvedVoiceId,
      characters: plainTranscript.length,
      latencyMs: 0,
    })
  }

  const synthText = config.audioTagsEnabled ? args.text.trim() : plainTranscript
  const maxChars = Math.min(ELEVENLABS_MAX_CHARS, config.maxChars || 800)
  if (!synthText || synthText.length > maxChars) {
    return fallbackOrThrow(
      !synthText ? 'empty_text' : 'char_limit_exceeded',
      new Error(
        !synthText
          ? 'Voice text cannot be empty'
          : `Voice text exceeds limit of ${maxChars} characters`,
      ),
      {
        model: resolvedModelId,
        voiceId: resolvedVoiceId,
        characters: synthText.length,
        latencyMs: 0,
      },
    )
  }

  let mediaUrl = ''
  let characters = synthText.length
  let latencyMs = 0

  try {
    let cached: { publicUrl: string; path: string } | null = null
    if (args.staticCacheKey) {
      cached = await getCachedTtsAudioUrl(args.accountId, args.staticCacheKey).catch(() => null)
    }

    if (cached) {
      mediaUrl = cached.publicUrl
      characters = 0
    } else {
      const synth = await synthesizeSpeech({
        apiKey: config.apiKey,
        voiceId: resolvedVoiceId,
        modelId: resolvedModelId,
        text: synthText,
        voiceSettings: config.voiceSettings,
        outputFormat: config.outputFormat,
      })
      latencyMs = synth.latencyMs
      characters = synth.characters

      const uploaded = await uploadTtsAudioToStorage(
        args.accountId,
        synth.buffer,
        args.staticCacheKey ? { cacheKey: args.staticCacheKey } : undefined,
      )
      mediaUrl = uploaded.publicUrl
    }
  } catch (err) {
    const errorCode =
      err instanceof ElevenLabsError
        ? err.code || `elevenlabs_${err.status}`
        : 'tts_synthesis_failed'
    return fallbackOrThrow(errorCode, err, {
      model: resolvedModelId,
      voiceId: resolvedVoiceId,
      characters,
      latencyMs,
    })
  }

  const sent = await dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendMediaMessage({
        phoneNumberId,
        accessToken,
        to,
        kind: 'audio',
        link: mediaUrl,
        voice: true,
      }),
    buildMessage: () => ({
      row: {
        content_type: 'audio',
        content_text: plainTranscript,
        media_url: mediaUrl,
        ai_generated: args.aiGenerated ?? false,
      },
      lastMessageText: plainTranscript || '[audio]',
    }),
  })

  await logVoiceUsage({
    accountId: args.accountId,
    conversationId: args.conversationId,
    source: args.source,
    model: resolvedModelId,
    voiceId: resolvedVoiceId,
    characters,
    latencyMs,
    status: 'ok',
    fallbackToText: false,
  })

  return {
    whatsapp_message_id: sent.whatsapp_message_id,
    media_url: mediaUrl,
    fallback_used: false,
  }
}

/** Send an interactive reply-buttons WhatsApp message from an engine. */
export async function engineSendInteractiveButtons(
  args: SendInteractiveButtonsEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  const interactivePayload: InteractiveMessagePayload = {
    kind: 'buttons',
    body: args.bodyText,
    header: args.headerText,
    footer: args.footerText,
    buttons: args.buttons,
  }
  return dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendInteractiveButtons({
        phoneNumberId,
        accessToken,
        to,
        bodyText: args.bodyText,
        buttons: args.buttons,
        headerText: args.headerText,
        footerText: args.footerText,
      }),
    buildMessage: () => ({
      row: {
        content_type: 'interactive',
        content_text: args.bodyText,
        interactive_payload: interactivePayload,
      },
      lastMessageText: args.bodyText,
    }),
  })
}

/** Send an interactive list WhatsApp message from an engine. */
export async function engineSendInteractiveList(
  args: SendInteractiveListEngineArgs,
): Promise<{ whatsapp_message_id: string }> {
  const interactivePayload: InteractiveMessagePayload = {
    kind: 'list',
    body: args.bodyText,
    header: args.headerText,
    footer: args.footerText,
    button_label: args.buttonLabel,
    sections: args.sections,
  }
  return dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendInteractiveList({
        phoneNumberId,
        accessToken,
        to,
        bodyText: args.bodyText,
        buttonLabel: args.buttonLabel,
        sections: args.sections,
        headerText: args.headerText,
        footerText: args.footerText,
      }),
    buildMessage: () => ({
      row: {
        content_type: 'interactive',
        content_text: args.bodyText,
        interactive_payload: interactivePayload,
      },
      lastMessageText: args.bodyText,
    }),
  })
}

/** Send a full WhatsApp catalog card (`interactive.type = "catalog_message"`). */
export async function engineSendCatalog(
  args: BaseEngineTargetArgs & {
    bodyText: string
    footerText?: string
    thumbnailProductRetailerId?: string
    aiGenerated?: boolean
  },
): Promise<{ whatsapp_message_id: string }> {
  const interactivePayload: InteractiveMessagePayload = {
    kind: 'catalog',
    body: args.bodyText,
    ...(args.footerText ? { footer: args.footerText } : {}),
    ...(args.thumbnailProductRetailerId
      ? { thumbnail_product_retailer_id: args.thumbnailProductRetailerId }
      : {}),
  }
  const preview = interactivePayloadPreviewText(interactivePayload)
  return dispatchEngineSend({
    target: args,
    sendMeta: ({ phoneNumberId, accessToken, to }) =>
      sendInteractiveCatalog({
        phoneNumberId,
        accessToken,
        to,
        bodyText: args.bodyText,
        footerText: args.footerText,
        thumbnailProductRetailerId: args.thumbnailProductRetailerId,
      }),
    buildMessage: () => ({
      row: {
        content_type: 'interactive',
        content_text: preview,
        interactive_payload: interactivePayload,
        ...(args.aiGenerated ? { ai_generated: true } : {}),
      },
      lastMessageText: preview,
    }),
  })
}

/** Send an interactive (buttons, list, catalog, product, or product_list) message from the automation engine. */
export async function engineSendInteractive(
  args: SendInteractiveArgs,
): Promise<{ whatsapp_message_id: string }> {
  const { payload, accountId, userId, conversationId, contactId } = args
  const common = { accountId, userId, conversationId, contactId }
  if (payload.kind === 'buttons') {
    return engineSendInteractiveButtons({
      ...common,
      bodyText: payload.body,
      headerText: payload.header,
      footerText: payload.footer,
      buttons: payload.buttons,
    })
  }
  if (payload.kind === 'list') {
    return engineSendInteractiveList({
      ...common,
      bodyText: payload.body,
      buttonLabel: payload.button_label,
      headerText: payload.header,
      footerText: payload.footer,
      sections: payload.sections,
    })
  }
  if (payload.kind === 'catalog') {
    return engineSendCatalog({
      ...common,
      bodyText: payload.body,
      footerText: payload.footer,
      thumbnailProductRetailerId: payload.thumbnail_product_retailer_id,
    })
  }
  if (payload.kind === 'product') {
    const preview = interactivePayloadPreviewText(payload)
    return dispatchEngineSend({
      target: common,
      sendMeta: ({ phoneNumberId, accessToken, to }) =>
        sendInteractiveProduct({
          phoneNumberId,
          accessToken,
          to,
          catalogId: payload.catalog_id,
          productRetailerId: payload.product_retailer_id,
          bodyText: payload.body,
          footerText: payload.footer,
        }),
      buildMessage: () => ({
        row: {
          content_type: 'interactive',
          content_text: preview,
          interactive_payload: payload,
        },
        lastMessageText: preview,
      }),
    })
  }
  if (payload.kind === 'product_list') {
    const preview = interactivePayloadPreviewText(payload)
    return dispatchEngineSend({
      target: common,
      sendMeta: ({ phoneNumberId, accessToken, to }) =>
        sendInteractiveProductList({
          phoneNumberId,
          accessToken,
          to,
          catalogId: payload.catalog_id,
          headerText: payload.header,
          bodyText: payload.body,
          footerText: payload.footer,
          sections: payload.sections,
        }),
      buildMessage: () => ({
        row: {
          content_type: 'interactive',
          content_text: preview,
          interactive_payload: payload,
        },
        lastMessageText: preview,
      }),
    })
  }
  throw new Error(`Unsupported interactive payload kind "${payload.kind}"`)
}
