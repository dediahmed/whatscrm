import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  exchangeGoogleCode,
  fetchGoogleUserEmail,
  getGoogleRedirectUri,
} from "@/lib/integrations/google-sheets-client";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { GOOGLE_OAUTH_STATE_AAD, OAUTH_STATE_COOKIE } from "../auth/route";

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const MAX_STATE_AGE_MS = 15 * 60 * 1000;

function redirectWithStatus(request: NextRequest, query: string) {
  const response = NextResponse.redirect(
    new URL(`/contacts?${query}`, request.url),
  );
  response.cookies.delete({
    name: OAUTH_STATE_COOKIE,
    path: "/api/integrations/google-sheets",
  });
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`admin:gsCallback:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const { searchParams } = new URL(request.url);

    const oauthErr = searchParams.get("error");
    if (oauthErr) {
      return redirectWithStatus(
        request,
        `sheets_error=${encodeURIComponent(oauthErr)}`,
      );
    }

    const code = searchParams.get("code")?.trim();
    const rawState = searchParams.get("state")?.trim();
    const cookieNonce = request.cookies.get(OAUTH_STATE_COOKIE)?.value;

    if (!code || !rawState || !cookieNonce) {
      return redirectWithStatus(request, "sheets_error=invalid_state");
    }

    let parsedState: {
      nonce?: string;
      userId?: string;
      accountId?: string;
      iat?: number;
    };
    try {
      parsedState = JSON.parse(
        decrypt(rawState, { aad: GOOGLE_OAUTH_STATE_AAD, allowLegacy: false }),
      ) as typeof parsedState;
    } catch {
      return redirectWithStatus(request, "sheets_error=invalid_state");
    }

    const stateAgeMs =
      typeof parsedState.iat === "number" ? Date.now() - parsedState.iat : -1;
    if (
      !parsedState.nonce ||
      !timingSafeStringEqual(parsedState.nonce, cookieNonce) ||
      parsedState.userId !== ctx.userId ||
      parsedState.accountId !== ctx.accountId ||
      !Number.isFinite(stateAgeMs) ||
      stateAgeMs < 0 ||
      stateAgeMs > MAX_STATE_AGE_MS
    ) {
      return redirectWithStatus(request, "sheets_error=invalid_state");
    }

    const redirectUri = getGoogleRedirectUri(request);
    const tokens = await exchangeGoogleCode({ code, redirectUri });
    const googleEmail = await fetchGoogleUserEmail(tokens.access_token);

    const db = supabaseAdmin();
    const { data: existing } = await db
      .from("google_sheets_integrations")
      .select("google_email, refresh_token_encrypted")
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    const sameGoogleAccount =
      Boolean(googleEmail) && existing?.google_email === googleEmail;
    const refreshTokenEncrypted = tokens.refresh_token
      ? encrypt(tokens.refresh_token)
      : sameGoogleAccount
        ? existing?.refresh_token_encrypted ?? null
        : null;

    if (!refreshTokenEncrypted) {
      return redirectWithStatus(request, "sheets_error=missing_refresh_token");
    }

    const { error: upsertErr } = await db
      .from("google_sheets_integrations")
      .upsert(
        {
          account_id: ctx.accountId,
          connected_by: ctx.userId,
          google_email: googleEmail,
          access_token_encrypted: encrypt(tokens.access_token),
          refresh_token_encrypted: refreshTokenEncrypted,
          token_expires_at: new Date(
            Date.now() + tokens.expires_in * 1000,
          ).toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "account_id" },
      );

    if (upsertErr) {
      console.error("[GET /api/integrations/google-sheets/callback]", upsertErr);
      return redirectWithStatus(request, "sheets_error=save_failed");
    }

    return redirectWithStatus(request, "sheets=connected");
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "UnauthorizedError" || err.name === "ForbiddenError")
    ) {
      return toErrorResponse(err);
    }
    console.error("[GET /api/integrations/google-sheets/callback]", err);
    return redirectWithStatus(request, "sheets_error=oauth_failed");
  }
}
