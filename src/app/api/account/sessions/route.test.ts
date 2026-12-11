import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getCurrentAccount = vi.fn();
const rpc = vi.fn();

vi.mock("@/lib/auth/account", () => {
  class UnauthorizedError extends Error {
    readonly status = 401;
  }
  class ForbiddenError extends Error {
    readonly status = 403;
  }
  return {
    getCurrentAccount: (...args: unknown[]) => getCurrentAccount(...args),
    UnauthorizedError,
    ForbiddenError,
    toErrorResponse: (err: unknown) => {
      if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
        return Response.json({ error: err.message }, { status: err.status });
      }
      return Response.json({ error: "Internal" }, { status: 500 });
    },
  };
});

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({ rpc }),
}));

const { GET, DELETE: DELETE_OTHERS } = await import("./route");
const { DELETE: DELETE_ONE } = await import("./[id]/route");

afterEach(() => {
  vi.clearAllMocks();
});

const SID_CURRENT = "11111111-1111-4111-8111-111111111111";
const SID_OTHER = "22222222-2222-4222-8222-222222222222";

function authedContext(sessionId = SID_CURRENT) {
  return {
    userId: "user-1",
    accountId: "acct-1",
    role: "agent",
    supabase: {
      auth: {
        getClaims: async () => ({
          data: { claims: { session_id: sessionId } },
        }),
        getSession: async () => ({ data: { session: null } }),
      },
    },
  };
}

describe("/api/account/sessions", () => {
  it("lists parsed user sessions and flags the current session", async () => {
    getCurrentAccount.mockResolvedValue(authedContext(SID_CURRENT));
    rpc.mockResolvedValue({
      data: [
        {
          id: SID_CURRENT,
          created_at: "2026-12-10T10:00:00Z",
          updated_at: "2026-12-11T12:00:00Z",
          refreshed_at: "2026-12-11T12:30:00Z",
          user_agent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36",
          ip: "203.0.113.10",
          aal: "aal2",
          factor_id: "fac-1",
          not_after: null,
        },
        {
          id: SID_OTHER,
          created_at: "2026-12-09T10:00:00Z",
          updated_at: "2026-12-09T11:00:00Z",
          refreshed_at: null,
          user_agent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
          ip: "198.51.100.4",
          aal: "aal2",
          factor_id: "fac-1",
          not_after: null,
        },
      ],
      error: null,
    });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("list_user_sessions", {
      p_user_id: "user-1",
    });
    expect(json.currentSessionId).toBe(SID_CURRENT);
    expect(json.sessions).toHaveLength(2);
    expect(json.sessions[0]).toMatchObject({
      id: SID_CURRENT,
      isCurrent: true,
      device: { browser: "Chrome", os: "Windows", deviceType: "desktop" },
    });
    expect(json.sessions[1]).toMatchObject({
      id: SID_OTHER,
      isCurrent: false,
      device: { browser: "Safari", os: "iOS", deviceType: "mobile" },
    });
  });

  it("revokes all other sessions while preserving the current one", async () => {
    getCurrentAccount.mockResolvedValue(authedContext(SID_CURRENT));
    rpc.mockResolvedValue({ data: 2, error: null });

    const res = await DELETE_OTHERS();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("revoke_other_user_sessions", {
      p_user_id: "user-1",
      p_current_session_id: SID_CURRENT,
    });
    expect(json).toEqual({ success: true, revokedCount: 2 });
  });

  it("revokes an individual session and flags whether it was the current session", async () => {
    getCurrentAccount.mockResolvedValue(authedContext(SID_CURRENT));
    rpc.mockResolvedValue({ data: true, error: null });

    const res = await DELETE_ONE(
      new NextRequest(`https://app.test/api/account/sessions/${SID_OTHER}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: SID_OTHER }) },
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("revoke_user_session", {
      p_user_id: "user-1",
      p_session_id: SID_OTHER,
    });
    expect(json).toEqual({ success: true, revokedCurrent: false });
  });

  it("rejects malformed session UUIDs with 400", async () => {
    getCurrentAccount.mockResolvedValue(authedContext(SID_CURRENT));

    const res = await DELETE_ONE(
      new NextRequest("https://app.test/api/account/sessions/not-a-uuid", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );

    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns 404 when revoking an absent session", async () => {
    getCurrentAccount.mockResolvedValue(authedContext(SID_CURRENT));
    rpc.mockResolvedValue({ data: false, error: null });

    const res = await DELETE_ONE(
      new NextRequest(`https://app.test/api/account/sessions/${SID_OTHER}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: SID_OTHER }) },
    );

    expect(res.status).toBe(404);
  });
});
