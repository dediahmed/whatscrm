import crypto from "crypto";
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  buildGoogleAuthUrl,
  getGoogleRedirectUri,
  isGoogleOAuthConfigured,
} from "@/lib/integrations/google-sheets-client";
import { encrypt } from "@/lib/whatsapp/encryption";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";

export const OAUTH_STATE_COOKIE = "wacrm_gs_oauth_state";
export const GOOGLE_OAUTH_STATE_AAD = "google-sheets-oauth-state";

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`admin:gsAuth:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    if (!isGoogleOAuthConfigured()) {
      return NextResponse.redirect(
        new URL("/contacts?sheets_error=oauth_not_configured", request.url),
      );
    }

    const nonce = crypto.randomBytes(24).toString("hex");
    const encryptedState = encrypt(
      JSON.stringify({
        nonce,
        userId: ctx.userId,
        accountId: ctx.accountId,
        iat: Date.now(),
      }),
      GOOGLE_OAUTH_STATE_AAD,
    );

    const redirectUri = getGoogleRedirectUri(request);
    const authUrl = buildGoogleAuthUrl({
      redirectUri,
      state: encryptedState,
    });

    const response = NextResponse.redirect(authUrl);
    response.cookies.set(OAUTH_STATE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/integrations/google-sheets",
      maxAge: 600,
    });
    return response;
  } catch (err) {
    return toErrorResponse(err);
  }
}
