const SAFE_PROXY_MEDIA_RE = /^\/api\/whatsapp\/media\/[A-Za-z0-9_-]{1,64}$/

/**
 * Allowlist for media URLs persisted in flow configs, outbound messages,
 * and rendered inside `<a href>` / download links.
 * Permits only HTTPS URLs (plus HTTP outside production for local dev) or
 * validated `/api/whatsapp/media/<id>` proxy paths.
 */
export function isSafeMediaUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  if (SAFE_PROXY_MEDIA_RE.test(trimmed)) return true
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol === 'http:' && process.env.NODE_ENV !== 'production') {
    return true
  }
  return false
}

export function safeMediaHref(rawUrl: unknown): string | undefined {
  return isSafeMediaUrl(rawUrl) ? rawUrl.trim() : undefined
}
