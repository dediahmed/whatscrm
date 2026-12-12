import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  parseBrainToolCalls,
  parseProposedActions,
  requiredRoleForWriteTool,
  stripBrainProtocolTags,
} from './brain-tools'
import { resolvePlaygroundAttachments } from './playground-attachments'

describe('brain-tools XML parsing & sanitization', () => {
  it('parses bounded valid read-only tool calls and ignores unknown/malformed ones', () => {
    const raw = [
      '<tool_call>{"tool":"get_workspace_overview","args":{}}</tool_call>',
      '<tool_call>{"tool":"drop_database","args":{}}</tool_call>',
      '<tool_call>{bad json</tool_call>',
      '<tool_call>{"tool":"search_contacts","args":{"query":"Alice"}}</tool_call>',
    ].join('\n')

    expect(parseBrainToolCalls(raw)).toEqual([
      { tool: 'get_workspace_overview', args: {} },
      { tool: 'search_contacts', args: { query: 'Alice' } },
    ])
  })

  it('parses write proposals with sanitized args and assigns strict RBAC roles', () => {
    const raw = `
      Here is my suggestion:
      <propose_action>{"tool":"create_template_draft","args":{"name":"Order Follow-Up!","category":"Utility","language":"en_US","body_text":"Hi {{1}}, your order shipped."}}</propose_action>
      <propose_action>{"tool":"create_quick_reply","args":{"title":"Refund info","content_text":"Refunds process in 3 days."}}</propose_action>
    `
    const actions = parseProposedActions(raw)
    expect(actions).toHaveLength(2)
    expect(actions[0]).toMatchObject({
      tool: 'create_template_draft',
      requiredRole: 'admin',
      args: {
        name: 'order_follow_up',
        category: 'Utility',
        language: 'en_US',
        body_text: 'Hi {{1}}, your order shipped.',
      },
    })
    expect(actions[1]).toMatchObject({
      tool: 'create_quick_reply',
      requiredRole: 'agent',
    })
    expect(requiredRoleForWriteTool('create_knowledge_doc')).toBe('admin')
    expect(requiredRoleForWriteTool('create_deal')).toBe('agent')
  })

  it('strips protocol XML tags cleanly from user-facing reply text', () => {
    const raw =
      'Hello!\n<tool_call>{"tool":"list_templates","args":{}}</tool_call>\n\n\n<propose_action>{"tool":"create_quick_reply","args":{}}</propose_action>\nDone.'
    expect(stripBrainProtocolTags(raw)).toBe('Hello!\n\nDone.')
  })
})

describe('resolvePlaygroundAttachments', () => {
  const emptyDb = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient

  it('validates allowed image/pdf/audio/text attachments and strips raw payloads from stored metadata', async () => {
    const pngBase64 = Buffer.from('fake-png-bytes').toString('base64')
    const res = await resolvePlaygroundAttachments(emptyDb, '00000000-0000-4000-8000-000000000001', [
      { kind: 'image', name: 'chart.png', mimeType: 'image/png', base64: pngBase64 },
      { kind: 'text', name: 'leads.csv', mimeType: 'text/csv', textContent: 'name,status\nAcme,won' },
    ])

    expect(res.error).toBeNull()
    expect(res.attachments).toHaveLength(2)
    expect(res.stored).toEqual([
      { kind: 'image', name: 'chart.png', mimeType: 'image/png', sizeBytes: 14 },
      { kind: 'text', name: 'leads.csv', mimeType: 'text/csv', sizeBytes: 20 },
    ])
  })

  it('rejects > 4 attachments and oversized files', async () => {
    const tiny = Buffer.from('a').toString('base64')
    const tooMany = Array.from({ length: 5 }, (_, i) => ({
      kind: 'image',
      name: `${i}.png`,
      mimeType: 'image/png',
      base64: tiny,
    }))
    const resCount = await resolvePlaygroundAttachments(emptyDb, 'acct-1', tooMany)
    expect(resCount.error).toMatch(/4 attachments/i)

    const hugeBase64 = 'A'.repeat(7_200_000) // ~5.4 MB decoded
    const resSize = await resolvePlaygroundAttachments(emptyDb, 'acct-1', [
      { kind: 'pdf', name: 'big.pdf', mimeType: 'application/pdf', base64: hugeBase64 },
    ])
    expect(resSize.error).toMatch(/5 MB/i)
  })
})
