import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  state: {
    contactRow: { id: "c1", name: "Ana Silva", company: "Acme Co" } as Record<string, unknown> | null,
    conversationRow: { id: "conv-1" } as Record<string, unknown> | null,
    automations: [] as Record<string, unknown>[],
    steps: [] as Record<string, unknown>[],
    logInserts: [] as Record<string, unknown>[],
    logUpdates: [] as Record<string, unknown>[],
    contactQueries: 0,
  },
  sendVoice: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    whatsapp_message_id: "wamid.voice",
    media_url: "https://cdn.example.com/auto.ogg",
    fallback_used: false,
  })),
}));

vi.mock("@/lib/supabase/admin", () => {
  const { state } = h;
  function builder(table: string) {
    const filters: [string, unknown][] = [];
    const api = {
      select: (cols?: string) => {
        if (table === "contacts" && cols && cols.includes("company")) {
          state.contactQueries += 1;
        }
        return api;
      },
      insert: (payload: Record<string, unknown>) => {
        if (table === "automation_logs") state.logInserts.push(payload);
        return api;
      },
      update: (payload: Record<string, unknown>) => {
        if (table === "automation_logs") state.logUpdates.push(payload);
        return api;
      },
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return api;
      },
      is: () => api,
      gte: () => api,
      order: () => api,
      single: async () => {
        if (table === "automation_logs") return { data: { id: "log-1" }, error: null };
        return { data: null, error: null };
      },
      maybeSingle: async () => {
        if (table === "contacts") return { data: state.contactRow, error: null };
        if (table === "conversations") return { data: state.conversationRow, error: null };
        return { data: null, error: null };
      },
      then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
        if (table === "automations") return Promise.resolve().then(() => resolve({ data: state.automations, error: null }));
        if (table === "automation_steps") {
          const sorted = [...state.steps].sort((a, b) => (a.position as number) - (b.position as number));
          return Promise.resolve().then(() => resolve({ data: sorted, error: null }));
        }
        return Promise.resolve().then(() => resolve({ data: null, error: null }));
      },
    };
    return api;
  }
  return {
    supabaseAdmin: () => ({
      from: (t: string) => builder(t),
      rpc: async () => ({ error: null }),
    }),
  };
});

vi.mock("@/lib/whatsapp/engine-send", () => ({
  engineSendText: vi.fn(async () => ({ whatsapp_message_id: "wamid.text" })),
  engineSendTemplate: vi.fn(async () => ({ whatsapp_message_id: "wamid.tpl" })),
  engineSendInteractive: vi.fn(async () => ({ whatsapp_message_id: "wamid.int" })),
  engineSendVoice: h.sendVoice,
}));

import { runAutomationsForTrigger, triggerMatches } from "./engine";
import { interpolate } from "./triggers";
import type { Automation } from "@/types";

describe("Automations — interpolation & deal trigger matching", () => {
  it("interpolates contact.* and deal.* while keeping message/vars/order intact", () => {
    const out = interpolate(
      "Hi {{ contact.name }} at {{ contact.company }}! Deal {{ deal.title }} ({{ deal.value }} {{ deal.currency }}) moved to {{ deal.stage }} [{{ deal.status }}] - {{ message.text }} / {{ vars.note }} / {{ order.total }}",
      {
        message_text: "hello",
        vars: { note: "vip" },
        order_total: "99.00",
        contact: { name: "Ana", company: "Acme" },
        deal: {
          title: "Enterprise Plan",
          value: 5000,
          currency: "USD",
          stage_name: "Proposal",
          status: "open",
        },
      },
    );
    expect(out).toBe(
      "Hi Ana at Acme! Deal Enterprise Plan (5000 USD) moved to Proposal [open] - hello / vip / 99.00",
    );
  });

  it("matches deal_stage_changed with optional from_stage_id", () => {
    const auto: Automation = {
      id: "a1",
      account_id: "acct-1",
      user_id: "u1",
      name: "Stage auto",
      trigger_type: "deal_stage_changed",
      trigger_config: { pipeline_id: "p1", to_stage_id: "s2", from_stage_id: "s1" },
      is_active: true,
      execution_count: 0,
      created_at: "",
      updated_at: "",
    };
    expect(
      triggerMatches(auto, {
        deal: { pipeline_id: "p1", stage_id: "s2", from_stage_id: "s1" },
      }),
    ).toBe(true);
    expect(
      triggerMatches(auto, {
        deal: { pipeline_id: "p1", stage_id: "s2", from_stage_id: "s3" },
      }),
    ).toBe(false);
    expect(
      triggerMatches(auto, {
        deal: { pipeline_id: "p2", stage_id: "s2", from_stage_id: "s1" },
      }),
    ).toBe(false);
  });

  it("matches deal_status_changed with optional pipeline_id", () => {
    const auto: Automation = {
      id: "a2",
      account_id: "acct-1",
      user_id: "u1",
      name: "Won auto",
      trigger_type: "deal_status_changed",
      trigger_config: { pipeline_id: "p1", status: "won" },
      is_active: true,
      execution_count: 0,
      created_at: "",
      updated_at: "",
    };
    expect(triggerMatches(auto, { deal: { pipeline_id: "p1", status: "won" } })).toBe(true);
    expect(triggerMatches(auto, { deal: { pipeline_id: "p1", status: "lost" } })).toBe(false);
    expect(triggerMatches(auto, { deal: { pipeline_id: "p2", status: "won" } })).toBe(false);
  });
});

describe("Automations — send_voice step execution & 24h guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.state.contactQueries = 0;
    h.state.logInserts = [];
    h.state.logUpdates = [];
    h.state.contactRow = { id: "c1", name: "Ana Silva", company: "Acme Co" };
    h.state.conversationRow = { id: "conv-1" };
    h.state.automations = [
      {
        id: "auto-voice",
        account_id: "acct-1",
        user_id: "u-1",
        name: "Voice Welcome",
        trigger_type: "first_inbound_message",
        trigger_config: {},
        is_active: true,
        execution_count: 0,
      },
    ];
    h.state.steps = [
      {
        id: "step-voice",
        automation_id: "auto-voice",
        parent_step_id: null,
        branch: null,
        step_type: "send_voice",
        step_config: {
          text: "Hi {{ contact.name }} from {{ contact.company }}!",
          voice_id: "v-1",
          fallback_to_text: true,
        },
        position: 0,
      },
    ];
  });

  it("lazily hydrates contact fields and calls engineSendVoice with enforce24hWindow: true", async () => {
    h.sendVoice.mockResolvedValueOnce({
      whatsapp_message_id: "wamid.v1",
      media_url: "https://cdn.example.com/v1.ogg",
      fallback_used: false,
    });

    await runAutomationsForTrigger({
      accountId: "acct-1",
      triggerType: "first_inbound_message",
      contactId: "c1",
      context: { conversation_id: "conv-1" },
    });

    expect(h.state.contactQueries).toBe(1);
    expect(h.sendVoice).toHaveBeenCalledWith({
      accountId: "acct-1",
      userId: "u-1",
      conversationId: "conv-1",
      contactId: "c1",
      text: "Hi Ana Silva from Acme Co!",
      voiceId: "v-1",
      modelId: undefined,
      source: "automation",
      enforce24hWindow: true,
      fallbackToText: true,
      staticCacheKey: undefined,
    });
    expect(h.state.logUpdates).toContainEqual(
      expect.objectContaining({
        status: "success",
        steps_executed: [
          expect.objectContaining({
            step_id: "step-voice",
            step_type: "send_voice",
            status: "success",
          }),
        ],
      }),
    );
  });

  it("records status 'skipped' in automation_logs when 24h window has expired", async () => {
    h.sendVoice.mockResolvedValueOnce({
      skipped: true,
      reason: "window_expired",
    });

    await runAutomationsForTrigger({
      accountId: "acct-1",
      triggerType: "first_inbound_message",
      contactId: "c1",
      context: { conversation_id: "conv-1" },
    });

    expect(h.state.logUpdates).toContainEqual(
      expect.objectContaining({
        status: "success",
        steps_executed: [
          {
            step_id: "step-voice",
            step_type: "send_voice",
            status: "skipped",
            detail: "window_expired",
          },
        ],
      }),
    );
  });
});
