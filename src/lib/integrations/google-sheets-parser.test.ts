import { describe, expect, it } from "vitest";
import {
  buildGoogleSheetsExampleCsv,
  extractSpreadsheetId,
  GOOGLE_SHEETS_EXAMPLE_HEADERS,
  normalizeOrderStatus,
  normalizeSheetHeader,
  parseGoogleSheetValues,
  parseOrderAmount,
  parseOrderDate,
} from "./google-sheets-parser";

describe("extractSpreadsheetId", () => {
  it("extracts spreadsheet ID from a full Google Sheets URL", () => {
    expect(
      extractSpreadsheetId(
        "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0",
      ),
    ).toBe("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms");
  });

  it("accepts a raw spreadsheet ID and rejects invalid values", () => {
    expect(extractSpreadsheetId("1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms")).toBe(
      "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
    );
    expect(extractSpreadsheetId("not-a-valid-sheet")).toBeNull();
    expect(extractSpreadsheetId("")).toBeNull();
  });
});

describe("header & field normalization", () => {
  it("normalizes canonical and alias column names case-insensitively", () => {
    expect(normalizeSheetHeader("Phone")).toBe("phone");
    expect(normalizeSheetHeader("WhatsApp Number")).toBe("phone");
    expect(normalizeSheetHeader("Order ID")).toBe("order_id");
    expect(normalizeSheetHeader("Total")).toBe("order_amount");
    expect(normalizeSheetHeader("Status")).toBe("order_status");
    expect(normalizeSheetHeader("unknown_col")).toBeNull();
  });

  it("parses currency amounts safely", () => {
    expect(parseOrderAmount("$1,249.50")).toBe(1249.5);
    expect(parseOrderAmount("149,95")).toBe(149.95);
    expect(parseOrderAmount(99)).toBe(99);
    expect(parseOrderAmount("")).toBe(0);
  });

  it("maps order statuses onto open/won/lost CRM DealStatus", () => {
    expect(normalizeOrderStatus("paid")).toBe("won");
    expect(normalizeOrderStatus("Delivered")).toBe("won");
    expect(normalizeOrderStatus("cancelled")).toBe("lost");
    expect(normalizeOrderStatus("refunded")).toBe("lost");
    expect(normalizeOrderStatus("pending")).toBe("open");
    expect(normalizeOrderStatus("")).toBe("open");
  });

  it("parses ISO and readable dates into YYYY-MM-DD", () => {
    expect(parseOrderDate("2026-12-11")).toBe("2026-12-11");
    expect(parseOrderDate("2026-12-11T10:15:00Z")).toBe("2026-12-11");
    expect(parseOrderDate("not a date")).toBeUndefined();
  });
});

describe("parseGoogleSheetValues", () => {
  it("parses example template CSV cleanly with contacts and multiple orders", () => {
    const csv = buildGoogleSheetsExampleCsv();
    const matrix = csv.split("\r\n").map((line) => {
      // Split handling quoted commas for tags like "vip, repeat-buyer"
      const cells: string[] = [];
      let cur = "";
      let q = false;
      for (const ch of line) {
        if (ch === '"') q = !q;
        else if (ch === "," && !q) {
          cells.push(cur);
          cur = "";
        } else {
          cur += ch;
        }
      }
      cells.push(cur);
      return cells;
    });

    expect(matrix[0]).toEqual([...GOOGLE_SHEETS_EXAMPLE_HEADERS]);

    const parsed = parseGoogleSheetValues(matrix);
    expect(parsed.hasPhoneColumn).toBe(true);
    expect(parsed.hasOrderColumns).toBe(true);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      phone: "+14155550101",
      normalizedPhone: "14155550101",
      name: "Ada Lovelace",
      tagNames: ["vip", "repeat-buyer"],
      order: {
        externalOrderId: "ORD-1042",
        title: "2x Starter Bundle",
        amount: 149,
        currency: "USD",
        status: "won",
        orderDate: "2026-12-10",
      },
    });
    expect(parsed.rows[1].order?.externalOrderId).toBe("ORD-1058");
    expect(parsed.rows[2].normalizedPhone).toBe("447700900123");
  });

  it("flags rows missing a phone column", () => {
    const parsed = parseGoogleSheetValues([["name", "email"], ["Ada", "a@b.com"]]);
    expect(parsed.hasPhoneColumn).toBe(false);
    expect(parsed.rows).toHaveLength(0);
  });

  it("marks invalid non-international phones with null normalizedPhone while keeping row numbers", () => {
    const parsed = parseGoogleSheetValues([
      ["phone", "name", "order_id", "order_amount"],
      ["", "Blank", "ORD-1", "10"],
      ["4155550199", "MissingPlus", "ORD-2", "20"],
      ["+14155550199", "Valid", "ORD-3", "30"],
    ]);
    expect(parsed.rows.map((r) => [r.rowNumber, r.normalizedPhone])).toEqual([
      [2, null],
      [3, null],
      [4, "14155550199"],
    ]);
  });
});
