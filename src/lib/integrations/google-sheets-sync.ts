import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/supabase/paged-query";
import {
  assignImportedContactTags,
  resolveImportTagIds,
  type ContactTagAssignment,
} from "@/lib/contacts/resolve-import-tags";
import { isUniqueViolation, normalizeKey } from "@/lib/contacts/dedupe";
import type { DealStatus } from "@/types";
import {
  parseGoogleSheetValues,
  type ParsedGoogleSheetRow,
} from "./google-sheets-parser";

export interface SyncedOrderPreview {
  orderId: string;
  title: string;
  amount: number;
  currency: string;
  status: DealStatus;
  phone: string;
  contactName?: string;
}

export interface GoogleSheetsSyncSummary {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  invalidDetails: { rowNumber: number; phone: string; reason: string }[];
  contactsCreated: number;
  contactsUpdated: number;
  contactsUnchanged: number;
  tagsAssigned: number;
  ordersCreated: number;
  ordersUpdated: number;
  ordersUnchanged: number;
  newOrders: SyncedOrderPreview[];
  syncedAt: string;
}

interface ExistingContactRow {
  id: string;
  phone: string;
  phone_normalized: string | null;
  name: string | null;
  email: string | null;
  company: string | null;
}

interface ExistingDealRow {
  id: string;
  external_order_id: string | null;
  title: string;
  value: number;
  currency: string | null;
  status: string | null;
  stage_id: string;
  expected_close_date: string | null;
  notes: string | null;
}

interface StageChoice {
  id: string;
  name: string;
  position: number;
}

async function resolveTargetPipelineAndStages(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  preferredPipelineId: string | null,
  canCreatePipeline: boolean,
): Promise<{
  pipelineId: string;
  openStageId: string;
  wonStageId: string;
}> {
  let pipelineId = preferredPipelineId;

  if (pipelineId) {
    const { data: owned } = await db
      .from("pipelines")
      .select("id")
      .eq("id", pipelineId)
      .eq("account_id", accountId)
      .maybeSingle();
    if (!owned) pipelineId = null;
  }

  if (!pipelineId) {
    const { data: firstPipeline } = await db
      .from("pipelines")
      .select("id")
      .eq("account_id", accountId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    pipelineId = firstPipeline?.id ?? null;
  }

  if (!pipelineId) {
    if (!canCreatePipeline) {
      throw new Error(
        "No pipeline configured for synced orders. Ask an admin to create or select a pipeline.",
      );
    }
    const { data: created, error: pipeErr } = await db
      .from("pipelines")
      .insert({ account_id: accountId, user_id: userId, name: "Orders" })
      .select("id")
      .single();
    if (pipeErr || !created) {
      throw new Error("Could not create default pipeline for synced orders");
    }
    pipelineId = created.id;
  }

  const { data: existingStages } = await db
    .from("pipeline_stages")
    .select("id, name, position")
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true });

  let stages = (existingStages ?? []) as StageChoice[];
    if (stages.length === 0 && !canCreatePipeline) {
      throw new Error(
        "Target pipeline has no stages. Ask an admin to configure pipeline stages before syncing.",
      );
    }
    let stagesList = stages;
    if (stagesList.length === 0) {
      const { data: seeded, error: seedErr } = await db
        .from("pipeline_stages")
        .insert([
          {
            pipeline_id: pipelineId,
            name: "New Order",
            color: "#3b82f6",
            position: 0,
          },
          {
            pipeline_id: pipelineId,
            name: "Processing",
            color: "#eab308",
            position: 1,
          },
          {
            pipeline_id: pipelineId,
            name: "Completed",
            color: "#22c55e",
            position: 2,
          },
        ])
        .select("id, name, position")
        .order("position", { ascending: true });
      if (seedErr || !seeded || seeded.length === 0) {
        throw new Error("Could not initialize pipeline stages for synced orders");
      }
      stagesList = seeded as StageChoice[];
    }
    stages = stagesList;

  const openStageId = stages[0].id;
  const wonCandidate = stages.find((s) =>
    /won|complete|paid|done|deliver|closed/i.test(s.name),
  );
  const wonStageId = wonCandidate?.id ?? stages[stages.length - 1].id;

  return { pipelineId: pipelineId!, openStageId, wonStageId };
}

export async function syncGoogleSheetContactsAndOrders(
  db: SupabaseClient,
  opts: {
    accountId: string;
    userId: string;
    values: unknown[][];
    pipelineId: string | null;
    defaultCurrency: string;
    canCreateTags: boolean;
  },
): Promise<GoogleSheetsSyncSummary> {
  const { accountId, userId, values, pipelineId, defaultCurrency, canCreateTags } =
    opts;

  const parsed = parseGoogleSheetValues(values);
  if (!parsed.hasPhoneColumn) {
    throw new Error(
      "Missing required 'phone' column in header row. Check the Sheet Format & Example tab.",
    );
  }

  const invalidDetails: GoogleSheetsSyncSummary["invalidDetails"] = [];
  const validRows: ParsedGoogleSheetRow[] = [];

  for (const row of parsed.rows) {
    if (!row.normalizedPhone) {
      invalidDetails.push({
        rowNumber: row.rowNumber,
        phone: row.phone,
        reason: row.phone
          ? "Invalid international phone number (must start with '+')"
          : "Missing phone number",
      });
      continue;
    }
    validRows.push(row);
  }

  // Group contact fields by normalized phone (later rows update earlier values
  // when non-empty) and merge tags across all rows for the same contact.
  const contactByKey = new Map<
    string,
    {
      phone: string;
      name?: string;
      email?: string;
      company?: string;
      tagNames: string[];
    }
  >();

  for (const row of validRows) {
    const key = row.normalizedPhone!;
    const existingEntry = contactByKey.get(key);
    if (!existingEntry) {
      contactByKey.set(key, {
        phone: row.phone,
        name: row.name,
        email: row.email,
        company: row.company,
        tagNames: [...row.tagNames],
      });
    } else {
      if (row.name) existingEntry.name = row.name;
      if (row.email) existingEntry.email = row.email;
      if (row.company) existingEntry.company = row.company;
      if (row.tagNames.length > 0) {
        const seen = new Set(existingEntry.tagNames.map((t) => t.toLowerCase()));
        for (const t of row.tagNames) {
          if (!seen.has(t.toLowerCase())) {
            seen.add(t.toLowerCase());
            existingEntry.tagNames.push(t);
          }
        }
      }
    }
  }

  const existingContacts = await fetchAllPages<ExistingContactRow>((from, to) =>
    db
      .from("contacts")
      .select("id, phone, phone_normalized, name, email, company")
      .eq("account_id", accountId)
      .order("id")
      .range(from, to),
  );

  const contactByNormalized = new Map<string, ExistingContactRow>();
  for (const c of existingContacts) {
    const key = c.phone_normalized || normalizeKey(c.phone);
    if (key && !contactByNormalized.has(key)) {
      contactByNormalized.set(key, c);
    }
  }

  let contactsCreated = 0;
  let contactsUpdated = 0;
  let contactsUnchanged = 0;

  const contactIdByKey = new Map<string, string>();
  const tagAssignments: ContactTagAssignment[] = [];

  const toInsert: Array<{
    key: string;
    payload: {
      user_id: string;
      account_id: string;
      phone: string;
      name: string | null;
      email: string | null;
      company: string | null;
    };
    tagNames: string[];
  }> = [];

  for (const [key, entry] of contactByKey.entries()) {
    const found = contactByNormalized.get(key);
    if (!found) {
      toInsert.push({
        key,
        payload: {
          user_id: userId,
          account_id: accountId,
          phone: entry.phone,
          name: entry.name ?? null,
          email: entry.email ?? null,
          company: entry.company ?? null,
        },
        tagNames: entry.tagNames,
      });
      continue;
    }

    contactIdByKey.set(key, found.id);
    if (entry.tagNames.length > 0) {
      tagAssignments.push({ contactId: found.id, tagNames: entry.tagNames });
    }

    const patch: Record<string, string> = {};
    if (entry.name && entry.name !== (found.name ?? "")) patch.name = entry.name;
    if (entry.email && entry.email !== (found.email ?? ""))
      patch.email = entry.email;
    if (entry.company && entry.company !== (found.company ?? ""))
      patch.company = entry.company;

    if (Object.keys(patch).length > 0) {
      const { error: updErr } = await db
        .from("contacts")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", found.id)
        .eq("account_id", accountId);
      if (updErr) {
        console.error("[google-sheets-sync] contact update failed:", found.id, updErr);
        contactsUnchanged++;
      } else {
        contactsUpdated++;
      }
    } else {
      contactsUnchanged++;
    }
  }

  const chunkSize = 50;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    const chunk = toInsert.slice(i, i + chunkSize);
    const { data: inserted, error: insErr } = await db
      .from("contacts")
      .insert(chunk.map((item) => item.payload))
      .select("id, phone, phone_normalized");

    if (!insErr && inserted) {
      for (let j = 0; j < inserted.length; j++) {
        const row = inserted[j];
        const source = chunk[j];
        if (!row || !source) continue;
        contactsCreated++;
        contactIdByKey.set(source.key, row.id);
        if (source.tagNames.length > 0) {
          tagAssignments.push({ contactId: row.id, tagNames: source.tagNames });
        }
      }
      continue;
    }

    // Fallback row-by-row if a chunk hits a duplicate phone race.
    for (const item of chunk) {
      const { data: single, error: singleErr } = await db
        .from("contacts")
        .insert(item.payload)
        .select("id")
        .single();
      if (!singleErr && single) {
        contactsCreated++;
        contactIdByKey.set(item.key, single.id);
        if (item.tagNames.length > 0) {
          tagAssignments.push({ contactId: single.id, tagNames: item.tagNames });
        }
      } else if (isUniqueViolation(singleErr)) {
        const { data: raced } = await db
          .from("contacts")
          .select("id")
          .eq("account_id", accountId)
          .eq("phone_normalized", item.key)
          .maybeSingle();
        if (raced) {
          contactIdByKey.set(item.key, raced.id);
          contactsUnchanged++;
        }
      }
    }
  }

  // Resolve and attach any sheet tags additively.
  let tagsAssigned = 0;
  const allTagNames = tagAssignments.flatMap((a) => a.tagNames);
  if (allTagNames.length > 0) {
    try {
      const { tagIdByKey } = await resolveImportTagIds(db, {
        accountId,
        userId,
        tagNames: allTagNames,
        canCreateTags,
      });
      tagsAssigned = await assignImportedContactTags(db, tagAssignments, tagIdByKey);
    } catch (err) {
      console.error("[google-sheets-sync] tag assignment error:", err);
    }
  }

  // Sync orders into `deals` keyed on (account_id, 'google_sheets', externalOrderId).
  const orderRows = validRows.filter(
    (r): r is ParsedGoogleSheetRow & { order: NonNullable<ParsedGoogleSheetRow["order"]> } =>
      r.order !== null && Boolean(r.normalizedPhone && contactIdByKey.has(r.normalizedPhone)),
  );

  // De-dupe order rows within the sheet by externalOrderId (keep last row).
  const uniqueOrderRows = new Map<
    string,
    ParsedGoogleSheetRow & { order: NonNullable<ParsedGoogleSheetRow["order"]> }
  >();
  for (const row of orderRows) {
    uniqueOrderRows.set(row.order.externalOrderId, row);
  }

  let ordersCreated = 0;
  let ordersUpdated = 0;
  let ordersUnchanged = 0;
  const newOrders: SyncedOrderPreview[] = [];

  if (uniqueOrderRows.size > 0) {
    const { pipelineId: targetPipelineId, openStageId, wonStageId } =
      await resolveTargetPipelineAndStages(
        db,
        accountId,
        userId,
        pipelineId,
        canCreateTags,
      );

    const existingDeals = await fetchAllPages<ExistingDealRow>((from, to) =>
      db
        .from("deals")
        .select(
          "id, external_order_id, title, value, currency, status, stage_id, expected_close_date, notes",
        )
        .eq("account_id", accountId)
        .eq("external_source", "google_sheets")
        .order("id")
        .range(from, to),
    );

    const dealByExternalId = new Map<string, ExistingDealRow>();
    for (const d of existingDeals) {
      if (d.external_order_id) {
        dealByExternalId.set(d.external_order_id, d);
      }
    }

    for (const row of uniqueOrderRows.values()) {
      const contactId = contactIdByKey.get(row.normalizedPhone!)!;
      const ord = row.order;
      const currency = ord.currency || defaultCurrency || "USD";
      const targetStageId = ord.status === "won" ? wonStageId : openStageId;
      const existingDeal = dealByExternalId.get(ord.externalOrderId);

      if (!existingDeal) {
        const { error: insertDealErr } = await db.from("deals").insert({
          account_id: accountId,
          user_id: userId,
          pipeline_id: targetPipelineId,
          stage_id: targetStageId,
          contact_id: contactId,
          title: ord.title,
          value: ord.amount,
          currency,
          notes: ord.notes ?? null,
          expected_close_date: ord.orderDate ?? null,
          status: ord.status,
          external_source: "google_sheets",
          external_order_id: ord.externalOrderId,
        });

        if (insertDealErr) {
          console.error(
            "[google-sheets-sync] deal insert error:",
            ord.externalOrderId,
            insertDealErr,
          );
          continue;
        }

        ordersCreated++;
        if (newOrders.length < 15) {
          newOrders.push({
            orderId: ord.externalOrderId,
            title: ord.title,
            amount: ord.amount,
            currency,
            status: ord.status,
            phone: row.phone,
            contactName: row.name,
          });
        }
        continue;
      }

      const nextNotes = ord.notes ?? existingDeal.notes ?? null;
      const nextDate = ord.orderDate ?? existingDeal.expected_close_date ?? null;
      const changed =
        existingDeal.title !== ord.title ||
        Number(existingDeal.value) !== Number(ord.amount) ||
        (existingDeal.currency ?? "USD") !== currency ||
        (existingDeal.status ?? "open") !== ord.status ||
        nextNotes !== (existingDeal.notes ?? null) ||
        nextDate !== (existingDeal.expected_close_date ?? null);

      if (changed) {
        const patch: Record<string, unknown> = {
          title: ord.title,
          value: ord.amount,
          currency,
          status: ord.status,
          notes: nextNotes,
          expected_close_date: nextDate,
          updated_at: new Date().toISOString(),
        };
        if (ord.status === "won" && existingDeal.stage_id !== wonStageId) {
          patch.stage_id = wonStageId;
        }
        const { error: updDealErr } = await db
          .from("deals")
          .update(patch)
          .eq("id", existingDeal.id)
          .eq("account_id", accountId);
        if (updDealErr) {
          console.error(
            "[google-sheets-sync] deal update error:",
            existingDeal.id,
            updDealErr,
          );
          ordersUnchanged++;
        } else {
          ordersUpdated++;
        }
      } else {
        ordersUnchanged++;
      }
    }
  }

  return {
    totalRows: parsed.rows.length,
    validRows: validRows.length,
    invalidRows: invalidDetails.length,
    invalidDetails: invalidDetails.slice(0, 20),
    contactsCreated,
    contactsUpdated,
    contactsUnchanged,
    tagsAssigned,
    ordersCreated,
    ordersUpdated,
    ordersUnchanged,
    newOrders,
    syncedAt: new Date().toISOString(),
  };
}
