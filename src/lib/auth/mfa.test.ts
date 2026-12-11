import { describe, expect, it } from "vitest";
import {
  buildMfaRedirectPath,
  getMfaStatus,
  isSessionApiRoute,
  MFA_SETUP_PATH,
  MFA_VERIFY_PATH,
  resolveAuthenticatedMfaRedirect,
} from "./mfa";

describe("getMfaStatus", () => {
  it("detects un-enrolled users", () => {
    expect(
      getMfaStatus({ factors: [] }, { currentLevel: "aal1", nextLevel: "aal1" }),
    ).toEqual({ hasVerifiedFactor: false, isAal2: false });
  });

  it("ignores unverified factors", () => {
    expect(
      getMfaStatus(
        { factors: [{ status: "unverified" }] },
        { currentLevel: "aal1", nextLevel: "aal1" },
      ),
    ).toEqual({ hasVerifiedFactor: false, isAal2: false });
  });

  it("treats aal1 with verified factor as requiring verification", () => {
    expect(
      getMfaStatus(
        { factors: [{ status: "verified" }] },
        { currentLevel: "aal1", nextLevel: "aal2" },
      ),
    ).toEqual({ hasVerifiedFactor: true, isAal2: false });
  });

  it("grants aal2 only when both verified factor and currentLevel aal2 hold", () => {
    expect(
      getMfaStatus(
        { factors: [{ status: "verified" }] },
        { currentLevel: "aal2", nextLevel: "aal2" },
      ),
    ).toEqual({ hasVerifiedFactor: true, isAal2: true });
  });
});

describe("isSessionApiRoute", () => {
  it("guards user-session API endpoints including /api/account/sessions", () => {
    expect(isSessionApiRoute("/api/account/sessions")).toBe(true);
    expect(isSessionApiRoute("/api/account/sessions/abc")).toBe(true);
    expect(isSessionApiRoute("/api/whatsapp/send")).toBe(true);
    expect(isSessionApiRoute("/api/invitations/tok/redeem")).toBe(true);
  });

  it("skips public/webhook/cron/API-key endpoints", () => {
    expect(isSessionApiRoute("/api/v1/messages")).toBe(false);
    expect(isSessionApiRoute("/api/whatsapp/webhook")).toBe(false);
    expect(isSessionApiRoute("/api/automations/cron")).toBe(false);
    expect(isSessionApiRoute("/api/flows/cron")).toBe(false);
    expect(isSessionApiRoute("/api/invitations/tok/peek")).toBe(false);
  });
});

describe("resolveAuthenticatedMfaRedirect", () => {
  it("routes aal1 user without factor from /dashboard to /mfa/setup", () => {
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: "/dashboard",
        search: "",
        hasVerifiedFactor: false,
        isAal2: false,
      }),
    ).toBe(MFA_SETUP_PATH);
  });

  it("preserves deep path + query across mandatory /mfa/verify redirect", () => {
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: "/settings",
        search: "?tab=security",
        hasVerifiedFactor: true,
        isAal2: false,
      }),
    ).toBe(`${MFA_VERIFY_PATH}?next=%2Fsettings%3Ftab%3Dsecurity`);
  });

  it("redirects signed-in aal1 user off /login?invite=tok through MFA preserving invite destination", () => {
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: "/login",
        search: "?invite=tok123",
        hasVerifiedFactor: true,
        isAal2: false,
      }),
    ).toBe(`${MFA_VERIFY_PATH}?next=%2Fjoin%2Ftok123`);
  });

  it("keeps verified user on /mfa/verify and prevents accessing /mfa/setup", () => {
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: MFA_SETUP_PATH,
        search: "?next=%2Finbox",
        hasVerifiedFactor: true,
        isAal2: false,
      }),
    ).toBe(`${MFA_VERIFY_PATH}?next=%2Finbox`);
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: MFA_VERIFY_PATH,
        search: "?next=%2Finbox",
        hasVerifiedFactor: true,
        isAal2: false,
      }),
    ).toBeNull();
  });

  it("redirects completed aal2 users off MFA pages to safe next destination", () => {
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: MFA_VERIFY_PATH,
        search: "?next=%2Fcontacts",
        hasVerifiedFactor: true,
        isAal2: true,
      }),
    ).toBe("/contacts");
    expect(
      resolveAuthenticatedMfaRedirect({
        pathname: MFA_SETUP_PATH,
        search: "?next=//evil.example",
        hasVerifiedFactor: true,
        isAal2: true,
      }),
    ).toBe("/dashboard");
  });

  it("omits ?next=/dashboard to keep MFA URLs clean", () => {
    expect(buildMfaRedirectPath(MFA_VERIFY_PATH, "/dashboard")).toBe(
      MFA_VERIFY_PATH,
    );
  });
});
