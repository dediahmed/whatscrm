import { safeNextPath } from "./callback";

export const MFA_SETUP_PATH = "/mfa/setup";
export const MFA_VERIFY_PATH = "/mfa/verify";

export const PROTECTED_DASHBOARD_PATHS = [
  "/dashboard",
  "/inbox",
  "/contacts",
  "/pipelines",
  "/broadcasts",
  "/automations",
  "/flows",
  "/agents",
  "/notifications",
  "/settings",
] as const;

export interface MfaFactorLike {
  status?: string | null;
}

export interface MfaAalLike {
  currentLevel?: string | null;
  nextLevel?: string | null;
}

export function getMfaStatus(
  user: { factors?: MfaFactorLike[] | null } | null | undefined,
  aalData: MfaAalLike | null | undefined,
): { hasVerifiedFactor: boolean; isAal2: boolean } {
  const hasVerifiedFactor = Boolean(
    user?.factors?.some((factor) => factor.status === "verified") ||
      aalData?.nextLevel === "aal2",
  );
  const isAal2 = hasVerifiedFactor && aalData?.currentLevel === "aal2";
  return { hasVerifiedFactor, isAal2 };
}

export function isProtectedAppPath(pathname: string): boolean {
  return PROTECTED_DASHBOARD_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isAuthEntryPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password"
  );
}

/**
 * Returns true for internal app API routes that rely on a user session cookie
 * (excluding public/webhook/cron/API-key endpoints).
 */
export function isSessionApiRoute(pathname: string): boolean {
  if (!pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/api/v1/")) return false;
  if (pathname.startsWith("/api/whatsapp/webhook")) return false;
  if (pathname === "/api/automations/cron") return false;
  if (pathname === "/api/flows/cron") return false;
  if (/^\/api\/invitations\/[^/]+\/peek$/.test(pathname)) return false;
  return true;
}

export function buildMfaRedirectPath(
  mfaPath: typeof MFA_SETUP_PATH | typeof MFA_VERIFY_PATH,
  nextPath: string,
): string {
  const safe = safeNextPath(nextPath, "/dashboard");
  if (safe === "/dashboard") return mfaPath;
  return `${mfaPath}?next=${encodeURIComponent(safe)}`;
}

/**
 * Resolve where an already-authenticated user should be routed under mandatory
 * 2-step authentication. Returns `null` when the request should proceed.
 */
export function resolveAuthenticatedMfaRedirect(opts: {
  pathname: string;
  search: string;
  hasVerifiedFactor: boolean;
  isAal2: boolean;
}): string | null {
  const { pathname, search, hasVerifiedFactor, isAal2 } = opts;
  const searchParams = new URLSearchParams(search);
  const mfaTarget = hasVerifiedFactor ? MFA_VERIFY_PATH : MFA_SETUP_PATH;

  if (isAuthEntryPath(pathname)) {
    const inviteToken = searchParams.get("invite");
    const destination =
      inviteToken && (pathname === "/login" || pathname === "/signup")
        ? `/join/${encodeURIComponent(inviteToken)}`
        : "/dashboard";
    if (!isAal2) {
      return buildMfaRedirectPath(mfaTarget, destination);
    }
    return destination;
  }

  if (pathname === MFA_SETUP_PATH) {
    const requestedNext = safeNextPath(searchParams.get("next"), "/dashboard");
    if (isAal2) return requestedNext;
    if (hasVerifiedFactor) {
      return buildMfaRedirectPath(MFA_VERIFY_PATH, requestedNext);
    }
    return null;
  }

  if (pathname === MFA_VERIFY_PATH) {
    const requestedNext = safeNextPath(searchParams.get("next"), "/dashboard");
    if (isAal2) return requestedNext;
    if (!hasVerifiedFactor) {
      return buildMfaRedirectPath(MFA_SETUP_PATH, requestedNext);
    }
    return null;
  }

  if (isProtectedAppPath(pathname) || pathname.startsWith("/join/")) {
    if (!isAal2) {
      const requested = safeNextPath(`${pathname}${search}`, "/dashboard");
      return buildMfaRedirectPath(mfaTarget, requested);
    }
  }

  return null;
}
