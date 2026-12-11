import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { syncGoogleSheetContactsAndOrders } from "./google-sheets-sync";

type Row = Record<string, unknown>;

function createFakeDb(initial?: Partial<Record<string, Row[]>>) {
  let seq = 1;
  const tables: Record<string, Row[]> = {
    contacts: [...(initial?.contacts ?? [])],
    tags: [...(initial?.tags ?? [])],
    contact_tags: [...(initial?.contact_tags ?? [])],
    pipelines: [...(initial?.pipelines ?? [])],
    pipeline_stages: [...(initial?.pipeline_stages ?? [])],
    deals: [...(initial?.deals ?? [])],
  };

  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  const db = {
    from(table: string) {
      let mode: "select" | "insert" | "update" | "upsert" = "select";
      let payload: unknown = null;
      const filters: Array<(r: Row) => boolean> = [];
      let window: [number, number] | null = null;
      let orderCol: string | null = null;
      let singleMode: "single" | "maybeSingle" | null = null;

      const applyFilters = (rows: Row[]) =>
        rows.filter((r) => filters.every((f) => f(r)));

      const execute = () => {
        const store = tables[table] ?? (tables[table] = []);

        if (mode === "insert") {
          const items = (Array.isArray(payload) ? payload : [payload]) as Row[];
          const inserted = items.map((item) => {
            const row = {
              id: nextId(table.slice(0, 3)),
              created_at: new Date().toISOString(),
              ...(table === "contacts"
                ? {
                    phone_normalized: String(item.phone ?? "").replace(/\D/g, ""),
                  }
                : {}),
              ...item,
            };
            store.push(row);
            return row;
          });
          if (singleMode === "single" || singleMode === "maybeSingle") {
            return { data: inserted[0] ?? null, error: null };
          }
          return { data: inserted, error: null };
        }

        if (mode === "upsert") {
          const items = (Array.isArray(payload) ? payload : [payload]) as Row[];
          for (const item of items) {
            const exists = store.some(
              (r) =>
                r.contact_id === item.contact_id && r.tag_id === item.tag_id,
            );
            if (!exists) store.push({ ...item });
          }
          return { data: items, error: null };
        }

        if (mode === "update") {
          const matches = applyFilters(store);
          for (const row of matches) {
            Object.assign(row, payload as Row);
          }
          return { data: matches, error: null };
        }

        let rows = applyFilters(store);
        if (orderCol) {
          const col = orderCol;
          rows = [...rows].sort((a, b) =>
            String(a[col] ?? "").localeCompare(String(b[col] ?? "")),
          );
        }
        if (window) {
          rows = rows.slice(window[0], window[1] + 1);
        }
        if (singleMode === "single" || singleMode === "maybeSingle") {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        insert(data: unknown) {
          mode = "insert";
          payload = data;
          return builder;
        },
        update(data: unknown) {
          mode = "update";
          payload = data;
          return builder;
        },
        upsert(data: unknown) {
          mode = "upsert";
          payload = data;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: readonly unknown[]) {
          const set = new Set(vals);
          filters.push((r) => set.has(r[col]));
          return builder;
        },
        ilikeAnyOf(col: string, patterns: readonly string[]) {
          const needles = patterns.map((p) =>
            p.replace(/^"|"$/g, "").toLowerCase(),
          );
          filters.push((r) =>
            needles.includes(String(r[col] ?? "").toLowerCase()),
          );
          return builder;
        },
        order(col: string) {
          orderCol = col;
          return builder;
        },
        range(from: number, to: number) {
          window = [from, to];
          return builder;
        },
        limit(n: number) {
          window = [0, n - 1];
          return builder;
        },
        single() {
          singleMode = "single";
          return Promise.resolve(execute());
        },
        maybeSingle() {
          singleMode = "maybeSingle";
          return Promise.resolve(execute());
        },
        then<R>(resolve: (val: unknown) => R) {
          return Promise.resolve(resolve(execute()));
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;

  return { db, tables };
}

describe("syncGoogleSheetContactsAndOrders", () => {
  it("creates new contacts, updates changed existing contacts, and creates deduplicated orders", async () => {
    const { db, tables } = createFakeDb({
      contacts: [
        {
          id: "c-existing",
          account_id: "acct-1",
          user_id: "user-1",
          phone: "+14155550101",
          phone_normalized: "14155550101",
          name: "Old Name",
          email: null,
          company: "Old Co",
        },
      ],
      pipelines: [{ id: "pipe-1", account_id: "acct-1", name: "Sales" }],
      pipeline_stages: [
        { id: "st-open", pipeline_id: "pipe-1", name: "New Lead", position: 0 },
        { id: "st-won", pipeline_id: "pipe-1", name: "Won", position: 1 },
      ],
    });

    const values = [
      [
        "phone",
        "name",
        "email",
        "company",
        "tags",
        "order_id",
        "order_title",
        "order_amount",
        "order_currency",
        "order_status",
        "order_date",
        "order_notes",
      ],
      [
        "+14155550101",
        "Ada Lovelace",
        "ada@example.com",
        "Old Co",
        "vip",
        "ORD-1001",
        "Starter Kit",
        "99.00",
        "USD",
        "paid",
        "2026-12-10",
        "Fast ship",
      ],
      [
        "+14155550101",
        "Ada Lovelace",
        "ada@example.com",
        "Old Co",
        "repeat",
        "ORD-1002",
        "Pro Upgrade",
        "49.00",
        "USD",
        "open",
        "2026-12-11",
        "",
      ],
      [
        "+447700900123",
        "Grace Hopper",
        "",
        "Navy Labs",
        "vip",
        "ORD-1003",
        "Enterprise",
        "499.00",
        "GBP",
        "open",
        "2026-12-11",
        "",
      ],
      ["bad-phone", "Broken Row", "", "", "", "ORD-999", "Skipped", "10", "USD", "open"],
    ];

    const first = await syncGoogleSheetContactsAndOrders(db, {
      accountId: "acct-1",
      userId: "user-1",
      values,
      pipelineId: "pipe-1",
      defaultCurrency: "USD",
      canCreateTags: true,
    });

    expect(first).toMatchObject({
      totalRows: 4,
      validRows: 3,
      invalidRows: 1,
      contactsCreated: 1,
      contactsUpdated: 1,
      contactsUnchanged: 0,
      tagsAssigned: 3,
      ordersCreated: 3,
      ordersUpdated: 0,
      ordersUnchanged: 0,
    });
    expect(first.newOrders).toHaveLength(3);
    expect(tables.deals).toHaveLength(3);
    expect(tables.deals[0]).toMatchObject({
      external_source: "google_sheets",
      external_order_id: "ORD-1001",
      status: "won",
      stage_id: "st-won",
      value: 99,
    });

    // Re-running with the same sheet does not duplicate contacts or orders,
    // while an updated order status/amount updates cleanly in place.
    const updatedValues = values.map((row, idx) =>
      idx === 2 ? [...row.slice(0, 7), "79.00", "USD", "won", ...row.slice(10)] : row,
    );

    const second = await syncGoogleSheetContactsAndOrders(db, {
      accountId: "acct-1",
      userId: "user-1",
      values: updatedValues,
      pipelineId: "pipe-1",
      defaultCurrency: "USD",
      canCreateTags: true,
    });

    expect(second).toMatchObject({
      contactsCreated: 0,
      contactsUpdated: 0,
      contactsUnchanged: 2,
      ordersCreated: 0,
      ordersUpdated: 1,
      ordersUnchanged: 2,
    });
    expect(tables.deals).toHaveLength(3);
    expect(tables.deals.find((d) => d.external_order_id === "ORD-1002")).toMatchObject({
      value: 79,
      status: "won",
      stage_id: "st-won",
    });
  });

  it("auto-creates an Orders pipeline when the account has none yet", async () => {
    const { db, tables } = createFakeDb();

    const summary = await syncGoogleSheetContactsAndOrders(db, {
      accountId: "acct-new",
      userId: "user-1",
      values: [
        ["phone", "name", "order_id", "order_title", "order_amount"],
        ["+14155550155", "New Customer", "ORD-500", "Bundle", "120"],
      ],
      pipelineId: null,
      defaultCurrency: "EUR",
      canCreateTags: true,
    });

    expect(summary.contactsCreated).toBe(1);
    expect(summary.ordersCreated).toBe(1);
    expect(tables.pipelines).toHaveLength(1);
    expect(tables.pipeline_stages).toHaveLength(3);
    expect(tables.deals[0]).toMatchObject({
      currency: "EUR",
      external_order_id: "ORD-500",
      value: 120,
    });
  });

  it("refuses to auto-create an Orders pipeline when caller lacks admin permission", async () => {
    const { db } = createFakeDb();

    await expect(
      syncGoogleSheetContactsAndOrders(db, {
        accountId: "acct-new",
        userId: "user-1",
        values: [
          ["phone", "name", "order_id", "order_title", "order_amount"],
          ["+14155550155", "New Customer", "ORD-500", "Bundle", "120"],
        ],
        pipelineId: null,
        defaultCurrency: "EUR",
        canCreateTags: false,
      }),
    ).rejects.toThrow(/No pipeline configured/);
  });
});
