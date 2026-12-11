import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import {
  getMfaStatus,
  isSessionApiRoute,
  MFA_SETUP_PATH,
  MFA_VERIFY_PATH,
  resolveAuthenticatedMfaRedirect,
} from '@/lib/auth/mfa'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  const pathname = request.nextUrl.pathname

  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  const protectedPaths = ['/dashboard', '/inbox', '/contacts', '/pipelines', '/broadcasts', '/automations', '/flows', '/agents', '/notifications', '/settings']

  // Unauthenticated visitors cannot access dashboard pages, MFA gates, or WhatsApp APIs.
  if (
    !user &&
    (protectedPaths.some((path) => pathname.startsWith(path)) ||
      pathname === MFA_SETUP_PATH ||
      pathname === MFA_VERIFY_PATH)
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  if (!user && pathname.startsWith('/api/whatsapp/') &&
      pathname !== '/api/whatsapp/webhook') {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  // Signed-in users must complete mandatory 2-step authentication (AAL2)
  // before accessing protected routes, invite acceptance, or session APIs.
  if (user) {
    let aalData: { currentLevel?: string | null; nextLevel?: string | null } | null = null
    if (supabase.auth.mfa?.getAuthenticatorAssuranceLevel) {
      const aalRes = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (!aalRes.error) {
        aalData = aalRes.data
      }
    }
    const { hasVerifiedFactor, isAal2 } = getMfaStatus(user, aalData)

    if (isSessionApiRoute(pathname) && !isAal2) {
      return withRefreshedCookies(
        NextResponse.json(
          { error: 'Two-factor authentication required', code: 'mfa_required' },
          { status: 403 }
        )
      )
    }

    const mfaRedirect = resolveAuthenticatedMfaRedirect({
      pathname,
      search: request.nextUrl.search,
      hasVerifiedFactor,
      isAal2,
    })
    if (mfaRedirect) {
      return withRefreshedCookies(
        NextResponse.redirect(new URL(mfaRedirect, request.url))
      )
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
