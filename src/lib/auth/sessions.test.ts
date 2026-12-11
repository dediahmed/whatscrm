import { describe, expect, it } from "vitest";
import {
  decodeJwtClaims,
  getCurrentSessionId,
  parseUserAgent,
} from "./sessions";

describe("parseUserAgent", () => {
  it("parses Chrome on Windows", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toEqual({
      browser: "Chrome",
      os: "Windows",
      deviceType: "desktop",
    });
  });

  it("parses Edge before Chrome when Edg/ is present", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      ),
    ).toEqual({
      browser: "Edge",
      os: "Windows",
      deviceType: "desktop",
    });
  });

  it("parses iPhone Safari as mobile iOS", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({
      browser: "Safari",
      os: "iOS",
      deviceType: "mobile",
    });
  });

  it("parses iPad as tablet iPadOS", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({
      browser: "Safari",
      os: "iPadOS",
      deviceType: "tablet",
    });
  });

  it("handles missing or empty User-Agent gracefully", () => {
    expect(parseUserAgent(null)).toEqual({
      browser: "Unknown browser",
      os: "Unknown OS",
      deviceType: "unknown",
    });
  });
});

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

describe("decodeJwtClaims & getCurrentSessionId", () => {
  it("extracts session_id and aal from a JWT payload", () => {
    const token = fakeJwt({
      sub: "u-1",
      session_id: "sess-123",
      aal: "aal2",
    });
    expect(decodeJwtClaims(token)).toEqual({
      sub: "u-1",
      session_id: "sess-123",
      aal: "aal2",
    });
  });

  it("returns null on malformed JWT strings", () => {
    expect(decodeJwtClaims("not-a-jwt")).toBeNull();
    expect(decodeJwtClaims(null)).toBeNull();
  });

  it("prefers getClaims() and falls back to getSession()", async () => {
    expect(
      await getCurrentSessionId({
        auth: {
          getClaims: async () => ({
            data: { claims: { session_id: "from-claims" } },
          }),
          getSession: async () => ({
            data: { session: { access_token: fakeJwt({ session_id: "old" }) } },
          }),
        },
      }),
    ).toBe("from-claims");

    expect(
      await getCurrentSessionId({
        auth: {
          getSession: async () => ({
            data: {
              session: { access_token: fakeJwt({ session_id: "from-session" }) },
            },
          }),
        },
      }),
    ).toBe("from-session");
  });
});
