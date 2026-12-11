import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  getGoogleRedirectUri,
  isGoogleOAuthConfigured,
} from "@/lib/integrations/google-sheets-client";

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();

    const { data, error } = await supabaseAdmin()
      .from("google_sheets_integrations")
      .select(
        "google_email, refresh_token_encrypted, access_token_encrypted, spreadsheet_id, spreadsheet_name, sheet_name, pipeline_id, last_synced_at, last_sync_status, last_sync_error, last_sync_summary",
      )
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    if (error) {
      console.error("[GET /api/integrations/google-sheets/status]", error);
      return NextResponse.json(
        { error: "Failed to load Google Sheets integration status" },
        { status: 500 },
      );
    }

    const connected = Boolean(
      data?.refresh_token_encrypted || data?.access_token_encrypted,
    );

    return NextResponse.json({
      oauthConfigured: isGoogleOAuthConfigured(),
      redirectUri: getGoogleRedirectUri(request),
      connected,
      googleEmail: data?.google_email ?? null,
      spreadsheetId: data?.spreadsheet_id ?? null,
      spreadsheetName: data?.spreadsheet_name ?? null,
      sheetName: data?.sheet_name ?? null,
      pipelineId: data?.pipeline_id ?? null,
      lastSyncedAt: data?.last_synced_at ?? null,
      lastSyncStatus: data?.last_sync_status ?? null,
      lastSyncError: data?.last_sync_error ?? null,
      lastSyncSummary: data?.last_sync_summary ?? null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
