import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  ensureValidGoogleAccessToken,
  fetchSpreadsheetMeta,
  listGoogleSpreadsheets,
  type GoogleSheetsIntegrationRow,
} from "@/lib/integrations/google-sheets-client";
import { extractSpreadsheetId } from "@/lib/integrations/google-sheets-parser";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`admin:gsList:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const db = supabaseAdmin();

    const { data: integration, error } = await db
      .from("google_sheets_integrations")
      .select("*")
      .eq("account_id", ctx.accountId)
      .maybeSingle();

    if (error || !integration) {
      return NextResponse.json(
        { error: "Google account is not connected" },
        { status: 400 },
      );
    }

    const accessToken = await ensureValidGoogleAccessToken(
      db,
      integration as GoogleSheetsIntegrationRow,
    );

    const { searchParams } = new URL(request.url);
    const rawId = searchParams.get("spreadsheetId")?.trim();
    if (rawId) {
      const spreadsheetId = extractSpreadsheetId(rawId);
      if (!spreadsheetId) {
        return NextResponse.json(
          { error: "Invalid Google Spreadsheet URL or ID" },
          { status: 400 },
        );
      }
      const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
      return NextResponse.json({ meta });
    }

    const spreadsheets = await listGoogleSpreadsheets(accessToken);
    return NextResponse.json({ spreadsheets });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "UnauthorizedError" || err.name === "ForbiddenError")
    ) {
      return toErrorResponse(err);
    }
    console.error("[GET /api/integrations/google-sheets/spreadsheets]", err);
    return NextResponse.json(
      { error: "Failed to load Google Sheets" },
      { status: 500 },
    );
  }
}
