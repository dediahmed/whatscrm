import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  getCurrentSessionId,
  parseUserAgent,
  type EnrichedSession,
  type UserSessionRecord,
} from "@/lib/auth/sessions";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from "@/lib/rate-limit";

const t = getT("Api");

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    const limit = checkRateLimit(`sessions:list:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const currentSessionId = await getCurrentSessionId(
      ctx.supabase as unknown as Parameters<typeof getCurrentSessionId>[0],
    );

    const { data, error } = await supabaseAdmin().rpc("list_user_sessions", {
      p_user_id: ctx.userId,
    });

    if (error) {
      console.error("[GET /api/account/sessions] rpc error:", error);
      return NextResponse.json(
        { error: t("account.sessions.loadFailed") },
        { status: 500 },
      );
    }

    const rows = (Array.isArray(data) ? data : []) as UserSessionRecord[];
    const sessions: EnrichedSession[] = rows.map((row) => ({
      ...row,
      device: parseUserAgent(row.user_agent),
      isCurrent: Boolean(currentSessionId && row.id === currentSessionId),
      lastActiveAt: row.refreshed_at || row.updated_at || row.created_at,
    }));

    return NextResponse.json({ sessions, currentSessionId });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const ctx = await getCurrentAccount();

    const limit = checkRateLimit(
      `account:sessionsRevokeOthers:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const currentSessionId = await getCurrentSessionId(
      ctx.supabase as unknown as Parameters<typeof getCurrentSessionId>[0],
    );
    if (!currentSessionId) {
      return NextResponse.json(
        { error: t("account.sessions.currentUnknown") },
        { status: 400 },
      );
    }

    const { data, error } = await supabaseAdmin().rpc(
      "revoke_other_user_sessions",
      {
        p_user_id: ctx.userId,
        p_current_session_id: currentSessionId,
      },
    );

    if (error) {
      console.error("[DELETE /api/account/sessions] rpc error:", error);
      return NextResponse.json(
        { error: t("account.sessions.revokeFailed") },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      revokedCount: typeof data === "number" ? data : 0,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
