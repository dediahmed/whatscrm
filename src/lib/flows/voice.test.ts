import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeTables } from "./fake-db.test-helper";

const h = vi.hoisted(() => ({
  tables: {} as FakeTables,
  sendText: vi.fn(async () => ({ whatsapp_message_id: "wamid.text" })),
  sendVoice: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    whatsapp_message_id: "wamid.voice",
    media_url: "https://cdn.example.com/voice.ogg",
    fallback_used: false,
  })),
}));

vi.mock("@/lib/supabase/admin", async () => {
  const { createFakeDb } = await import("./fake-db.test-helper");
  return { supabaseAdmin: () => createFakeDb(h.tables) };
});

vi.mock("@/lib/whatsapp/engine-send", () => ({
  engineSendText: h.sendText,
  engineSendMedia: vi.fn(async () => ({ whatsapp_message_id: "wamid.media" })),
  engineSendVoice: h.sendVoice,
  engineSendInteractiveButtons: vi.fn(async () => ({ whatsapp_message_id: "wamid.buttons" })),
  engineSendInteractiveList: vi.fn(async () => ({ whatsapp_message_id: "wamid.list" })),
}));

import { dispatchInboundToFlows, isAutoAdvancing } from "./engine";
import { interpolateVars } from "./predicates";
import { MAX_VOICE_NODES_PER_ADVANCE } from "./types";

describe("Flows send_voice — predicates & classification", () => {
  it("marks send_voice as auto-advancing", () => {
    expect(isAutoAdvancing("send_voice")).toBe(true);
  });

  it("interpolates {{vars.*}} and {{contact.name}} / {{contact.phone}}", () => {
    expect(
      interpolateVars(
        "Hi {{contact.name}} ({{contact.phone}}), order {{vars.order_id}}",
        { order_id: "123" },
        { name: "Alice", phone: "+15550001" },
      ),
    ).toBe("Hi Alice (+15550001), order 123");

    // Backward compatible when contact context is omitted
    expect(interpolateVars("Hi {{vars.name}} and {{contact.name}}", { name: "Bob" })).toBe(
      "Hi Bob and ",
    );
  });
});

describe("Flows send_voice — node-runner execution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.sendVoice.mockImplementation(async () => ({
      whatsapp_message_id: "wamid.voice",
      media_url: "https://cdn.example.com/voice.ogg",
      fallback_used: false,
    }));
    h.tables = {
      contacts: [{ id: "ct-1", account_id: "acct-1", name: "Maria", phone: "+5511999999999" }],
      flows: [
        {
          id: "flow-v",
          account_id: "acct-1",
          user_id: "u-1",
          status: "active",
          trigger_type: "keyword",
          trigger_config: { keywords: ["voice"] },
          entry_node_id: "v1",
          fallback_policy: {},
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      flow_nodes: [],
      flow_runs: [],
      flow_run_events: [],
    };
  });

  it("interpolates contact context, omits staticCacheKey when placeholders exist, and logs message_sent", async () => {
    h.tables.flow_nodes = [
      {
        flow_id: "flow-v",
        node_key: "v1",
        node_type: "send_voice",
        config: {
          text: "Welcome {{contact.name}}!",
          voice_id: "v_123",
          model_id: "eleven_v3",
          fallback_to_text: false,
          next_node_key: "end",
        },
      },
      { flow_id: "flow-v", node_key: "end", node_type: "end", config: {} },
    ];

    const res = await dispatchInboundToFlows({
      accountId: "acct-1",
      userId: "u-1",
      contactId: "ct-1",
      conversationId: "cv-1",
      message: { kind: "text", text: "voice", meta_message_id: "m1" },
      isFirstInboundMessage: false,
    });

    expect(res).toMatchObject({ consumed: true, outcome: "completed" });
    expect(h.sendVoice).toHaveBeenCalledWith({
      accountId: "acct-1",
      userId: "u-1",
      conversationId: "cv-1",
      contactId: "ct-1",
      text: "Welcome Maria!",
      voiceId: "v_123",
      modelId: "eleven_v3",
      source: "flow",
      enforce24hWindow: false,
      fallbackToText: false,
      staticCacheKey: undefined,
    });
    expect(h.tables.flow_run_events).toContainEqual(
      expect.objectContaining({
        event_type: "message_sent",
        node_key: "v1",
        payload: expect.objectContaining({
          node_type: "send_voice",
          fallback_used: false,
          media_url: "https://cdn.example.com/voice.ogg",
        }),
      }),
    );
  });

  it("passes deterministic staticCacheKey when script has no placeholders", async () => {
    h.tables.flow_nodes = [
      {
        flow_id: "flow-v",
        node_key: "v1",
        node_type: "send_voice",
        config: {
          text: "Static greeting",
          voice_id: "v_1",
          model_id: "m_1",
          next_node_key: "end",
        },
      },
      { flow_id: "flow-v", node_key: "end", node_type: "end", config: {} },
    ];

    await dispatchInboundToFlows({
      accountId: "acct-1",
      userId: "u-1",
      contactId: "ct-1",
      conversationId: "cv-1",
      message: { kind: "text", text: "voice", meta_message_id: "m2" },
      isFirstInboundMessage: false,
    });

    expect(h.sendVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Static greeting",
        fallbackToText: true,
        staticCacheKey: "acct-1:flow:v_1:m_1:Static greeting",
      }),
    );
  });

  it("caps consecutive send_voice nodes at MAX_VOICE_NODES_PER_ADVANCE and falls back to text", async () => {
    expect(MAX_VOICE_NODES_PER_ADVANCE).toBe(3);
    h.tables.flow_nodes = [
      { flow_id: "flow-v", node_key: "v1", node_type: "send_voice", config: { text: "One", next_node_key: "v2" } },
      { flow_id: "flow-v", node_key: "v2", node_type: "send_voice", config: { text: "Two", next_node_key: "v3" } },
      { flow_id: "flow-v", node_key: "v3", node_type: "send_voice", config: { text: "Three", next_node_key: "v4" } },
      { flow_id: "flow-v", node_key: "v4", node_type: "send_voice", config: { text: "Four", next_node_key: "end" } },
      { flow_id: "flow-v", node_key: "end", node_type: "end", config: {} },
    ];

    const res = await dispatchInboundToFlows({
      accountId: "acct-1",
      userId: "u-1",
      contactId: "ct-1",
      conversationId: "cv-1",
      message: { kind: "text", text: "voice", meta_message_id: "m3" },
      isFirstInboundMessage: false,
    });

    expect(res).toMatchObject({ consumed: true, outcome: "completed" });
    expect(h.sendVoice).toHaveBeenCalledTimes(3);
    expect(h.sendText).toHaveBeenCalledTimes(1);
    expect(h.sendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Four" }),
    );
    expect(h.tables.flow_run_events).toContainEqual(
      expect.objectContaining({
        event_type: "message_sent",
        node_key: "v4",
        payload: expect.objectContaining({
          node_type: "send_voice",
          fallback_used: true,
          fallback_reason: "voice_node_limit",
        }),
      }),
    );
  });
});
