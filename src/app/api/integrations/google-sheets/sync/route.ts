import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { canEditSettings } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  ensureValidGoogleAccessToken,
  fetchSheetValues,
  type GoogleSheetsIntegrationRow,
} from "@/lib/integrations/google-sheets-client";
import { syncGoogleSheetContactsAndOrders } from "@/lib/integrations/google-sheets-sync";
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from "@/lib/rate-limit";

export async function POST() {
  try {
    const ctx = await requireRole("agent");

    const limit = checkRateLimit(
      `account:googleSheetsSync:${ctx.accountId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const db = supabaseAdmin();
    const { data: row, error } = await db
      .from("google_sheets_integrations")
      .select("*")
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    if (error || !row) {
      return NextResponse.json(
        { error: "Google Sheets is not connected yet." },
        { status: 400 },
      );
    }

    const integration = row as GoogleSheetsIntegrationRow;
    if (!integration.spreadsheet_id || !integration.sheet_name) {
      return NextResponse.json(
        { error: "Select a spreadsheet and sheet tab before syncing." },
        { status: 400 },
      );
    }

    try {
      const accessToken = await ensureValidGoogleAccessToken(db, integration);
      const values = await fetchSheetValues(
        accessToken,
        integration.spreadsheet_id,
        integration.sheet_name,
      );

      const { data: accountRow } = await db
        .from("accounts")
        .select("default_currency")
        .eq("id", ctx.accountId)
        .maybeSingle();

      const summary = await syncGoogleSheetContactsAndOrders(db, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        values,
        pipelineId: integration.pipeline_id,
        defaultCurrency: accountRow?.default_currency || "USD",
        canCreateTags: canEditSettings(ctx.role),
      });

      const status = summary.invalidRows > 0 ? "partial" : "success";
      await db
        .from("google_sheets_integrations")
        .update({
          last_synced_at: summary.syncedAt,
          last_sync_status: status,
          last_sync_error: null,
          last_sync_summary: summary,
          updated_at: summary.syncedAt,
        })
        .eq("id", integration.id);

      return NextResponse.json({ summary });
    } catch (syncErr) {
      console.error("[POST /api/integrations/google-sheets/sync]", syncErr);
      const safeMessage =
        syncErr instanceof Error &&
        /missing required|google authorization expired|pipeline/i.test(syncErr.message)
          ? syncErr.message
          : "Google Sheets sync failed";
      await db
        .from("google_sheets_integrations")
        .update({
          last_sync_status: "error",
          last_sync_error: safeMessage,
          updated_at: new Date().toISOString(),
        })
        .eq("id", integration.id);

      return NextResponse.json({ error: safeMessage }, { status: 400 });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
