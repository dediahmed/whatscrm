import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/whatsapp/encryption'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const TEST_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

const mockState = {
  conversationRow: { last_inbound_at: new Date().toISOString() } as { last_inbound_at: string | null } | null,
  voiceConfigRow: null as Record<string, unknown> | null,
  contactRow: { id: 'contact-1', phone: '15551234567', wa_user_id: null } as Record<string, unknown> | null,
  whatsappConfigRow: null as Record<string, unknown> | null,
  insertedMessages: [] as Array<Record<string, unknown>>,
  insertedVoiceLogs: [] as Array<Record<string, unknown>>,
  storageUploads: [] as Array<{ path: string; options: Record<string, unknown> }>,
  storageListItems: [] as Array<{ name: string }>,
}

function createQueryChain(table: string) {
  const filters: Record<string, unknown> = {}
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (col: string, val: unknown) => {
      filters[col] = val
      return chain
    },
    insert: (payload: Record<string, unknown>) => {
      if (table === 'messages') {
        mockState.insertedMessages.push(payload)
      } else if (table === 'ai_voice_usage_log') {
        mockState.insertedVoiceLogs.push(payload)
      }
      return Promise.resolve({ error: null })
    },
    update: () => chain,
    delete: () => chain,
    maybeSingle: async () => {
      if (table === 'conversations') {
        if (filters.id === 'conv-missing') return { data: null, error: null }
        if (mockState.conversationRow === null) return { data: null, error: null }
        return { data: { id: filters.id ?? 'conv-1', ...mockState.conversationRow }, error: null }
      }
      if (table === 'ai_voice_configs') {
        return { data: mockState.voiceConfigRow, error: null }
      }
      if (table === 'contacts') {
        return { data: mockState.contactRow, error: null }
      }
      return { data: null, error: null }
    },
    single: async () => {
      if (table === 'whatsapp_config') {
        return { data: mockState.whatsappConfigRow, error: mockState.whatsappConfigRow ? null : { message: 'missing' } }
      }
      return { data: null, error: null }
    },
    then: (resolve: (val: { error: null }) => void) => resolve({ error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => createQueryChain(table),
    storage: {
      from: () => ({
        list: async () => ({ data: mockState.storageListItems, error: null }),
        upload: async (path: string, _buf: Buffer, options: Record<string, unknown>) => {
          mockState.storageUploads.push({ path, options })
          return { error: null }
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://cdn.example.test/storage/v1/object/public/chat-media/${path}` },
        }),
      }),
    },
  }),
}))

import {
  clampVoiceSettings,
  ElevenLabsError,
  FALLBACK_ELEVENLABS_MODELS,
  fetchElevenLabsModels,
  stripVoiceAudioTags,
  synthesizeSpeech,
  transcribeSpeech,
  validateVoiceOrModelId,
} from './elevenlabs'
import { engineSendVoice } from '@/lib/whatsapp/engine-send'
import { sendMediaMessage } from '@/lib/whatsapp/meta-api'

describe('stripVoiceAudioTags', () => {
  it('removes single-bracket audio performance cues and collapses whitespace', () => {
    expect(stripVoiceAudioTags('[warmly] Hello   [laughs]   there!')).toBe('Hello there!')
    expect(stripVoiceAudioTags('[sighs] Line one\n\n\n[pause] Line two')).toBe('Line one\n\nLine two')
  })

  it('preserves double-bracket control sentinels like [[HANDOFF]] and [[SEND_CATALOG]]', () => {
    expect(
      stripVoiceAudioTags('[cheerful] Let me connect you now. [[HANDOFF]]'),
    ).toBe('Let me connect you now. [[HANDOFF]]')
    expect(
      stripVoiceAudioTags('Here is our catalog [smiles] [[SEND_CATALOG]]'),
    ).toBe('Here is our catalog [[SEND_CATALOG]]')
  })
})

describe('validateVoiceOrModelId', () => {
  it('accepts alphanumeric, hyphen, and underscore IDs up to 64 chars', () => {
    expect(validateVoiceOrModelId('eleven_v4_turbo')).toBe(true)
    expect(validateVoiceOrModelId('JBFqnCBsd6RMkjVDRZzb')).toBe(true)
    expect(validateVoiceOrModelId('a'.repeat(64))).toBe(true)
  })

  it('rejects empty strings, whitespace, path traversal, and >64 chars', () => {
    expect(validateVoiceOrModelId('')).toBe(false)
    expect(validateVoiceOrModelId('../etc/passwd')).toBe(false)
    expect(validateVoiceOrModelId('voice id')).toBe(false)
    expect(validateVoiceOrModelId('voice?foo=bar')).toBe(false)
    expect(validateVoiceOrModelId('a'.repeat(65))).toBe(false)
    expect(validateVoiceOrModelId(null)).toBe(false)
  })
})

describe('clampVoiceSettings', () => {
  it('applies defaults when input is omitted', () => {
    expect(clampVoiceSettings()).toEqual({
      stability: 0.5,
      similarity_boost: 0.75,
      style: 0,
      use_speaker_boost: true,
      speed: 1.0,
    })
  })

  it('clamps out-of-range values and handles NaN safely', () => {
    expect(
      clampVoiceSettings({
        stability: 5,
        similarity_boost: -1,
        style: Number.NaN,
        use_speaker_boost: false,
        speed: 2.5,
      }),
    ).toEqual({
      stability: 1,
      similarity_boost: 0,
      style: 0,
      use_speaker_boost: false,
      speed: 1.2,
    })

    expect(clampVoiceSettings({ speed: 0.2 }).speed).toBe(0.7)
  })
})

describe('fetchElevenLabsModels', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('filters TTS models and sorts v4 models first, falling back on error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            { model_id: 'eleven_flash_v2_5', name: 'Flash', can_do_text_to_speech: true },
            { model_id: 'eleven_sts_only', name: 'STS', can_do_text_to_speech: false },
            { model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true },
            { model_id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo', can_do_text_to_speech: true },
          ]),
          { status: 200 },
        ),
      ),
    )

    const live = await fetchElevenLabsModels('xi-test')
    expect(live.map((m) => m.model_id)).toEqual([
      'eleven_v4_turbo',
      'eleven_v4',
      'eleven_flash_v2_5',
    ])

    vi.stubGlobal('fetch', vi.fn(async () => new Response('fail', { status: 500 })))
    const fallback = await fetchElevenLabsModels('xi-test')
    expect(fallback.map((m) => m.model_id)).toEqual(
      FALLBACK_ELEVENLABS_MODELS.map((m) => m.model_id),
    )
  })
})

describe('synthesizeSpeech', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('calls the ElevenLabs TTS endpoint with output_format query param and clamped voice settings', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const audioBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53])

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedInit = init
        return new Response(audioBytes, { status: 200 })
      }),
    )

    const result = await synthesizeSpeech({
      apiKey: 'xi-key-123',
      voiceId: 'voice_abc',
      modelId: 'eleven_v4_turbo',
      text: '  Hello customer!  ',
      voiceSettings: { speed: 1.5, stability: 0.6 },
    })

    expect(capturedUrl).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/voice_abc?output_format=opus_48000_64',
    )
    expect(capturedInit?.method).toBe('POST')
    expect(capturedInit?.headers).toMatchObject({
      'xi-api-key': 'xi-key-123',
      'Content-Type': 'application/json',
    })
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      text: 'Hello customer!',
      model_id: 'eleven_v4_turbo',
      voice_settings: {
        stability: 0.6,
        similarity_boost: 0.75,
        style: 0,
        use_speaker_boost: true,
        speed: 1.2,
      },
    })
    expect(result.contentType).toBe('audio/ogg')
    expect(result.characters).toBe(15)
    expect(result.buffer).toEqual(Buffer.from(audioBytes))
  })

  it('throws ElevenLabsError with .status on non-2xx', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ detail: { status: 'quota_exceeded', message: 'Out of credits' } }),
          { status: 402 },
        ),
      ),
    )

    await expect(
      synthesizeSpeech({
        apiKey: 'xi-key',
        voiceId: 'voice_1',
        modelId: 'eleven_v4_turbo',
        text: 'Hello',
      }),
    ).rejects.toMatchObject({
      name: 'ElevenLabsError',
      status: 402,
      code: 'quota_exceeded',
      message: 'Out of credits',
    })
  })
})

describe('transcribeSpeech', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uploads audio as multipart FormData with model_id and returns transcript + duration', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedInit = init
        return new Response(
          JSON.stringify({
            text: ' Hi, I need help with my order ',
            words: [{ end: 1.2 }, { end: 3.45 }],
          }),
          { status: 200 },
        )
      }),
    )

    const res = await transcribeSpeech({
      apiKey: 'xi-stt-key',
      audioBuffer: Buffer.from([1, 2, 3, 4]),
      filename: 'inbound.ogg',
    })

    expect(capturedUrl).toBe('https://api.elevenlabs.io/v1/speech-to-text')
    expect(capturedInit?.method).toBe('POST')
    expect(capturedInit?.headers).toMatchObject({ 'xi-api-key': 'xi-stt-key' })
    expect(capturedInit?.body).toBeInstanceOf(FormData)
    const fd = capturedInit?.body as FormData
    expect(fd.get('model_id')).toBe('scribe_v1')
    expect(fd.get('file')).toBeTruthy()
    expect(res.text).toBe('Hi, I need help with my order')
    expect(res.audioSeconds).toBe(3.45)
  })
})

describe('sendMediaMessage audio voice flag', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('includes voice: true on audio payload when requested', async () => {
    let capturedBody: Record<string, unknown> | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body))
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.VOICE1' }] }), { status: 200 })
      }),
    )

    await sendMediaMessage({
      phoneNumberId: 'pn-1',
      accessToken: 'tok-1',
      to: '15551234567',
      kind: 'audio',
      link: 'https://cdn.example.test/voice.ogg',
      voice: true,
    })

    expect(capturedBody).toMatchObject({
      type: 'audio',
      audio: {
        link: 'https://cdn.example.test/voice.ogg',
        voice: true,
      },
    })
  })
})

describe('engineSendVoice', () => {
  const accountId = '11111111-1111-1111-1111-111111111111'

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY
    __resetRateLimitForTests()
    mockState.insertedMessages = []
    mockState.insertedVoiceLogs = []
    mockState.storageUploads = []
    mockState.storageListItems = []
    mockState.conversationRow = { last_inbound_at: new Date().toISOString() }
    mockState.contactRow = { id: 'contact-1', phone: '15551234567', wa_user_id: null }
    mockState.whatsappConfigRow = {
      phone_number_id: 'pn-1',
      access_token: encrypt('wa-token'),
    }
    mockState.voiceConfigRow = {
      provider: 'elevenlabs',
      api_key: encrypt('xi-secret-key', `ai-voice-key:${accountId}`),
      model_id: 'eleven_v4_turbo',
      voice_id: 'voice_123',
      voice_name: 'Rachel',
      voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1.0 },
      output_format: 'opus_48000_64',
      is_active: true,
      auto_reply_voice_mode: 'voice_only',
      audio_tags_enabled: true,
      max_chars: 800,
      transcribe_inbound: true,
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('skips before calling ElevenLabs when 24h window is expired', async () => {
    const expiredAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
    mockState.conversationRow = { last_inbound_at: expiredAt }

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await engineSendVoice({
      accountId,
      userId: 'user-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      text: 'Hello there',
      source: 'auto_reply',
      enforce24hWindow: true,
    })

    expect(res).toEqual({ skipped: true, reason: 'window_expired' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('synthesizes audio, uploads as audio/ogg, sends Meta voice=true, and persists media_url + transcript', async () => {
    const metaBodies: Array<Record<string, unknown>> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
          return new Response(new Uint8Array([0x4f, 0x67, 0x67, 0x53]), { status: 200 })
        }
        if (url.startsWith('https://graph.facebook.com/')) {
          metaBodies.push(JSON.parse(String(init?.body)))
          return new Response(JSON.stringify({ messages: [{ id: 'wamid.AUDIO_OK' }] }), { status: 200 })
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      }),
    )

    const res = await engineSendVoice({
      accountId,
      userId: 'user-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      text: '[warmly] Welcome to our store!',
      source: 'auto_reply',
      aiGenerated: true,
    })

    expect(res).toMatchObject({
      whatsapp_message_id: 'wamid.AUDIO_OK',
      fallback_used: false,
    })
    expect(mockState.storageUploads).toHaveLength(1)
    expect(mockState.storageUploads[0].options.contentType).toBe('audio/ogg')

    expect(metaBodies).toHaveLength(1)
    expect(metaBodies[0]).toMatchObject({
      type: 'audio',
      audio: {
        link: expect.stringContaining(`account-${accountId}/tts/`),
        voice: true,
      },
    })

    expect(mockState.insertedMessages).toHaveLength(1)
    expect(mockState.insertedMessages[0]).toMatchObject({
      content_type: 'audio',
      content_text: 'Welcome to our store!',
      media_url: expect.stringContaining(`account-${accountId}/tts/`),
      ai_generated: true,
      message_id: 'wamid.AUDIO_OK',
    })

    expect(mockState.insertedVoiceLogs).toHaveLength(1)
    expect(mockState.insertedVoiceLogs[0]).toMatchObject({
      source: 'auto_reply',
      status: 'ok',
      fallback_to_text: false,
    })
  })

  it('falls back to engineSendText (with audio tags stripped) on ElevenLabs failure', async () => {
    const metaBodies: Array<Record<string, unknown>> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
          return new Response(
            JSON.stringify({ detail: { status: 'quota_exceeded', message: 'Quota exceeded' } }),
            { status: 402 },
          )
        }
        if (url.startsWith('https://graph.facebook.com/')) {
          metaBodies.push(JSON.parse(String(init?.body)))
          return new Response(JSON.stringify({ messages: [{ id: 'wamid.TEXT_FALLBACK' }] }), { status: 200 })
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      }),
    )

    const res = await engineSendVoice({
      accountId,
      userId: 'user-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      text: '[cheerful] Your order ships today!',
      source: 'auto_reply',
      aiGenerated: true,
      fallbackToText: true,
    })

    expect(res).toEqual({
      whatsapp_message_id: 'wamid.TEXT_FALLBACK',
      fallback_used: true,
      fallback_reason: 'quota_exceeded',
    })

    expect(metaBodies).toHaveLength(1)
    expect(metaBodies[0]).toMatchObject({
      type: 'text',
      text: { body: 'Your order ships today!' },
    })

    expect(mockState.insertedMessages[0]).toMatchObject({
      content_type: 'text',
      content_text: 'Your order ships today!',
      ai_generated: true,
    })

    expect(mockState.insertedVoiceLogs[0]).toMatchObject({
      source: 'auto_reply',
      status: 'fallback',
      error_code: 'quota_exceeded',
      fallback_to_text: true,
    })
  })

  it('rethrows instead of falling back when fallbackToText is false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ detail: { status: 'unauthorized', message: 'Invalid key' } }),
          { status: 401 },
        ),
      ),
    )

    await expect(
      engineSendVoice({
        accountId,
        userId: 'user-1',
        conversationId: 'conv-1',
        contactId: 'contact-1',
        text: 'Hello',
        source: 'flow',
        fallbackToText: false,
      }),
    ).rejects.toThrow(ElevenLabsError)

    expect(mockState.insertedMessages).toHaveLength(0)
    expect(mockState.insertedVoiceLogs[0]).toMatchObject({
      source: 'flow',
      status: 'failed',
      error_code: 'unauthorized',
      fallback_to_text: false,
    })
  })
})
