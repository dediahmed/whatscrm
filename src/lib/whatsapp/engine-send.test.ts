import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  templateRows: [] as unknown[],
  contactRow: {
    id: 'ct-1',
    phone: '15551234567',
    wa_user_id: null as string | null,
  } as { id: string; phone: string | null; wa_user_id: string | null } | null,
  conversationFound: true,
  configFound: true,
  insertedMessage: null as Record<string, unknown> | null,
  conversationUpdate: null as Record<string, unknown> | null,
  contactPhoneUpdate: null as Record<string, unknown> | null,
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `decrypted:${v}`,
}))

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      let currentOp: 'select' | 'update' | 'insert' | null = null
      const builder: Record<string, unknown> = {
        select: () => {
          currentOp = 'select'
          return builder
        },
        eq: () => builder,
        update: (patch: Record<string, unknown>) => {
          currentOp = 'update'
          if (table === 'conversations') state.conversationUpdate = patch
          if (table === 'contacts') state.contactPhoneUpdate = patch
          return builder
        },
        insert: (row: Record<string, unknown>) => {
          currentOp = 'insert'
          if (table === 'messages') state.insertedMessage = row
          return builder
        },
        maybeSingle: async () => {
          if (table === 'contacts') {
            return { data: state.contactRow, error: null }
          }
          if (table === 'conversations') {
            return {
              data: state.conversationFound ? { id: 'cv-1' } : null,
              error: null,
            }
          }
          return { data: null, error: null }
        },
        single: async () => {
          if (table === 'whatsapp_config') {
            return {
              data: state.configFound
                ? { phone_number_id: 'pn-1', access_token: 'enc-token' }
                : null,
              error: state.configFound ? null : { message: 'not found' },
            }
          }
          return { data: null, error: null }
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          if (currentOp === 'update' || currentOp === 'insert') {
            return resolve({ data: null, error: null })
          }
          return resolve({
            data: table === 'message_templates' ? state.templateRows : null,
            error: null,
          })
        },
      }
      return builder
    },
  }),
}))

import {
  engineSendInteractive,
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendTemplate,
  engineSendText,
  loadAccountMetaCredentials,
} from './engine-send'
import { supabaseAdmin } from '@/lib/supabase/admin'

type FetchResult = { ok: boolean; json: () => Promise<unknown> }

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<FetchResult>>()

function sentPayload(callIndex = 0): Record<string, unknown> {
  expect(fetchMock.mock.calls.length).toBeGreaterThan(callIndex)
  const init = fetchMock.mock.calls[callIndex][1]
  return JSON.parse(String(init?.body)) as Record<string, unknown>
}

function sentTemplate(): Record<string, unknown> {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  return sentPayload(0).template as Record<string, unknown>
}

const BASE_ROW = {
  id: 'tpl-1',
  user_id: 'u-1',
  name: 'order_update',
  category: 'Utility',
  language: 'en_US',
  body_text: 'Your order {{1}} ships on {{2}}',
  created_at: '2026-01-01T00:00:00Z',
}

const SEND_ARGS = {
  accountId: 'acct-1',
  userId: 'u-1',
  conversationId: 'cv-1',
  contactId: 'ct-1',
  templateName: 'order_update',
  language: 'en_US',
  params: ['A123', 'Friday'],
}

const BASE_TARGET_ARGS = {
  accountId: 'acct-1',
  userId: 'u-1',
  conversationId: 'cv-1',
  contactId: 'ct-1',
}

const BODY_COMPONENT = {
  type: 'body',
  parameters: [
    { type: 'text', text: 'A123' },
    { type: 'text', text: 'Friday' },
  ],
}

beforeEach(() => {
  state.templateRows = []
  state.contactRow = { id: 'ct-1', phone: '15551234567', wa_user_id: null }
  state.conversationFound = true
  state.configFound = true
  state.insertedMessage = null
  state.conversationUpdate = null
  state.contactPhoneUpdate = null
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ messages: [{ id: 'wamid.auto' }] }),
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('engineSendTemplate — header component', () => {
  it.each(['image', 'video', 'document'] as const)(
    'sends the stored %s header as a header parameter',
    async (headerType) => {
      state.templateRows = [
        {
          ...BASE_ROW,
          header_type: headerType,
          header_media_url: `https://cdn.example.com/header.${headerType}`,
        },
      ]

      await engineSendTemplate(SEND_ARGS)

      expect(sentTemplate()).toEqual({
        name: 'order_update',
        language: { code: 'en_US' },
        components: [
          {
            type: 'header',
            parameters: [
              {
                type: headerType,
                [headerType]: { link: `https://cdn.example.com/header.${headerType}` },
              },
            ],
          },
          BODY_COMPONENT,
        ],
      })
      expect(state.insertedMessage?.media_url).toBe(
        `https://cdn.example.com/header.${headerType}`,
      )
    },
  )

  it('fails before calling Meta when a text header variable has no value', async () => {
    state.templateRows = [
      { ...BASE_ROW, header_type: 'text', header_content: 'Hi {{1}}' },
    ]

    await expect(engineSendTemplate(SEND_ARGS)).rejects.toThrow(
      /Header text variable \{\{1\}\} requires a value/,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends no header component for a static text header', async () => {
    state.templateRows = [
      { ...BASE_ROW, header_type: 'text', header_content: 'Order update' },
    ]

    await engineSendTemplate(SEND_ARGS)

    expect(sentTemplate().components).toEqual([BODY_COMPONENT])
  })
})

describe('engineSendTemplate — templates without a header keep their payload', () => {
  it('sends only the body component for a header-less template', async () => {
    state.templateRows = [BASE_ROW]

    await engineSendTemplate(SEND_ARGS)

    expect(sentTemplate()).toEqual({
      name: 'order_update',
      language: { code: 'en_US' },
      components: [BODY_COMPONENT],
    })
  })

  it('sends no components for a fully static template', async () => {
    state.templateRows = [{ ...BASE_ROW, body_text: 'Thanks for your order' }]

    await engineSendTemplate({ ...SEND_ARGS, params: [] })

    expect(sentTemplate()).toEqual({
      name: 'order_update',
      language: { code: 'en_US' },
    })
  })

  it('falls back to the body-only payload when the account has no local row', async () => {
    await engineSendTemplate(SEND_ARGS)

    expect(sentTemplate()).toEqual({
      name: 'order_update',
      language: { code: 'en_US' },
      components: [BODY_COMPONENT],
    })
  })
})

describe('loadAccountMetaCredentials', () => {
  it('returns phoneNumberId and decrypted accessToken', async () => {
    const creds = await loadAccountMetaCredentials(supabaseAdmin(), 'acct-1')
    expect(creds).toEqual({
      phoneNumberId: 'pn-1',
      accessToken: 'decrypted:enc-token',
    })
  })

  it('throws when whatsapp_config is missing', async () => {
    state.configFound = false
    await expect(
      loadAccountMetaCredentials(supabaseAdmin(), 'acct-1'),
    ).rejects.toThrow()
  })
})

describe('engineSendText', () => {
  it('sends text, inserts bot message, and updates conversation preview', async () => {
    const res = await engineSendText({
      ...BASE_TARGET_ARGS,
      text: 'Hello there',
    })

    expect(res).toEqual({ whatsapp_message_id: 'wamid.auto' })
    expect(sentPayload(0)).toMatchObject({
      messaging_product: 'whatsapp',
      to: '15551234567',
      type: 'text',
      text: { body: 'Hello there' },
    })
    expect(state.insertedMessage).toMatchObject({
      conversation_id: 'cv-1',
      sender_type: 'bot',
      content_type: 'text',
      content_text: 'Hello there',
      message_id: 'wamid.auto',
      status: 'sent',
      ai_generated: false,
    })
    expect(state.conversationUpdate).toMatchObject({
      last_message_text: 'Hello there',
    })
  })

  it('persists ai_generated = true when requested', async () => {
    await engineSendText({
      ...BASE_TARGET_ARGS,
      text: 'AI reply',
      aiGenerated: true,
    })

    expect(state.insertedMessage?.ai_generated).toBe(true)
  })
})

describe('engineSendMedia', () => {
  it('sends media payload and falls back to [kind] preview when caption is empty', async () => {
    const res = await engineSendMedia({
      ...BASE_TARGET_ARGS,
      kind: 'image',
      link: 'https://cdn.example.com/photo.jpg',
    })

    expect(res).toEqual({ whatsapp_message_id: 'wamid.auto' })
    expect(sentPayload(0)).toMatchObject({
      type: 'image',
      image: { link: 'https://cdn.example.com/photo.jpg' },
    })
    expect(state.insertedMessage).toMatchObject({
      conversation_id: 'cv-1',
      sender_type: 'bot',
      content_type: 'image',
      content_text: null,
      message_id: 'wamid.auto',
      status: 'sent',
    })
    expect(state.conversationUpdate?.last_message_text).toBe('[image]')
  })

  it('uses trimmed caption for content_text and last_message_text', async () => {
    await engineSendMedia({
      ...BASE_TARGET_ARGS,
      kind: 'document',
      link: 'https://cdn.example.com/brochure.pdf',
      caption: 'Product brochure',
      filename: 'brochure.pdf',
    })

    expect(sentPayload(0)).toMatchObject({
      type: 'document',
      document: {
        link: 'https://cdn.example.com/brochure.pdf',
        caption: 'Product brochure',
        filename: 'brochure.pdf',
      },
    })
    expect(state.insertedMessage?.content_text).toBe('Product brochure')
    expect(state.conversationUpdate?.last_message_text).toBe('Product brochure')
  })
})

describe('engine interactive senders', () => {
  it('sends reply buttons and persists interactive_payload', async () => {
    await engineSendInteractiveButtons({
      ...BASE_TARGET_ARGS,
      bodyText: 'Choose an option',
      headerText: 'Menu',
      footerText: 'Reply soon',
      buttons: [{ id: 'btn_1', title: 'Sales' }],
    })

    expect(sentPayload(0)).toMatchObject({
      type: 'interactive',
      interactive: { type: 'button' },
    })
    expect(state.insertedMessage).toMatchObject({
      sender_type: 'bot',
      content_type: 'interactive',
      content_text: 'Choose an option',
      interactive_payload: {
        kind: 'buttons',
        body: 'Choose an option',
        header: 'Menu',
        footer: 'Reply soon',
        buttons: [{ id: 'btn_1', title: 'Sales' }],
      },
    })
  })

  it('sends list message via engineSendInteractiveList', async () => {
    await engineSendInteractiveList({
      ...BASE_TARGET_ARGS,
      bodyText: 'Pick a service',
      buttonLabel: 'Browse',
      sections: [{ title: 'Services', rows: [{ id: 'row_1', title: 'Support' }] }],
    })

    expect(sentPayload(0)).toMatchObject({
      type: 'interactive',
      interactive: { type: 'list' },
    })
    expect(state.insertedMessage?.interactive_payload).toEqual({
      kind: 'list',
      body: 'Pick a service',
      header: undefined,
      footer: undefined,
      button_label: 'Browse',
      sections: [{ title: 'Services', rows: [{ id: 'row_1', title: 'Support' }] }],
    })
  })

  it('routes both buttons and list kinds via engineSendInteractive', async () => {
    await engineSendInteractive({
      ...BASE_TARGET_ARGS,
      payload: {
        kind: 'buttons',
        body: 'Tap one',
        buttons: [{ id: 'b1', title: 'Yes' }],
      },
    })
    expect(state.insertedMessage?.interactive_payload).toMatchObject({
      kind: 'buttons',
      body: 'Tap one',
    })

    await engineSendInteractive({
      ...BASE_TARGET_ARGS,
      payload: {
        kind: 'list',
        body: 'Open list',
        button_label: 'Select',
        sections: [{ title: 'Items', rows: [{ id: 'r1', title: 'First' }] }],
      },
    })
    expect(state.insertedMessage?.interactive_payload).toMatchObject({
      kind: 'list',
      button_label: 'Select',
    })
  })
})

describe('phone-variant retry, BSUID target, and tenancy guards', () => {
  it('retries trunk-zero phone variants on 131030 and updates contact phone', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: {
            message: '(#131030) Recipient phone number not in allowed list',
            code: 131030,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.retry' }] }),
      })

    const res = await engineSendText({
      ...BASE_TARGET_ARGS,
      text: 'Retry test',
    })

    expect(res).toEqual({ whatsapp_message_id: 'wamid.retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sentPayload(0).to).toBe('15551234567')
    expect(sentPayload(1).to).toBe('105551234567')
    expect(state.contactPhoneUpdate).toEqual({ phone: '105551234567' })
  })

  it('sends to BSUID target without phone variants or contact phone update', async () => {
    state.contactRow = {
      id: 'ct-1',
      phone: '',
      wa_user_id: 'US.13491208655302741918',
    }

    await engineSendText({
      ...BASE_TARGET_ARGS,
      text: 'Username send',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentPayload(0).recipient).toBe('US.13491208655302741918')
    expect(sentPayload(0).to).toBeUndefined()
    expect(state.contactPhoneUpdate).toBeNull()
  })

  it('rejects before calling Meta when contact is outside account', async () => {
    state.contactRow = null

    await expect(
      engineSendText({ ...BASE_TARGET_ARGS, text: 'Blocked' }),
    ).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects before calling Meta when conversation is outside account', async () => {
    state.conversationFound = false

    await expect(
      engineSendText({ ...BASE_TARGET_ARGS, text: 'Blocked' }),
    ).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
