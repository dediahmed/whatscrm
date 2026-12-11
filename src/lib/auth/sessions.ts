export type DeviceType = "desktop" | "mobile" | "tablet" | "unknown";

export interface ParsedDeviceInfo {
  browser: string;
  os: string;
  deviceType: DeviceType;
}

export interface UserSessionRecord {
  id: string;
  created_at: string;
  updated_at: string | null;
  refreshed_at: string | null;
  user_agent: string | null;
  ip: string | null;
  aal: string | null;
  factor_id: string | null;
  not_after: string | null;
}

export interface EnrichedSession extends UserSessionRecord {
  device: ParsedDeviceInfo;
  isCurrent: boolean;
  lastActiveAt: string;
}

/**
 * Parse a browser User-Agent string into a concise OS, browser, and device category
 * for display in Login & Security without external dependencies.
 */
export function parseUserAgent(
  userAgent: string | null | undefined,
): ParsedDeviceInfo {
  const ua = userAgent?.trim() ?? "";
  if (!ua) {
    return { browser: "Unknown browser", os: "Unknown OS", deviceType: "unknown" };
  }

  let os = "Unknown OS";
  let deviceType: DeviceType = "desktop";

  if (/iPad/i.test(ua)) {
    os = "iPadOS";
    deviceType = "tablet";
  } else if (/iPhone|iPod/i.test(ua)) {
    os = "iOS";
    deviceType = "mobile";
  } else if (/Android/i.test(ua)) {
    os = "Android";
    deviceType = /Mobile/i.test(ua) ? "mobile" : "tablet";
  } else if (/Windows NT/i.test(ua)) {
    os = "Windows";
  } else if (/CrOS/i.test(ua)) {
    os = "ChromeOS";
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = "macOS";
  } else if (/Linux/i.test(ua)) {
    os = "Linux";
  } else {
    deviceType = "unknown";
  }

  let browser = "Unknown browser";
  if (/Edg\//i.test(ua) || /EdgiOS\//i.test(ua) || /EdgA\//i.test(ua)) {
    browser = "Edge";
  } else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) {
    browser = "Opera";
  } else if (/SamsungBrowser\//i.test(ua)) {
    browser = "Samsung Internet";
  } else if (/Firefox\//i.test(ua) || /FxiOS\//i.test(ua)) {
    browser = "Firefox";
  } else if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) {
    browser = "Chrome";
  } else if (/Safari\//i.test(ua)) {
    browser = "Safari";
  } else if (/curl\//i.test(ua)) {
    browser = "curl";
    deviceType = "unknown";
  }

  return { browser, os, deviceType };
}

export interface JwtClaimsSubset {
  session_id?: string;
  aal?: string;
  sub?: string;
}

/**
 * Decode JWT payload claims without verifying signature (for non-security UI/matching
 * use after Supabase auth verification has already succeeded).
 */
export function decodeJwtClaims(
  token: string | null | undefined,
): JwtClaimsSubset | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    let jsonStr: string;
    if (typeof atob === "function") {
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      jsonStr = new TextDecoder().decode(bytes);
    } else {
      jsonStr = Buffer.from(padded, "base64").toString("utf8");
    }
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    return {
      session_id:
        typeof parsed.session_id === "string" ? parsed.session_id : undefined,
      aal: typeof parsed.aal === "string" ? parsed.aal : undefined,
      sub: typeof parsed.sub === "string" ? parsed.sub : undefined,
    };
  } catch {
    return null;
  }
}

export async function getCurrentSessionId(supabase: {
  auth: {
    getClaims?: () => Promise<{
      data?: { claims?: Record<string, unknown> } | null;
      error?: unknown;
    }>;
    getSession: () => Promise<{
      data?: { session?: { access_token?: string } | null } | null;
      error?: unknown;
    }>;
  };
}): Promise<string | null> {
  if (supabase.auth.getClaims) {
    try {
      const { data } = await supabase.auth.getClaims();
      const sid = data?.claims?.session_id;
      if (typeof sid === "string" && sid.length > 0) return sid;
    } catch {
      // Fallback below
    }
  }
  try {
    const { data } = await supabase.auth.getSession();
    const claims = decodeJwtClaims(data?.session?.access_token);
    return claims?.session_id ?? null;
  } catch {
    return null;
  }
}
