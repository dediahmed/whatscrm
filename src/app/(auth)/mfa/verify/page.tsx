'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MfaVerifyForm } from '@/components/auth/mfa-verify-form';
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
  MFA_SETUP_PATH,
} from '@/lib/auth/mfa';
import { createClient } from '@/lib/supabase/client';

export default function MfaVerifyPage() {
  return (
    <Suspense fallback={null}>
      <MfaVerifyPageInner />
    </Suspense>
  );
}

function MfaVerifyPageInner() {
  const searchParams = useSearchParams();
  const nextPath = safeNextPath(searchParams.get('next'), '/dashboard');
  const t = useTranslations('MfaPage.verify');
  const supabase = createClient();

  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const {
        data: { user },
        error: userErr,
      } = await supabase.auth.getUser();
      if (cancelled) return;
      if (userErr || !user) {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload so middleware sees cleared auth cookies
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
      if (!hasVerifiedFactor) {
        window.location.href = buildMfaRedirectPath(MFA_SETUP_PATH, nextPath);
        return;
      }

      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [nextPath, supabase]);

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
            <ShieldCheck className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-foreground">{t('title')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MfaVerifyForm
            allowSignOut
            onNoFactor={() => {
              window.location.href = buildMfaRedirectPath(
                MFA_SETUP_PATH,
                nextPath,
              );
            }}
            onVerified={() => {
              // Full-page load so middleware observes the AAL2 cookie immediately.
              window.location.href = nextPath;
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
