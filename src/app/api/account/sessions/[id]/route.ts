import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getCurrentSessionId } from "@/lib/auth/sessions";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from "@/lib/rate-limit";

const t = getT("Api");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await getCurrentAccount();

    const limit = checkRateLimit(
      `account:sessionRevoke:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json(
        { error: t("account.sessions.invalidId") },
        { status: 400 },
      );
    }

    const currentSessionId = await getCurrentSessionId(
      ctx.supabase as unknown as Parameters<typeof getCurrentSessionId>[0],
    );

    const { data, error } = await supabaseAdmin().rpc("revoke_user_session", {
      p_user_id: ctx.userId,
      p_session_id: id,
    });

    if (error) {
      console.error("[DELETE /api/account/sessions/[id]] rpc error:", error);
      return NextResponse.json(
        { error: t("account.sessions.revokeFailed") },
        { status: 500 },
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: t("account.sessions.notFound") },
        { status: 404 },
      );
    }

    return NextResponse.json({
      success: true,
      revokedCurrent: Boolean(currentSessionId && currentSessionId === id),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
