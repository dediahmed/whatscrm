import { parseTagCell } from "@/lib/contacts/parse-contact-csv";
import { normalizePhone, parseInternationalPhone } from "@/lib/whatsapp/phone-utils";
import type { DealStatus } from "@/types";

export interface GoogleSheetAttributeSpec {
  column: string;
  required: boolean;
  category: "contact" | "order";
  example: string;
  descriptionKey: string;
}

export const GOOGLE_SHEETS_ATTRIBUTES: readonly GoogleSheetAttributeSpec[] = [
  {
    column: "phone",
    required: true,
    category: "contact",
    example: "+14155550101",
    descriptionKey: "phone",
  },
  {
    column: "name",
    required: false,
    category: "contact",
    example: "Ada Lovelace",
    descriptionKey: "name",
  },
  {
    column: "email",
    required: false,
    category: "contact",
    example: "ada@example.com",
    descriptionKey: "email",
  },
  {
    column: "company",
    required: false,
    category: "contact",
    example: "Analytical Engines",
    descriptionKey: "company",
  },
  {
    column: "tags",
    required: false,
    category: "contact",
    example: "vip, repeat-buyer",
    descriptionKey: "tags",
  },
  {
    column: "order_id",
    required: false,
    category: "order",
    example: "ORD-1042",
    descriptionKey: "order_id",
  },
  {
    column: "order_title",
    required: false,
    category: "order",
    example: "2x Starter Bundle",
    descriptionKey: "order_title",
  },
  {
    column: "order_amount",
    required: false,
    category: "order",
    example: "149.00",
    descriptionKey: "order_amount",
  },
  {
    column: "order_currency",
    required: false,
    category: "order",
    example: "USD",
    descriptionKey: "order_currency",
  },
  {
    column: "order_status",
    required: false,
    category: "order",
    example: "open",
    descriptionKey: "order_status",
  },
  {
    column: "order_date",
    required: false,
    category: "order",
    example: "2026-12-11",
    descriptionKey: "order_date",
  },
  {
    column: "order_notes",
    required: false,
    category: "order",
    example: "Express shipping",
    descriptionKey: "order_notes",
  },
] as const;

export const GOOGLE_SHEETS_EXAMPLE_HEADERS = GOOGLE_SHEETS_ATTRIBUTES.map(
  (a) => a.column,
);

export const GOOGLE_SHEETS_EXAMPLE_ROWS: readonly (readonly string[])[] = [
  [
    "+14155550101",
    "Ada Lovelace",
    "ada@example.com",
    "Analytical Engines",
    "vip, repeat-buyer",
    "ORD-1042",
    "2x Starter Bundle",
    "149.00",
    "USD",
    "won",
    "2026-12-10",
    "Paid via Stripe",
  ],
  [
    "+14155550101",
    "Ada Lovelace",
    "ada@example.com",
    "Analytical Engines",
    "vip",
    "ORD-1058",
    "Pro Monthly Add-on",
    "49.00",
    "USD",
    "open",
    "2026-12-11",
    "Awaiting confirmation",
  ],
  [
    "+447700900123",
    "Grace Hopper",
    "grace@navy.example",
    "Compiler Labs",
    "new-lead",
    "ORD-1059",
    "Enterprise License",
    "499.00",
    "GBP",
    "open",
    "2026-12-11",
    "Requested WhatsApp invoice",
  ],
];

function csvEscape(cell: string): string {
  const isPurePhone = /^\+[0-9]{6,15}$/.test(cell.trim());
  const safe = !isPurePhone && /^[\t\r\n]*[=+\-@]/.test(cell) ? `'${cell}` : cell;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildGoogleSheetsExampleCsv(): string {
  const lines = [
    GOOGLE_SHEETS_EXAMPLE_HEADERS.map(csvEscape).join(","),
    ...GOOGLE_SHEETS_EXAMPLE_ROWS.map((row) => row.map(csvEscape).join(",")),
  ];
  return lines.join("\r\n");
}

type CanonicalColumn =
  | "phone"
  | "name"
  | "email"
  | "company"
  | "tags"
  | "order_id"
  | "order_title"
  | "order_amount"
  | "order_currency"
  | "order_status"
  | "order_date"
  | "order_notes";

const HEADER_ALIASES: Record<string, CanonicalColumn> = {
  phone: "phone",
  phone_number: "phone",
  whatsapp: "phone",
  whatsapp_number: "phone",
  mobile: "phone",
  name: "name",
  full_name: "name",
  customer_name: "name",
  email: "email",
  email_address: "email",
  company: "company",
  business: "company",
  organization: "company",
  tags: "tags",
  tag: "tags",
  labels: "tags",
  order_id: "order_id",
  order_number: "order_id",
  order_no: "order_id",
  order_ref: "order_id",
  order_title: "order_title",
  order_name: "order_title",
  product: "order_title",
  items: "order_title",
  order_amount: "order_amount",
  amount: "order_amount",
  order_total: "order_amount",
  total: "order_amount",
  price: "order_amount",
  order_currency: "order_currency",
  currency: "order_currency",
  order_status: "order_status",
  status: "order_status",
  order_date: "order_date",
  date: "order_date",
  order_notes: "order_notes",
  notes: "order_notes",
};

export function normalizeSheetHeader(raw: unknown): CanonicalColumn | null {
  if (raw == null) return null;
  const key = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
  return HEADER_ALIASES[key] ?? null;
}

/**
 * Extract the spreadsheet ID from a Google Sheets URL or bare ID string.
 */
export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{10,})/);
  if (urlMatch?.[1]) return urlMatch[1];

  if (/^[a-zA-Z0-9-_]{25,}$/.test(trimmed)) return trimmed;
  return null;
}

export function parseOrderAmount(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : 0;
  }
  const str = String(raw ?? "").trim();
  if (!str) return 0;
  // Keep digits, dots, commas, minus; support both "1,250.50" and "149.00"
  let cleaned = str.replace(/[^0-9.,-]/g, "");
  if (cleaned.includes(",") && cleaned.includes(".")) {
    cleaned = cleaned.replace(/,/g, "");
  } else if (cleaned.includes(",") && !cleaned.includes(".")) {
    const parts = cleaned.split(",");
    cleaned =
      parts[parts.length - 1]?.length === 2
        ? `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`
        : cleaned.replace(/,/g, "");
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
}

export function normalizeOrderStatus(raw: unknown): DealStatus {
  const val = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (
    [
      "won",
      "paid",
      "completed",
      "complete",
      "delivered",
      "fulfilled",
      "shipped",
      "closed_won",
      "done",
    ].includes(val)
  ) {
    return "won";
  }
  if (
    [
      "lost",
      "cancelled",
      "canceled",
      "refunded",
      "failed",
      "rejected",
      "closed_lost",
    ].includes(val)
  ) {
    return "lost";
  }
  return "open";
}

export function parseOrderDate(raw: unknown): string | undefined {
  const val = String(raw ?? "").trim();
  if (!val) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString().slice(0, 10);
}

export interface ParsedSheetOrder {
  externalOrderId: string;
  explicitOrderId: boolean;
  title: string;
  amount: number;
  currency?: string;
  status: DealStatus;
  orderDate?: string;
  notes?: string;
}

export interface ParsedGoogleSheetRow {
  rowNumber: number;
  phone: string;
  normalizedPhone: string | null;
  name?: string;
  email?: string;
  company?: string;
  tagNames: string[];
  order: ParsedSheetOrder | null;
}

export interface ParseGoogleSheetResult {
  hasPhoneColumn: boolean;
  hasOrderColumns: boolean;
  rows: ParsedGoogleSheetRow[];
}

export function parseGoogleSheetValues(
  values: unknown[][],
): ParseGoogleSheetResult {
  if (!Array.isArray(values) || values.length === 0) {
    return { hasPhoneColumn: false, hasOrderColumns: false, rows: [] };
  }

  const headerRow = values[0] ?? [];
  const colIndex: Partial<Record<CanonicalColumn, number>> = {};

  headerRow.forEach((cell, idx) => {
    const canonical = normalizeSheetHeader(cell);
    if (canonical && colIndex[canonical] === undefined) {
      colIndex[canonical] = idx;
    }
  });

  if (colIndex.phone === undefined) {
    return { hasPhoneColumn: false, hasOrderColumns: false, rows: [] };
  }

  const hasOrderColumns =
    colIndex.order_id !== undefined ||
    colIndex.order_title !== undefined ||
    colIndex.order_amount !== undefined;

  const cell = (row: unknown[], col: CanonicalColumn): string => {
    const idx = colIndex[col];
    if (idx === undefined) return "";
    const raw = row[idx];
    return raw == null ? "" : String(raw).trim();
  };

  const rows: ParsedGoogleSheetRow[] = [];

  for (let i = 1; i < values.length; i++) {
    const rawRow = values[i] ?? [];
    const hasAnyValue = rawRow.some((v) => v != null && String(v).trim() !== "");
    if (!hasAnyValue) continue;

    const phone = cell(rawRow, "phone");
    const parsedPhone = phone ? parseInternationalPhone(phone) : null;
    const normalizedPhone = parsedPhone ? normalizePhone(phone) : null;

    const orderIdRaw = cell(rawRow, "order_id").slice(0, 128);
    const orderTitleRaw = cell(rawRow, "order_title").slice(0, 200);
    const orderAmountRaw = cell(rawRow, "order_amount");
    const orderCurrencyRaw = cell(rawRow, "order_currency").toUpperCase();
    const orderStatusRaw = cell(rawRow, "order_status");
    const orderDateRaw = cell(rawRow, "order_date");
    const orderNotesRaw = cell(rawRow, "order_notes").slice(0, 2000);

    let order: ParsedSheetOrder | null = null;
    if (orderIdRaw || orderTitleRaw || orderAmountRaw) {
      const amount = parseOrderAmount(orderAmountRaw);
      const title =
        orderTitleRaw ||
        (orderIdRaw ? `Order ${orderIdRaw}` : `Order ${amount.toFixed(2)}`);
      const orderDate = parseOrderDate(orderDateRaw);
      const fallbackSlug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 32);
      const externalOrderId =
        orderIdRaw ||
        `auto:${normalizedPhone ?? "unknown"}:${fallbackSlug}:${amount}:${orderDate ?? ""}`;

      order = {
        externalOrderId,
        explicitOrderId: Boolean(orderIdRaw),
        title,
        amount,
        currency: /^[A-Z]{3}$/.test(orderCurrencyRaw)
          ? orderCurrencyRaw
          : undefined,
        status: normalizeOrderStatus(orderStatusRaw),
        orderDate,
        notes: orderNotesRaw || undefined,
      };
    }

    rows.push({
      rowNumber: i + 1,
      phone,
      normalizedPhone,
      name: cell(rawRow, "name").slice(0, 200) || undefined,
      email: cell(rawRow, "email").slice(0, 254) || undefined,
      company: cell(rawRow, "company").slice(0, 200) || undefined,
      tagNames: parseTagCell(cell(rawRow, "tags"))
        .slice(0, 25)
        .map((tag) => tag.slice(0, 64)),
      order,
    });
  }

  return { hasPhoneColumn: true, hasOrderColumns, rows };
}
