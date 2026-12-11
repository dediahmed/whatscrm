'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MfaEnrollFlow } from '@/components/auth/mfa-enroll-flow';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { safeNextPath } from '@/lib/auth/callback';
import {
  buildMfaRedirectPath,
  getMfaStatus,
  MFA_VERIFY_PATH,
} from '@/lib/auth/mfa';
import { createClient } from '@/lib/supabase/client';

export default function MfaSetupPage() {
  return (
    <Suspense fallback={null}>
      <MfaSetupPageInner />
    </Suspense>
  );
}

function MfaSetupPageInner() {
  const searchParams = useSearchParams();
  const nextPath = safeNextPath(searchParams.get('next'), '/dashboard');
  const t = useTranslations('MfaPage.setup');
  const supabase = createClient();

  const [ready, setReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const {
        data: { user },
        error: userErr,
      } = await supabase.auth.getUser();
      if (cancelled) return;
      if (userErr || !user) {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload so middleware runs with clean state
        window.location.href = '/login';
        return;
      }

      const { data: aalData } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (cancelled) return;

      const { hasVerifiedFactor, isAal2 } = getMfaStatus(user, aalData);
      if (isAal2) {
        window.location.href = nextPath;
        return;
      }
      if (hasVerifiedFactor) {
        window.location.href = buildMfaRedirectPath(MFA_VERIFY_PATH, nextPath);
        return;
      }

      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [nextPath, supabase]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login';
  };

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <ShieldAlert className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-foreground">{t('title')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('description')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <MfaEnrollFlow
            onVerified={() => {
              // Full-page load so Next middleware observes the newly written AAL2 cookie.
              window.location.href = nextPath;
            }}
          />

          <Button
            type="button"
            variant="ghost"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="w-full text-muted-foreground hover:text-foreground"
          >
            {signingOut ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <LogOut className="size-4" />
            )}
            {t('signOut')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
