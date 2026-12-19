import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  voiceRows: [] as Record<string, unknown>[],
  since: null as string | null,
  ranges: [] as [number, number][],
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'admin',
    supabase: {
      from: (table: string) => {
        const sourceRows = table === 'ai_voice_usage_log' ? h.voiceRows : h.rows
        const chain = {
          select: () => chain,
          eq: () => chain,
          gte: (_col: string, value: string) => {
            if (table === 'ai_usage_log') {
              h.since = value
            }
            return chain
          },
          order: () => chain,
          range: async (from: number, to: number) => {
            if (table === 'ai_usage_log') {
              h.ranges.push([from, to])
            }
            const end = Math.min(to + 1, from + 1000)
            return { data: sourceRows.slice(from, end), error: null }
          },
        }
        return chain
      },
    },
  }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

import { GET } from './route'

type UsageBody = {
  truncated: boolean
  time_zone: string
  totals: { calls: number; total_tokens: number }
  daily: { date: string; tokens: number; calls: number }[]
  voice: {
    totals: {
      calls: number
      characters: number
      stt_seconds: number
      errors: number
      fallbacks: number
      avg_latency_ms: number
    }
    by_source: { source: string; calls: number; characters: number; stt_seconds: number }[]
    by_model: { model: string; calls: number; characters: number; stt_seconds: number }[]
    daily: { date: string; characters: number; calls: number; stt_seconds: number }[]
  }
}

function get(query: string) {
  return GET(new Request(`http://t/api/ai/usage?${query}`)) as unknown as Promise<{
    status: number
    body: UsageBody
  }>
}

function row(createdAt: string, tokens = 10) {
  return {
    created_at: createdAt,
    mode: 'draft',
    provider: 'openai',
    model: 'gpt-test',
    prompt_tokens: tokens,
    completion_tokens: 0,
    total_tokens: tokens,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-05-18T12:00:00Z'))
  h.rows = []
  h.voiceRows = []
  h.since = null
  h.ranges = []
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GET /api/ai/usage', () => {
  it('buckets days in the caller time zone', async () => {
    h.rows = [row('2026-05-18T03:00:00Z')]
    const la = await get('days=2&tz=America/Los_Angeles')
    expect(la.body.time_zone).toBe('America/Los_Angeles')
    expect(h.since).toBe('2026-05-17T07:00:00.000Z')
    expect(la.body.daily).toEqual([
      { date: '2026-05-17', tokens: 10, calls: 1 },
      { date: '2026-05-18', tokens: 0, calls: 0 },
    ])

    const utc = await get('days=2')
    expect(utc.body.time_zone).toBe('UTC')
    expect(utc.body.daily[1]).toEqual({ date: '2026-05-18', tokens: 10, calls: 1 })
  })

  it('falls back to UTC for an invalid zone', async () => {
    const res = await get('days=2&tz=Mars/Olympus')
    expect(res.body.time_zone).toBe('UTC')
  })

  it('pages past the 1000-row response cap', async () => {
    h.rows = Array.from({ length: 2500 }, () => row('2026-05-18T10:00:00Z', 1))
    const res = await get('days=1')
    expect(res.body.totals.calls).toBe(2500)
    expect(res.body.truncated).toBe(false)
    expect(h.ranges.length).toBeGreaterThan(2)
  })

  it('flags truncation once the row cap is exceeded', async () => {
    h.rows = Array.from({ length: 10_050 }, () => row('2026-05-18T10:00:00Z', 1))
    const res = await get('days=1')
    expect(res.body.truncated).toBe(true)
    expect(res.body.totals.calls).toBe(10_000)
  })

  it('aggregates ElevenLabs voice & Scribe STT usage across sources, models, and days', async () => {
    h.voiceRows = [
      {
        created_at: '2026-05-18T08:00:00Z',
        source: 'auto_reply',
        model: 'eleven_v4_turbo',
        characters: 240,
        audio_seconds: 0,
        latency_ms: 400,
        status: 'ok',
      },
      {
        created_at: '2026-05-18T09:00:00Z',
        source: 'transcribe',
        model: 'scribe_v1',
        characters: 0,
        audio_seconds: 12.5,
        latency_ms: 200,
        status: 'ok',
      },
      {
        created_at: '2026-05-17T11:00:00Z',
        source: 'auto_reply',
        model: 'eleven_v4_turbo',
        characters: 100,
        audio_seconds: 0,
        latency_ms: 300,
        status: 'fallback',
      },
    ]

    const res = await get('days=2')
    expect(res.body.voice.totals).toEqual({
      calls: 3,
      characters: 340,
      stt_seconds: 12.5,
      errors: 0,
      fallbacks: 1,
      avg_latency_ms: 300,
    })
    expect(res.body.voice.by_source).toEqual([
      { source: 'auto_reply', calls: 2, characters: 340, stt_seconds: 0 },
      { source: 'transcribe', calls: 1, characters: 0, stt_seconds: 12.5 },
    ])
    expect(res.body.voice.by_model).toEqual([
      { model: 'eleven_v4_turbo', calls: 2, characters: 340, stt_seconds: 0 },
      { model: 'scribe_v1', calls: 1, characters: 0, stt_seconds: 12.5 },
    ])
    expect(res.body.voice.daily).toEqual([
      { date: '2026-05-17', characters: 100, calls: 1, stt_seconds: 0 },
      { date: '2026-05-18', characters: 240, calls: 2, stt_seconds: 12.5 },
    ])
  })
})
