import { describe, expect, it } from 'vitest'
import { maskEmail, maskPhone, truncateText } from './pii'

describe('maskPhone', () => {
  it('masks all digits except last four', () => {
    expect(maskPhone('+1 (555) 123-4567')).toBe('***4567')
    expect(maskPhone('21655123456')).toBe('***3456')
  })

  it('handles short, empty, or null values safely', () => {
    expect(maskPhone('123')).toBe('***')
    expect(maskPhone('')).toBe('')
    expect(maskPhone(null)).toBe('')
    expect(maskPhone(undefined)).toBe('')
  })
})

describe('maskEmail', () => {
  it('redacts local part keeping initial and domain', () => {
    expect(maskEmail('alice@example.com')).toBe('a***@example.com')
    expect(maskEmail('  bob.smith@company.io ')).toBe('b***@company.io')
  })

  it('handles malformed or empty addresses safely', () => {
    expect(maskEmail('not-an-email')).toBe('***')
    expect(maskEmail('')).toBe('')
    expect(maskEmail(null)).toBe('')
  })
})

describe('truncateText', () => {
  it('trims and clips long strings with ellipsis', () => {
    expect(truncateText('  hello world  ', 20)).toBe('hello world')
    expect(truncateText('abcdefghij', 6)).toBe('abcde…')
    expect(truncateText(undefined, 10)).toBe('')
  })
})
