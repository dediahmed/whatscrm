import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateReply, parseGeneration } from './generate'
import { AiError, type AiConfig } from './types'

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    baseUrl: null,
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    ...overrides,
  }
}

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('parseGeneration', () => {
  it('returns text with no handoff', () => {
    expect(parseGeneration('Hello there')).toEqual({
      text: 'Hello there',
      handoff: false,
      usage: null,
    })
  })

  it('detects + strips the handoff sentinel', () => {
    expect(parseGeneration('[[HANDOFF]]')).toEqual({
      text: '',
      handoff: true,
      usage: null,
    })
    expect(parseGeneration('Let me get a human [[HANDOFF]]')).toEqual({
      text: 'Let me get a human',
      handoff: true,
      usage: null,
    })
  })

  it('passes usage straight through', () => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    expect(parseGeneration('Hi', usage)).toEqual({
      text: 'Hi',
      handoff: false,
      usage,
    })
  })
})

describe('generateReply — OpenAI', () => {
  it('calls the chat completions endpoint and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Sure — happy to help!' } }],
        usage: { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res).toEqual({
      text: 'Sure — happy to help!',
      handoff: false,
      usage: { promptTokens: 42, completionTokens: 8, totalTokens: 50 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.openai.com')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'Incorrect API key' } }),
      ),
    )

    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_key', status: 401 })
  })

  it('throws on an empty completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okResponse({ choices: [{ message: { content: '' } }] })),
    )
    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(AiError)
  })
})

describe('generateReply — Anthropic', () => {
  it('calls the messages endpoint with the version header and parses text blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: 'text', text: 'Hi there!' }],
        usage: { input_tokens: 30, output_tokens: 6 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hello' }],
    })

    // Anthropic reports input/output only — total is summed by normalizeUsage.
    expect(res).toEqual({
      text: 'Hi there!',
      handoff: false,
      usage: { promptTokens: 30, completionTokens: 6, totalTokens: 36 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.anthropic.com')
    expect(opts.headers['x-api-key']).toBe('sk-ant-x')
    expect(opts.headers['anthropic-version']).toBeTruthy()
  })

  it('detects handoff in the model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ content: [{ type: 'text', text: '[[HANDOFF]]' }] }),
      ),
    )
    const res = await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'I want to speak to a person' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('drops a leading assistant turn so the payload starts on the customer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ content: [{ type: 'text', text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].role).toBe('user')
    expect(body.messages).toHaveLength(1)
  })
})


describe('generateReply — OpenAI-compatible', () => {
  it('uses the configured endpoint and max_tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Gateway reply' } }],
          usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateReply({
      config: config({
        provider: 'openai_compatible',
        model: 'llama-3.3-70b',
        baseUrl: 'https://8.8.8.8/v1/',
      }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(result).toEqual({
      text: 'Gateway reply',
      handoff: false,
      usage: { promptTokens: 12, completionTokens: 4, totalTokens: 16 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://8.8.8.8/v1/chat/completions')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
    expect(JSON.parse(opts.body).max_tokens).toBe(1024)
    expect(opts.redirect).toBe('manual')
  })

  it('blocks private hosts unless the operator explicitly allow-lists them', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const previous = process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    try {
      await expect(
        generateReply({
          config: config({
            provider: 'openai_compatible',
            baseUrl: 'https://127.0.0.1:11434/v1',
          }),
          systemPrompt: 'sys',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      ).rejects.toMatchObject({ code: 'blocked_url', status: 400 })
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
      else process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = previous
    }
  })

  it('allows an operator-approved private host', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Local reply' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const previous = process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
    process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = '127.0.0.1'
    try {
      const result = await generateReply({
        config: config({
          provider: 'openai_compatible',
          model: 'llama3.2',
          baseUrl: 'http://127.0.0.1:11434/v1',
        }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      })
      expect(result.text).toBe('Local reply')
      expect(fetchMock).toHaveBeenCalledOnce()
    } finally {
      if (previous === undefined) delete process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS
      else process.env.AI_PROVIDER_ALLOWED_PRIVATE_HOSTS = previous
    }
  })

  it('does not follow redirects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 302 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateReply({
        config: config({
          provider: 'openai_compatible',
          baseUrl: 'https://8.8.8.8/v1',
        }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'provider_error' })

    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
  })
})

describe('generateReply — Google Gemini', () => {
  it('calls generateContent with x-goog-api-key header, strips leading model turns & thought parts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'Internal reasoning' },
                { text: 'Hello from Gemini!' },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 25,
          candidatesTokenCount: 5,
          totalTokenCount: 30,
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({
        provider: 'google',
        model: 'models/gemini-2.5-flash',
        apiKey: 'AIza-secret',
      }),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
        { role: 'user', content: 'Are you open?' },
      ],
    })

    expect(res).toEqual({
      text: 'Hello from Gemini!',
      handoff: false,
      usage: { promptTokens: 25, completionTokens: 5, totalTokens: 30 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    )
    expect(url).not.toContain('key=')
    expect(opts.headers['x-goog-api-key']).toBe('AIza-secret')
    const body = JSON.parse(opts.body)
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'sys' }] })
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hi\n\nAre you open?' }] },
    ])
  })

  it('detects [[HANDOFF]] in Gemini replies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({
          candidates: [{ content: { parts: [{ text: '[[HANDOFF]]' }] } }],
        }),
      ),
    )
    const res = await generateReply({
      config: config({ provider: 'google', model: 'gemini-2.5-flash' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Transfer me' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('maps HTTP 400 API key errors to invalid_key (401)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }),
      ),
    )
    await expect(
      generateReply({
        config: config({ provider: 'google', model: 'gemini-2.5-flash' }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({
      code: 'invalid_key',
      status: 401,
    })
  })
})

describe('multimodal attachments & effort payloads', () => {
  it('sends Anthropic image + document blocks and high effort thinking budget', async () => {
    const origFetch = globalThis.fetch
    let capturedBody: Record<string, unknown> | null = null
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Anthropic analyzed.' }],
          usage: { input_tokens: 120, output_tokens: 30 },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    try {
      const res = await generateReply({
        config: {
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          baseUrl: null,
          apiKey: 'sk-ant-test',
          systemPrompt: null,
          isActive: true,
          autoReplyEnabled: false,
          autoReplyMaxPerConversation: 3,
          handoffAgentId: null,
          embeddingsApiKey: null,
        },
        systemPrompt: 'Workspace assistant',
        effort: 'high',
        messages: [
          {
            role: 'user',
            content: 'Inspect this screenshot and PDF.',
            attachments: [
              { kind: 'image', name: 'ui.png', mimeType: 'image/png', base64: 'aW1hZ2U=' },
              { kind: 'pdf', name: 'spec.pdf', mimeType: 'application/pdf', base64: 'cGRm' },
            ],
          },
        ],
      })

      expect(res.text).toBe('Anthropic analyzed.')
      expect(capturedBody).toBeTruthy()
      const msgs = (capturedBody as unknown as { messages: { content: unknown[] }[] }).messages
      expect(Array.isArray(msgs[0]?.content)).toBe(true)
      expect(msgs[0]?.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'image' }),
          expect.objectContaining({ type: 'document' }),
          expect.objectContaining({ type: 'text', text: 'Inspect this screenshot and PDF.' }),
        ]),
      )
      expect((capturedBody as unknown as { max_tokens: number }).max_tokens).toBeGreaterThanOrEqual(4096)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('uses adaptive thinking and output_config for claude-opus-5-5 without budget_tokens', async () => {
    const origFetch = globalThis.fetch
    let capturedBody: Record<string, unknown> | null = null
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Opus 5.5 reply.' }],
          usage: { input_tokens: 90, output_tokens: 25 },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    try {
      const res = await generateReply({
        config: config({ provider: 'anthropic', model: 'claude-opus-5-5' }),
        systemPrompt: 'Workspace assistant',
        effort: 'high',
        messages: [{ role: 'user', content: 'Analyze pipeline bottleneck.' }],
      })

      expect(res.text).toBe('Opus 5.5 reply.')
      expect(capturedBody).toMatchObject({
        model: 'claude-opus-5-5',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'high' },
      })
      expect((capturedBody as unknown as { thinking?: { budget_tokens?: unknown } }).thinking?.budget_tokens).toBeUndefined()
      expect((capturedBody as unknown as { max_tokens: number }).max_tokens).toBeGreaterThanOrEqual(4096)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('keeps manual budget_tokens for legacy claude-sonnet-4-5-20250929', async () => {
    const origFetch = globalThis.fetch
    let capturedBody: Record<string, unknown> | null = null
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Legacy reply.' }],
          usage: { input_tokens: 50, output_tokens: 15 },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    try {
      await generateReply({
        config: config({ provider: 'anthropic', model: 'claude-sonnet-4-5-20250929' }),
        systemPrompt: 'Workspace assistant',
        effort: 'medium',
        messages: [{ role: 'user', content: 'Summarize chat.' }],
      })

      expect(capturedBody).toMatchObject({
        model: 'claude-sonnet-4-5-20250929',
        thinking: { type: 'enabled', budget_tokens: 1024 },
      })
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('sends Google Gemini inlineData for audio + image and thinkingConfig for effort', async () => {
    const origFetch = globalThis.fetch
    let capturedBody: Record<string, unknown> | null = null
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Gemini heard voice note.' }] } }],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20, totalTokenCount: 100 },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    try {
      const res = await generateReply({
        config: {
          provider: 'google',
          model: 'gemini-2.5-flash',
          baseUrl: null,
          apiKey: 'AIza-test',
          systemPrompt: null,
          isActive: true,
          autoReplyEnabled: false,
          autoReplyMaxPerConversation: 3,
          handoffAgentId: null,
          embeddingsApiKey: null,
        },
        systemPrompt: 'Workspace assistant',
        effort: 'low',
        messages: [
          {
            role: 'user',
            content: 'Listen to this',
            attachments: [
              { kind: 'audio', name: 'voice.webm', mimeType: 'audio/webm', base64: 'YXVkaW8=' },
              { kind: 'text', name: 'orders.csv', mimeType: 'text/csv', textContent: 'id,total\n1,50' },
            ],
          },
        ],
      })

      expect(res.text).toBe('Gemini heard voice note.')
      const contents = (capturedBody as unknown as { contents: { parts: unknown[] }[] }).contents
      expect(contents[0]?.parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ inlineData: { mimeType: 'audio/webm', data: 'YXVkaW8=' } }),
          expect.objectContaining({ text: expect.stringContaining('orders.csv') }),
        ]),
      )
      const genCfg = (capturedBody as unknown as { generationConfig: { thinkingConfig?: { thinkingBudget: number } } }).generationConfig
      expect(genCfg.thinkingConfig?.thinkingBudget).toBe(0)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('sends OpenAI image_url + reasoning_effort when using reasoning models', async () => {
    const origFetch = globalThis.fetch
    let capturedBody: Record<string, unknown> | null = null
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OpenAI checked image.' } }],
          usage: { prompt_tokens: 90, completion_tokens: 25, total_tokens: 115 },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    try {
      const res = await generateReply({
        config: {
          provider: 'openai',
          model: 'gpt-5.4-mini',
          baseUrl: null,
          apiKey: 'sk-openai-test',
          systemPrompt: null,
          isActive: true,
          autoReplyEnabled: false,
          autoReplyMaxPerConversation: 3,
          handoffAgentId: null,
          embeddingsApiKey: null,
        },
        systemPrompt: 'Workspace assistant',
        effort: 'high',
        messages: [
          {
            role: 'user',
            content: 'Check image',
            attachments: [
              { kind: 'image', name: 'photo.png', mimeType: 'image/png', base64: 'cG5n' },
            ],
          },
        ],
      })

      expect(res.text).toBe('OpenAI checked image.')
      expect((capturedBody as unknown as { reasoning_effort?: string }).reasoning_effort).toBe('high')
      const oaiMsgs = (capturedBody as unknown as { messages: { role: string; content: unknown }[] }).messages
      const userMsg = oaiMsgs.find((m) => m.role === 'user')
      expect(Array.isArray(userMsg?.content)).toBe(true)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
