import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPhoneNumberHealth,
  INTERACTIVE_LIMITS,
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendTemplateMessage,
  sendTextMessage,
  sendTypingIndicator,
  uploadResumableMedia,
} from "./meta-api";

// All assertions in this file run BEFORE the network call. We stub fetch
// to a never-resolving mock so a test that accidentally falls through to
// the request body would hang (and fail) rather than silently hit
// graph.facebook.com.
const neverFetch = () =>
  new Promise<Response>(() => {
    /* intentionally never resolves */
  });

const BASE_ARGS = {
  phoneNumberId: "test-phone",
  accessToken: "test-token",
  to: "1234567890",
  bodyText: "Body text",
} as const;

describe("sendInteractiveButtons — validation", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(neverFetch));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects an empty buttons array", async () => {
    await expect(
      sendInteractiveButtons({ ...BASE_ARGS, buttons: [] }),
    ).rejects.toThrow(/1-3 buttons/);
  });

  it(`rejects more than ${INTERACTIVE_LIMITS.maxButtons} buttons (Meta cap)`, async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [
          { id: "a", title: "A" },
          { id: "b", title: "B" },
          { id: "c", title: "C" },
          { id: "d", title: "D" },
        ],
      }),
    ).rejects.toThrow(/1-3 buttons/);
  });

  it("rejects a button title longer than 20 chars (Meta cap)", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [
          { id: "a", title: "x".repeat(INTERACTIVE_LIMITS.buttonTitleMaxLength + 1) },
        ],
      }),
    ).rejects.toThrow(/exceeds 20 chars/);
  });

  it("rejects a button missing its id", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [{ id: "", title: "Choose me" }],
      }),
    ).rejects.toThrow(/missing id/);
  });

  it("rejects an empty body text", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        bodyText: "",
        buttons: [{ id: "a", title: "A" }],
      }),
    ).rejects.toThrow(/requires bodyText/);
  });

  it("rejects a header text over the limit", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        headerText: "x".repeat(INTERACTIVE_LIMITS.headerTextMaxLength + 1),
        buttons: [{ id: "a", title: "A" }],
      }),
    ).rejects.toThrow(/headerText exceeds/);
  });

  it("sends the right payload shape when all inputs are valid", async () => {
    let captured: { url: string; body: unknown; method: string } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        captured = {
          url,
          method: init.method ?? "GET",
          body: JSON.parse(String(init.body)),
        };
        return new Response(
          JSON.stringify({ messages: [{ id: "wamid.PASS" }] }),
          { status: 200 },
        );
      }),
    );

    const result = await sendInteractiveButtons({
      ...BASE_ARGS,
      headerText: "Hello",
      footerText: "Tap one",
      buttons: [
        { id: "yes", title: "Yes" },
        { id: "no", title: "No" },
      ],
    });

    expect(result).toEqual({ messageId: "wamid.PASS" });
    expect(captured).not.toBeNull();
    expect(captured!.method).toBe("POST");
    expect(captured!.url).toContain("test-phone/messages");
    expect(captured!.body).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "1234567890",
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "Body text" },
        header: { type: "text", text: "Hello" },
        footer: { text: "Tap one" },
        action: {
          buttons: [
            { type: "reply", reply: { id: "yes", title: "Yes" } },
            { type: "reply", reply: { id: "no", title: "No" } },
          ],
        },
      },
    });
  });
});

describe("sendInteractiveList — validation", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(neverFetch));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const ROW = { id: "r1", title: "Row 1" };

  it("rejects zero sections", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [],
      }),
    ).rejects.toThrow(/1-10 sections/);
  });

  it(`rejects more than ${INTERACTIVE_LIMITS.maxListRowsTotal} rows total across sections (Meta cap)`, async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      id: `r${i}`,
      title: `Row ${i}`,
    }));
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [{ rows }],
      }),
    ).rejects.toThrow(/1-10 rows total/);
  });

  it("rejects a row title longer than 24 chars (Meta cap)", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [
          {
            rows: [
              {
                id: "r1",
                title: "x".repeat(INTERACTIVE_LIMITS.listRowTitleMaxLength + 1),
              },
            ],
          },
        ],
      }),
    ).rejects.toThrow(/exceeds 24 chars/);
  });

  it("rejects duplicate row ids across sections", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [
          { rows: [{ id: "dupe", title: "First" }] },
          { rows: [{ id: "dupe", title: "Second" }] },
        ],
      }),
    ).rejects.toThrow(/duplicate row id/);
  });

  it("rejects an empty buttonLabel", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "",
        sections: [{ rows: [ROW] }],
      }),
    ).rejects.toThrow(/requires a buttonLabel/);
  });

  it("sends the right payload shape when valid", async () => {
    let captured: { body: unknown } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = { body: JSON.parse(String(init.body)) };
        return new Response(
          JSON.stringify({ messages: [{ id: "wamid.LIST" }] }),
          { status: 200 },
        );
      }),
    );

    const result = await sendInteractiveList({
      ...BASE_ARGS,
      buttonLabel: "Open menu",
      sections: [
        {
          title: "Orders",
          rows: [
            { id: "order_1", title: "Order #1", description: "€12" },
            { id: "order_2", title: "Order #2" },
          ],
        },
      ],
    });

    expect(result).toEqual({ messageId: "wamid.LIST" });
    expect(captured).not.toBeNull();
    expect(captured!.body).toMatchObject({
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: "Body text" },
        action: {
          button: "Open menu",
          sections: [
            {
              title: "Orders",
              rows: [
                { id: "order_1", title: "Order #1", description: "€12" },
                { id: "order_2", title: "Order #2" },
              ],
            },
          ],
        },
      },
    });
  });
});

describe("getPhoneNumberHealth", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the messaging limit in its own request", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("whatsapp_business_manager_messaging_limit")
        ? json({ id: "pn", whatsapp_business_manager_messaging_limit: "TIER_2K" })
        : json({ id: "pn", display_phone_number: "+1 555", quality_rating: "GREEN" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const health = await getPhoneNumberHealth({ phoneNumberId: "pn", accessToken: "tok" });
    expect(health).toMatchObject({
      quality_rating: "GREEN",
      whatsapp_business_manager_messaging_limit: "TIER_2K",
    });
    const qualityUrl = fetchMock.mock.calls.map(([u]) => u).find((u) => u.includes("quality_rating"));
    expect(qualityUrl).not.toContain("whatsapp_business_manager_messaging_limit");
  });

  it("keeps the quality rating when Meta rejects the limit field", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("whatsapp_business_manager_messaging_limit")
          ? json({ error: { message: "Tried accessing nonexisting field", code: 100 } }, 400)
          : json({ id: "pn", quality_rating: "YELLOW" }),
      ),
    );
    const health = await getPhoneNumberHealth({ phoneNumberId: "pn", accessToken: "tok" });
    expect(health.quality_rating).toBe("YELLOW");
    expect(health.whatsapp_business_manager_messaging_limit).toBeUndefined();
  });

  it("still throws when the main lookup fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { message: "bad token", code: 190 } }, 401)));
    await expect(getPhoneNumberHealth({ phoneNumberId: "pn", accessToken: "tok" })).rejects.toThrow();
  });
});

describe("sendTypingIndicator", () => {
  let capturedUrl: string | null = null;
  let capturedInit: RequestInit | null = null;
  const BASE = { phoneNumberId: "pn-1", accessToken: "tok" } as const;

  beforeEach(() => {
    capturedUrl = null;
    capturedInit = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the read-status + typing_indicator envelope for the inbound wamid", async () => {
    await sendTypingIndicator({ ...BASE, messageId: "wamid.inbound-1" });
    expect(capturedUrl).toBe("https://graph.facebook.com/v21.0/pn-1/messages");
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.headers).toMatchObject({
      Authorization: "Bearer tok",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.inbound-1",
      typing_indicator: { type: "text" },
    });
  });

  it("surfaces Meta error messages so the caller can log them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: { message: "(#100) Invalid message id", code: 100 } }),
          { status: 400 },
        ),
      ),
    );
    await expect(
      sendTypingIndicator({ ...BASE, messageId: "wamid.bogus" }),
    ).rejects.toThrow("(#100) Invalid message id");
  });
});

describe("sendMediaMessage — payload shape", () => {
  interface CapturedMediaBody {
    type?: string;
    image?: Record<string, unknown>;
    video?: Record<string, unknown>;
    document?: Record<string, unknown>;
    audio?: Record<string, unknown>;
  }
  let captured: CapturedMediaBody | null = null;
  const BASE = {
    phoneNumberId: "test-phone",
    accessToken: "test-token",
    to: "1234567890",
    link: "https://cdn.example.com/file",
  } as const;

  beforeEach(() => {
    captured = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = init?.body ? (JSON.parse(init.body as string) as CapturedMediaBody) : null;
        return {
          ok: true,
          json: async () => ({ messages: [{ id: "wamid.TEST" }] }),
        } as Response;
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends image with a caption and no filename", async () => {
    await sendMediaMessage({ ...BASE, kind: "image", caption: "hello", filename: "x.png" });
    expect(captured?.type).toBe("image");
    expect(captured?.image).toEqual({ link: BASE.link, caption: "hello" });
    expect(captured?.image?.filename).toBeUndefined();
  });

  it("sends document with both caption and filename", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "document",
      caption: "invoice",
      filename: "invoice.pdf",
    });
    expect(captured?.type).toBe("document");
    expect(captured?.document).toEqual({
      link: BASE.link,
      caption: "invoice",
      filename: "invoice.pdf",
    });
  });

  it("sends audio with NO caption and NO filename (Meta rejects both)", async () => {
    await sendMediaMessage({
      ...BASE,
      kind: "audio",
      caption: "should be dropped",
      filename: "voice.ogg",
    });
    expect(captured?.type).toBe("audio");
    expect(captured?.audio).toEqual({ link: BASE.link });
  });

  it("throws when no link is provided", async () => {
    await expect(
      sendMediaMessage({ ...BASE, link: "", kind: "image" }),
    ).rejects.toThrow(/requires a link/);
  });
});

describe("uploadResumableMedia", () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  function jsonResponse(body: unknown, ok = true, status = 200): Response {
    return { ok, status, json: async () => body } as Response;
  }

  beforeEach(() => {
    calls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens a session then uploads the bytes and returns the handle", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url.includes("/uploads?")) {
          return jsonResponse({ id: "upload:SESSION123" });
        }
        return jsonResponse({ h: "2:HANDLE" });
      }),
    );

    const { handle } = await uploadResumableMedia({
      appId: "app-1",
      accessToken: "tok",
      fileName: "header.jpg",
      mimeType: "image/jpeg",
      bytes: new Uint8Array([1, 2, 3, 4]),
    });

    expect(handle).toBe("2:HANDLE");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("/app-1/uploads?");
    expect(calls[0].url).toContain("file_length=4");
    expect(calls[0].url).toContain("file_type=image%2Fjpeg");
    expect(calls[0].url).toContain("access_token=tok");
    expect(calls[1].url).toContain("/upload:SESSION123");
    const headers = calls[1].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("OAuth tok");
    expect(headers.file_offset).toBe("0");
  });

  it("throws if the session response has no id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));
    await expect(
      uploadResumableMedia({
        appId: "a",
        accessToken: "t",
        fileName: "h.png",
        mimeType: "image/png",
        bytes: new Uint8Array([0]),
      }),
    ).rejects.toThrow(/session id/);
  });

  it("throws if the upload response has no handle", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/uploads?") ? jsonResponse({ id: "upload:S" }) : jsonResponse({}),
      ),
    );
    await expect(
      uploadResumableMedia({
        appId: "a",
        accessToken: "t",
        fileName: "h.png",
        mimeType: "image/png",
        bytes: new Uint8Array([0]),
      }),
    ).rejects.toThrow(/file handle/);
  });
});

describe("recipient addressing (phone vs BSUID)", () => {
  let captured: Record<string, unknown> | null = null;
  const BASE = { phoneNumberId: "pn-1", accessToken: "tok" } as const;
  const BSUID = "US.13491208655302741918";
  const PARENT_BSUID = "US.ENT.11815799212886844830";

  beforeEach(() => {
    captured = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ messages: [{ id: "wamid.OK" }] }), {
          status: 200,
        });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("phone recipients keep the legacy envelope", () => {
    it("sendTextMessage uses to + recipient_type", async () => {
      await sendTextMessage({ ...BASE, to: "15551230000", text: "hi" });
      expect(captured).toMatchObject({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: "15551230000",
      });
      expect(captured).not.toHaveProperty("recipient");
    });

    it("sendMediaMessage uses to + recipient_type", async () => {
      await sendMediaMessage({
        ...BASE,
        to: "15551230000",
        kind: "image",
        link: "https://cdn.test/a.jpg",
      });
      expect(captured).toMatchObject({ to: "15551230000" });
      expect(captured).not.toHaveProperty("recipient");
    });

    it("sendTemplateMessage uses to + recipient_type", async () => {
      await sendTemplateMessage({ ...BASE, to: "15551230000", templateName: "hi" });
      expect(captured).toMatchObject({ to: "15551230000" });
      expect(captured).not.toHaveProperty("recipient");
    });
  });

  describe("BSUID recipients switch to Meta`s `recipient` field", () => {
    it("sendTextMessage sends recipient and drops to/recipient_type", async () => {
      await sendTextMessage({ ...BASE, to: BSUID, text: "hi" });
      expect(captured).toMatchObject({
        messaging_product: "whatsapp",
        recipient: BSUID,
        type: "text",
      });
      expect(captured).not.toHaveProperty("to");
      expect(captured).not.toHaveProperty("recipient_type");
    });

    it("sendMediaMessage sends recipient", async () => {
      await sendMediaMessage({
        ...BASE,
        to: BSUID,
        kind: "document",
        link: "https://cdn.test/a.pdf",
        filename: "a.pdf",
      });
      expect(captured).toMatchObject({ recipient: BSUID, type: "document" });
      expect(captured).not.toHaveProperty("to");
    });

    it("sendTemplateMessage sends recipient", async () => {
      await sendTemplateMessage({ ...BASE, to: BSUID, templateName: "hi" });
      expect(captured).toMatchObject({ recipient: BSUID, type: "template" });
      expect(captured).not.toHaveProperty("to");
    });

    it("accepts a parent BSUID too", async () => {
      await sendTextMessage({ ...BASE, to: PARENT_BSUID, text: "hi" });
      expect(captured).toMatchObject({ recipient: PARENT_BSUID });
      expect(captured).not.toHaveProperty("to");
    });

    it("leaves the rest of the payload untouched", async () => {
      await sendTextMessage({
        ...BASE,
        to: BSUID,
        text: "hi",
        contextMessageId: "wamid.PARENT",
      });
      expect(captured).toMatchObject({
        recipient: BSUID,
        text: { body: "hi" },
        context: { message_id: "wamid.PARENT" },
      });
    });
  });
});
