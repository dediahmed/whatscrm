function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Picks only the requested top-level keys or dotted nested namespace paths
 * (e.g. `'Settings.roles'`) from a full next-intl messages object without
 * mutating the input object.
 */
export function pickMessages(
  messages: Record<string, unknown>,
  paths: readonly string[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const rawPath of paths) {
    if (!rawPath) continue;
    const segments = rawPath.split('.').filter(Boolean);
    if (segments.length === 0) continue;

    let cursor: unknown = messages;
    for (const seg of segments) {
      if (!isRecord(cursor) || !Object.prototype.hasOwnProperty.call(cursor, seg)) {
        cursor = undefined;
        break;
      }
      cursor = cursor[seg];
    }

    if (cursor === undefined) continue;

    let target: Record<string, unknown> = result;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]!;
      const existing = target[seg];
      if (!isRecord(existing)) {
        target[seg] = {};
      }
      target = target[seg] as Record<string, unknown>;
    }

    const leaf = segments[segments.length - 1]!;
    target[leaf] = cursor;
  }

  return result;
}
