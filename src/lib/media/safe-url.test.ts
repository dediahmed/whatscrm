import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSafeMediaUrl, safeMediaHref } from './safe-url';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('safe-url', () => {
  it('permits HTTPS URLs and validated WhatsApp media proxy paths', () => {
    expect(isSafeMediaUrl('https://cdn.example.com/file.pdf')).toBe(true);
    expect(isSafeMediaUrl('/api/whatsapp/media/123456789')).toBe(true);
    expect(safeMediaHref('  https://cdn.example.com/img.png  ')).toBe(
      'https://cdn.example.com/img.png',
    );
  });

  it('rejects HTTP URLs in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isSafeMediaUrl('http://cdn.example.com/file.pdf')).toBe(false);
    expect(safeMediaHref('http://cdn.example.com/file.pdf')).toBeUndefined();
  });

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    '//evil.example/payload.js',
    '/api/whatsapp/media/../secret',
    '',
    null,
    undefined,
  ])('rejects unsafe or invalid media URL %s', (candidate) => {
    expect(isSafeMediaUrl(candidate)).toBe(false);
    expect(safeMediaHref(candidate)).toBeUndefined();
  });
});
