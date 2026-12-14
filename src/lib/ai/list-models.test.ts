import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLiveProviderModels } from './list-models'
import { AI_PROVIDER_MODELS } from './models'

const origFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = origFetch
  vi.restoreAllMocks()
})

describe('fetchLiveProviderModels', () => {
  it('parses Anthropic live models, skips retired ones, and preserves display_name + context', async () => {
    let seenHeaders: HeadersInit | undefined
    globalThis.fetch = (async (_url: unknown, init?: { headers?: HeadersInit }) => {
      seenHeaders = init?.headers
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'claude-opus-5-5',
              display_name: 'Claude Opus 5.5',
              max_input_tokens: 1_000_000,
              lifecycle: 'active',
            },
            {
              id: 'claude-sonnet-5-5',
              display_name: 'Claude Sonnet 5.5',
              max_input_tokens: 1_000_000,
              lifecycle: 'active',
            },
            {
              id: 'claude-fable-5-2',
              display_name: 'Claude Fable 5.2',
              max_input_tokens: 1_000_000,
            },
            {
              id: 'claude-2.1',
              display_name: 'Claude 2.1',
              lifecycle: 'retired',
            },
          ],
        }),
        { status: 200 },
      )
    }) as typeof fetch

    const res = await fetchLiveProviderModels({
      provider: 'anthropic',
      apiKey: 'sk-ant-live',
    })

    expect(seenHeaders).toMatchObject({
      'x-api-key': 'sk-ant-live',
      'anthropic-version': '2023-06-01',
    })
    expect(res.source).toBe('live')
    expect(res.models.map((m) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-fable-5-2',
    ])
    expect(res.models[0]).toEqual({
      id: 'claude-opus-5-5',
      label: 'Claude Opus 5.5',
      tag: 'Reasoning',
      contextLimit: 1_000_000,
    })
    expect(res.models[2]?.tag).toBe('Flagship')
  })

  it('filters non-chat OpenAI models and sorts newest created timestamps first', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'gpt-4o-mini', created: 100 },
            { id: 'text-embedding-3-large', created: 999 },
            { id: 'gpt-5.4', created: 500 },
            { id: 'gpt-4o-realtime-preview', created: 450 },
            { id: 'o3', created: 400 },
          ],
        }),
        { status: 200 },
      )) as typeof fetch

    const res = await fetchLiveProviderModels({
      provider: 'openai',
      apiKey: 'sk-openai-live',
    })

    expect(res.source).toBe('live')
    expect(res.models.map((m) => m.id)).toEqual(['gpt-5.4', 'o3', 'gpt-4o-mini'])
  })

  it('queries Google Gemini via x-goog-api-key header and filters generateContent models', async () => {
    let seenUrl = ''
    let seenHeaders: HeadersInit | undefined
    globalThis.fetch = (async (url: unknown, init?: { headers?: HeadersInit }) => {
      seenUrl = String(url)
      seenHeaders = init?.headers
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              inputTokenLimit: 1_048_576,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding 004',
              supportedGenerationMethods: ['embedContent'],
            },
            {
              name: 'models/gemini-2.5-pro',
              displayName: 'Gemini 2.5 Pro',
              inputTokenLimit: 1_048_576,
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200 },
      )
    }) as typeof fetch

    const res = await fetchLiveProviderModels({
      provider: 'google',
      apiKey: 'AIza-test',
    })

    expect(seenUrl).not.toContain('AIza-test')
    expect(seenHeaders).toMatchObject({ 'x-goog-api-key': 'AIza-test' })
    expect(res.source).toBe('live')
    expect(res.models.map((m) => m.id)).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash'])
    expect(res.models[0]?.contextLimit).toBe(1_048_576)
  })

  it('falls back to static AI_PROVIDER_MODELS when live fetch fails', async () => {
    globalThis.fetch = (async () => new Response('Upstream error', { status: 500 })) as typeof fetch

    const res = await fetchLiveProviderModels({
      provider: 'anthropic',
      apiKey: 'sk-ant-fail',
    })

    expect(res.source).toBe('fallback')
    expect(res.models).toEqual(AI_PROVIDER_MODELS.anthropic)
  })
})
