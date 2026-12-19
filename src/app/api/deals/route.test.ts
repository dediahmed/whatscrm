import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  runAutomationsForTrigger: vi.fn(async () => {}),
  prevDeal: {
    id: '11111111-1111-4111-8111-111111111111',
    account_id: 'acct-1',
    pipeline_id: '22222222-2222-4222-8222-222222222222',
    stage_id: '33333333-3333-4333-8333-333333333333',
    contact_id: '44444444-4444-4444-8444-444444444444',
    title: 'Annual Deal',
    value: 1200,
    currency: 'USD',
    status: 'open',
  } as Record<string, unknown>,
  nextDeal: null as Record<string, unknown> | null,
  stageName: 'Negotiation',
  contactRow: { name: 'Leo', company: 'Beta Inc' } as Record<string, unknown> | null,
  deletedIds: [{ id: '11111111-1111-4111-8111-111111111111' }] as Array<{ id: string }>,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb)
  },
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acct-1',
    userId: 'user-1',
    role: 'agent',
    supabase: {
      from: (table: string) => {
        let op = 'select'
        let patch: Record<string, unknown> = {}
        const api = {
          select: () => api,
          insert: (payload: Record<string, unknown>) => {
            op = 'insert'
            patch = payload
            return api
          },
          update: (payload: Record<string, unknown>) => {
            op = 'update'
            patch = payload
            return api
          },
          delete: () => {
            op = 'delete'
            return api
          },
          eq: () => api,
          maybeSingle: async () => ({ data: h.prevDeal, error: null }),
          single: async () => {
            if (table === 'deals' && op === 'insert') {
              return { data: { id: '99999999-9999-4999-8999-999999999999', ...patch }, error: null }
            }
            if (table === 'deals' && op === 'update') {
              const updated = h.nextDeal ?? { ...h.prevDeal, ...patch }
              return { data: updated, error: null }
            }
            return { data: null, error: null }
          },
          then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
            if (table === 'deals' && op === 'delete') {
              return Promise.resolve().then(() => resolve({ data: h.deletedIds, error: null }))
            }
            return Promise.resolve().then(() => resolve({ data: null, error: null }))
          },
        }
        return api
      },
    },
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const api = {
        select: () => api,
        eq: () => api,
        maybeSingle: async () => {
          if (table === 'pipeline_stages') return { data: { name: h.stageName }, error: null }
          if (table === 'contacts') return { data: h.contactRow, error: null }
          return { data: null, error: null }
        },
      }
      return api
    },
  }),
}))

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: h.runAutomationsForTrigger,
}))

import { POST } from './route'
import { DELETE, PATCH } from './[id]/route'

const DEAL_ID = '11111111-1111-4111-8111-111111111111'
const STAGE_2 = '55555555-5555-4555-8555-555555555555'
const STAGE_3 = '66666666-6666-4666-8666-666666666666'

describe('/api/deals & /api/deals/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.afterCallbacks = []
    h.nextDeal = null
    h.deletedIds = [{ id: DEAL_ID }]
  })

  it('POST /api/deals creates a deal and returns 201', async () => {
    const res = await POST(
      new Request('http://localhost/api/deals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'New Enterprise Deal',
          pipeline_id: '22222222-2222-4222-8222-222222222222',
          stage_id: '33333333-3333-4333-8333-333333333333',
          contact_id: '44444444-4444-4444-8444-444444444444',
          value: 2500,
          currency: 'USD',
        }),
      }),
    )
    expect(res.status).toBe(201)
    expect((res as unknown as { body: { deal: { title: string } } }).body.deal.title).toBe(
      'New Enterprise Deal',
    )
  })

  it('PATCH /api/deals/[id] dispatches deal_stage_changed inside after() and dedupes rapid repeats', async () => {
    const req = () =>
      PATCH(
        new Request(`http://localhost/api/deals/${DEAL_ID}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stage_id: STAGE_2 }),
        }),
        { params: Promise.resolve({ id: DEAL_ID }) },
      )

    const res1 = await req()
    expect(res1.status).toBe(200)
    expect(h.afterCallbacks).toHaveLength(1)
    await h.afterCallbacks[0]()

    expect(h.runAutomationsForTrigger).toHaveBeenCalledTimes(1)
    expect(h.runAutomationsForTrigger).toHaveBeenCalledWith({
      accountId: 'acct-1',
      triggerType: 'deal_stage_changed',
      contactId: '44444444-4444-4444-8444-444444444444',
      context: {
        contact: { name: 'Leo', company: 'Beta Inc' },
        deal: {
          id: DEAL_ID,
          title: 'Annual Deal',
          value: 1200,
          currency: 'USD',
          pipeline_id: '22222222-2222-4222-8222-222222222222',
          stage_id: STAGE_2,
          from_stage_id: '33333333-3333-4333-8333-333333333333',
          stage_name: 'Negotiation',
          status: 'open',
        },
      },
    })

    // Rapid second move to the same stage within 60s should be deduped
    const res2 = await req()
    expect(res2.status).toBe(200)
    await h.afterCallbacks[1]()
    expect(h.runAutomationsForTrigger).toHaveBeenCalledTimes(1)
  })

  it('PATCH /api/deals/[id] dispatches deal_status_changed when marked won or lost', async () => {
    h.nextDeal = { ...h.prevDeal, stage_id: STAGE_3, status: 'won' }
    const res = await PATCH(
      new Request(`http://localhost/api/deals/${DEAL_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stage_id: STAGE_3, status: 'won' }),
      }),
      { params: Promise.resolve({ id: DEAL_ID }) },
    )
    expect(res.status).toBe(200)
    expect(h.afterCallbacks).toHaveLength(1)
    await h.afterCallbacks[0]()

    expect(h.runAutomationsForTrigger).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerType: 'deal_stage_changed',
      }),
    )
    expect(h.runAutomationsForTrigger).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerType: 'deal_status_changed',
        context: expect.objectContaining({
          deal: expect.objectContaining({ status: 'won' }),
        }),
      }),
    )
  })

  it('DELETE /api/deals/[id] deletes the deal', async () => {
    const res = await DELETE(
      new Request(`http://localhost/api/deals/${DEAL_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: DEAL_ID }) },
    )
    expect(res.status).toBe(200)
  })
})
