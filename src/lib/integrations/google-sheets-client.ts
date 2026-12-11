import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";

export const GOOGLE_SHEETS_CALLBACK_PATH =
  "/api/integrations/google-sheets/callback";

export const GOOGLE_SHEETS_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
].join(" ");

export interface GoogleSheetsIntegrationRow {
  id: string;
  account_id: string;
  connected_by: string | null;
  google_email: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at: string | null;
  spreadsheet_id: string | null;
  spreadsheet_name: string | null;
  sheet_name: string | null;
  pipeline_id: string | null;
  last_synced_at: string | null;
  last_sync_status: "success" | "partial" | "error" | null;
  last_sync_error: string | null;
  last_sync_summary: Record<string, unknown> | null;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim(),
  );
}

function getGoogleClientCredentials(): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.",
    );
  }
  return { clientId, clientSecret };
}

const GOOGLE_API_TIMEOUT_MS = 15_000;
const SAFE_HOST_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

export function getGoogleRedirectUri(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      return `${new URL(configured).origin}${GOOGLE_SHEETS_CALLBACK_PATH}`;
    } catch {
      // Fallback to request origin
    }
  }
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const rawProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    ?.toLowerCase();
  const forwardedProto = rawProto === "http" ? "http" : "https";
  if (forwardedHost && SAFE_HOST_RE.test(forwardedHost)) {
    return `${forwardedProto}://${forwardedHost}${GOOGLE_SHEETS_CALLBACK_PATH}`;
  }
  const host = request.headers.get("host")?.trim();
  if (host && SAFE_HOST_RE.test(host)) {
    const proto = host.startsWith("localhost") ? "http" : "https";
    return `${proto}://${host}${GOOGLE_SHEETS_CALLBACK_PATH}`;
  }
  return `${new URL(request.url).origin}${GOOGLE_SHEETS_CALLBACK_PATH}`;
}

export function buildGoogleAuthUrl(opts: {
  redirectUri: string;
  state: string;
}): string {
  const { clientId } = getGoogleClientCredentials();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SHEETS_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

export async function exchangeGoogleCode(opts: {
  code: string;
  redirectUri: string;
}): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}> {
  const { clientId, clientSecret } = getGoogleClientCredentials();
  const body = new URLSearchParams({
    code: opts.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: opts.redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description || json.error || `Google OAuth token exchange failed (${res.status})`,
    );
  }
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_in: json.expires_in ?? 3600,
  };
}

export async function refreshGoogleAccessToken(refreshToken: string): Promise<{
  access_token: string;
  expires_in: number;
}> {
  const { clientId, clientSecret } = getGoogleClientCredentials();
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description ||
        json.error ||
        `Google token refresh failed (${res.status})`,
    );
  }
  return {
    access_token: json.access_token,
    expires_in: json.expires_in ?? 3600,
  };
}

export async function ensureValidGoogleAccessToken(
  db: SupabaseClient,
  integration: GoogleSheetsIntegrationRow,
): Promise<string> {
  const expiresAt = integration.token_expires_at
    ? new Date(integration.token_expires_at).getTime()
    : 0;
  const isFresh =
    Boolean(integration.access_token_encrypted) &&
    expiresAt > Date.now() + 60_000;

  if (isFresh && integration.access_token_encrypted) {
    return decrypt(integration.access_token_encrypted);
  }

  if (!integration.refresh_token_encrypted) {
    throw new Error(
      "Google authorization expired. Please reconnect your Google account.",
    );
  }

  const refreshToken = decrypt(integration.refresh_token_encrypted);
  const refreshed = await refreshGoogleAccessToken(refreshToken);
  const nextExpiry = new Date(
    Date.now() + refreshed.expires_in * 1000,
  ).toISOString();

  await db
    .from("google_sheets_integrations")
    .update({
      access_token_encrypted: encrypt(refreshed.access_token),
      token_expires_at: nextExpiry,
      updated_at: new Date().toISOString(),
    })
    .eq("id", integration.id);

  return refreshed.access_token;
}

export async function fetchGoogleUserEmail(
  accessToken: string,
): Promise<string | null> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { email?: string };
  return typeof json.email === "string" ? json.email : null;
}

export interface GoogleSpreadsheetListItem {
  id: string;
  name: string;
  modifiedTime?: string;
}

export async function listGoogleSpreadsheets(
  accessToken: string,
): Promise<GoogleSpreadsheetListItem[]> {
  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set(
    "q",
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
  );
  url.searchParams.set("orderBy", "modifiedTime desc");
  url.searchParams.set("pageSize", "50");
  url.searchParams.set("fields", "files(id,name,modifiedTime)");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as {
    files?: GoogleSpreadsheetListItem[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(
      json.error?.message || `Failed to list spreadsheets (${res.status})`,
    );
  }
  return Array.isArray(json.files) ? json.files : [];
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  sheets: { sheetId: number; title: string; index: number }[];
}

export async function fetchSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string,
): Promise<SpreadsheetMeta> {
  const url = new URL(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`,
  );
  url.searchParams.set(
    "fields",
    "spreadsheetId,properties.title,sheets.properties(sheetId,title,index)",
  );

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as {
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: { properties?: { sheetId?: number; title?: string; index?: number } }[];
    error?: { message?: string };
  };
  if (!res.ok || !json.spreadsheetId) {
    throw new Error(
      json.error?.message || `Could not access spreadsheet (${res.status})`,
    );
  }

  return {
    spreadsheetId: json.spreadsheetId,
    title: json.properties?.title || "Untitled spreadsheet",
    sheets: (json.sheets ?? [])
      .map((s, idx) => ({
        sheetId: s.properties?.sheetId ?? idx,
        title: s.properties?.title || `Sheet${idx + 1}`,
        index: s.properties?.index ?? idx,
      }))
      .sort((a, b) => a.index - b.index),
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    });
  } catch {
    // Best-effort revocation when disconnecting.
  }
}

export async function fetchSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
): Promise<unknown[][]> {
  const escapedTab = `'${sheetName.replace(/'/g, "''")}'!A1:Z2000`;
  const url = new URL(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(escapedTab)}`,
  );
  url.searchParams.set("valueRenderOption", "FORMATTED_VALUE");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as {
    values?: unknown[][];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(
      json.error?.message || `Could not read sheet values (${res.status})`,
    );
  }
  return Array.isArray(json.values) ? json.values : [];
}
