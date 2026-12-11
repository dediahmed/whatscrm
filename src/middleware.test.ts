import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// --- Scenario knobs the mock reads -----------------------------------------
// `mockUser`         — what getUser() resolves to (a refreshed session ⇒ user,
//                      or null for the logged-out path).
// `refreshedCookies` — cookies Supabase writes via setAll() during getUser(),
//                      i.e. the freshly *rotated* auth token. The whole point
//                      of the test is that these must survive onto whatever
//                      response the middleware returns — including redirects.
let mockUser: { id: string; factors?: Array<{ status: string }> } | null = null;
let mockAal: {
  currentLevel: string | null;
  nextLevel: string | null;
} = { currentLevel: "aal2", nextLevel: "aal2" };
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => ({
    auth: {
      // Mirrors real auth-js: an expired access token is transparently
      // refreshed inside getUser(), which rotates the refresh token and
      // pushes the new cookies through setAll() before resolving.
      getUser: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return { data: { user: mockUser } };
      },
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: mockUser ? mockAal : { currentLevel: null, nextLevel: null },
          error: null,
        }),
      },
    },
  }),
}));

// Imported after the mock is registered.
const { middleware } = await import("./middleware");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  mockAal = { currentLevel: "aal2", nextLevel: "aal2" };
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("middleware — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login"),
    );

    // Redirect to /dashboard…
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    // …and the rotated cookie MUST ride along, otherwise the browser keeps
    // replaying the now-consumed refresh token and the session wedges until
    // the user manually clears cookies.
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("carries the rotated token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    // Even on the logged-out path getUser() may emit cookie writes (e.g.
    // clearing a dead session); those must not be dropped on the redirect.
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in aal2 user on a protected page", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    // No redirect — the normal NextResponse.next() already carries cookies.
    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});

describe("middleware — mandatory 2-step authentication (AAL2)", () => {
  it("redirects an un-enrolled user from /dashboard to /mfa/setup and preserves rotated cookies", async () => {
    mockUser = { id: "user-1", factors: [] };
    mockAal = { currentLevel: "aal1", nextLevel: "aal1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(new NextRequest("https://app.test/dashboard"));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/mfa/setup");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("redirects an enrolled aal1 user from /settings?tab=security to /mfa/verify preserving next", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    mockAal = { currentLevel: "aal1", nextLevel: "aal2" };

    const res = await middleware(
      new NextRequest("https://app.test/settings?tab=security"),
    );

    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/mfa/verify");
    expect(location.searchParams.get("next")).toBe("/settings?tab=security");
  });

  it("allows an aal1 user with verified factor on /mfa/verify and /reset-password", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    mockAal = { currentLevel: "aal1", nextLevel: "aal2" };

    const verifyRes = await middleware(
      new NextRequest("https://app.test/mfa/verify"),
    );
    expect(verifyRes.headers.get("location")).toBeNull();

    const resetRes = await middleware(
      new NextRequest("https://app.test/reset-password"),
    );
    expect(resetRes.headers.get("location")).toBeNull();
  });

  it("redirects unauthenticated visitors off /mfa/setup and /mfa/verify to /login", async () => {
    mockUser = null;

    const setupRes = await middleware(
      new NextRequest("https://app.test/mfa/setup"),
    );
    expect(new URL(setupRes.headers.get("location")!).pathname).toBe("/login");

    const verifyRes = await middleware(
      new NextRequest("https://app.test/mfa/verify"),
    );
    expect(new URL(verifyRes.headers.get("location")!).pathname).toBe("/login");
  });

  it("returns 403 JSON for session API routes when session is still aal1", async () => {
    mockUser = { id: "user-1", factors: [{ status: "verified" }] };
    mockAal = { currentLevel: "aal1", nextLevel: "aal2" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/api/account/sessions"),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "mfa_required" });
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});

describe("middleware — every dashboard route requires a session", () => {
  // Read the route group rather than hard-coding a list, so a new page added
  // under src/app/(dashboard)/ fails here until it is added to
  // protectedPaths. /flows, /agents and /notifications were missed that way
  // and rendered a broken page to signed-out visitors instead of redirecting.
  const dashboardRoutes = readdirSync(join(__dirname, "app", "(dashboard)"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it("finds the dashboard route group", () => {
    expect(dashboardRoutes).toContain("/dashboard");
  });

  it.each(dashboardRoutes)("redirects a signed-out visitor from %s to /login", async (route) => {
    mockUser = null;

    const res = await middleware(new NextRequest(`https://app.test${route}`));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});
