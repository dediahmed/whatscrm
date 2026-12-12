import { describe, expect, it } from 'vitest'
import { DEFAULT_SESSION_TITLE, deriveSessionTitle } from './playground-sessions'

describe('deriveSessionTitle', () => {
  it('collapses whitespace and newlines into a clean single-line title', () => {
    expect(deriveSessionTitle('  Hello\n\nworld   from WhatsApp  ')).toBe(
      'Hello world from WhatsApp',
    )
  })

  it('truncates long messages with an ellipsis at 72 chars', () => {
    const long = 'a'.repeat(100)
    const title = deriveSessionTitle(long)
    expect(title.length).toBe(72)
    expect(title.endsWith('…')).toBe(true)
  })

  it('falls back to default title on blank input', () => {
    expect(deriveSessionTitle('   \n\t ')).toBe(DEFAULT_SESSION_TITLE)
  })
})
