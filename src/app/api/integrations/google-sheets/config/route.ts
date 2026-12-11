import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  ensureValidGoogleAccessToken,
  fetchSpreadsheetMeta,
  revokeGoogleToken,
  type GoogleSheetsIntegrationRow,
} from "@/lib/integrations/google-sheets-client";
import { extractSpreadsheetId } from "@/lib/integrations/google-sheets-parser";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`admin:gsConfig:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => ({}))) as {
      spreadsheetInput?: string;
      sheetName?: string;
      pipelineId?: string | null;
    };

    const spreadsheetId = extractSpreadsheetId(body.spreadsheetInput ?? "");
    if (!spreadsheetId) {
      return NextResponse.json(
        { error: "Please enter a valid Google Spreadsheet URL or ID." },
        { status: 400 },
      );
    }

    const db = supabaseAdmin();
    const { data: integration, error } = await db
      .from("google_sheets_integrations")
      .select("*")
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    if (error || !integration) {
      return NextResponse.json(
        { error: "Connect your Google account first." },
        { status: 400 },
      );
    }

    const accessToken = await ensureValidGoogleAccessToken(
      db,
      integration as GoogleSheetsIntegrationRow,
    );
    const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
    const availableTabs = meta.sheets.map((s) => s.title);
    const requestedTab = body.sheetName?.trim();
    const chosenTab =
      requestedTab && availableTabs.includes(requestedTab)
        ? requestedTab
        : availableTabs[0] ?? "Sheet1";

    let validPipelineId: string | null = null;
    if (body.pipelineId) {
      const { data: ownedPipeline } = await db
        .from("pipelines")
        .select("id")
        .eq("id", body.pipelineId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (ownedPipeline) validPipelineId = ownedPipeline.id;
    }

    const { error: updErr } = await db
      .from("google_sheets_integrations")
      .update({
        spreadsheet_id: meta.spreadsheetId,
        spreadsheet_name: meta.title,
        sheet_name: chosenTab,
        pipeline_id: validPipelineId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", integration.id);

    if (updErr) {
      console.error("[PATCH /api/integrations/google-sheets/config]", updErr);
      return NextResponse.json(
        { error: "Failed to save Google Sheets configuration" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      spreadsheetId: meta.spreadsheetId,
      spreadsheetName: meta.title,
      sheetName: chosenTab,
      pipelineId: validPipelineId,
      sheets: meta.sheets,
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "UnauthorizedError" || err.name === "ForbiddenError")
    ) {
      return toErrorResponse(err);
    }
    console.error("[PATCH /api/integrations/google-sheets/config] unexpected:", err);
    return NextResponse.json(
      { error: "Failed to save Google Sheets configuration" },
      { status: 400 },
    );
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`admin:gsDisconnect:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const db = supabaseAdmin();
    const { data: existing } = await db
      .from("google_sheets_integrations")
      .select("refresh_token_encrypted, access_token_encrypted")
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    const { error } = await db
      .from("google_sheets_integrations")
      .delete()
      .eq("account_id", ctx.accountId);

    if (error) {
      console.error("[DELETE /api/integrations/google-sheets/config]", error);
      return NextResponse.json(
        { error: "Failed to disconnect Google Sheets" },
        { status: 500 },
      );
    }

    const tokenCipher =
      existing?.refresh_token_encrypted ?? existing?.access_token_encrypted;
    if (tokenCipher) {
      try {
        await revokeGoogleToken(decrypt(tokenCipher));
      } catch {
        // Ignore undecryptable tokens when disconnecting.
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
