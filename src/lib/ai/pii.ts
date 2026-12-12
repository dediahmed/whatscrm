/**
 * PII masking helpers for Workspace Brain tool responses so raw customer
 * phone numbers and email addresses are redacted before entering LLM prompts.
 */

export function maskPhone(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '')
  if (digits.length < 4) return digits ? '***' : ''
  return `***${digits.slice(-4)}`
}

export function maskEmail(email: string | null | undefined): string {
  const trimmed = (email ?? '').trim()
  if (!trimmed) return ''
  const at = trimmed.indexOf('@')
  if (at <= 0) return '***'
  const domain = trimmed.slice(at + 1)
  return `${trimmed[0]}***@${domain}`
}

export function truncateText(text: string | null | undefined, max: number): string {
  const value = (text ?? '').trim()
  if (!value) return ''
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}
