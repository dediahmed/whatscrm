'use client';

import { useEffect, useState } from 'react';
import { Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface VerifiedTotpFactor {
  id: string;
  friendly_name?: string;
}

interface MfaVerifyFormProps {
  onVerified: () => void | Promise<void>;
  onNoFactor?: () => void;
  allowSignOut?: boolean;
  submitLabel?: string;
}

export function MfaVerifyForm({
  onVerified,
  onNoFactor,
  allowSignOut = false,
  submitLabel,
}: MfaVerifyFormProps) {
  const t = useTranslations('MfaPage.verify');
  const supabase = createClient();

  const [factors, setFactors] = useState<VerifiedTotpFactor[]>([]);
  const [selectedFactorId, setSelectedFactorId] = useState<string>('');
  const [loadingFactors, setLoadingFactors] = useState(true);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: listErr } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;
      if (listErr) {
        setError(listErr.message);
        setLoadingFactors(false);
        return;
      }
      const verified = (data?.totp ?? []).filter(
        (f) => f.status === 'verified',
      );
      if (verified.length === 0) {
        setLoadingFactors(false);
        onNoFactor?.();
        return;
      }
      setFactors(
        verified.map((f) => ({ id: f.id, friendly_name: f.friendly_name })),
      );
      setSelectedFactorId(verified[0].id);
      setLoadingFactors(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [onNoFactor, supabase]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\D/g, '');
    if (!selectedFactorId || cleaned.length !== 6) {
      setError(t('codeInvalid'));
      return;
    }

    setError(null);
    setVerifying(true);
    try {
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: selectedFactorId,
        code: cleaned,
      });

      if (verifyErr) {
        setError(verifyErr.message);
        setVerifying(false);
        return;
      }

      await onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('verifyFailed'));
      setVerifying(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload so middleware sees cleared auth cookies
    window.location.href = '/login';
  };

  if (loadingFactors) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t('loading')}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
            {error}
          </div>
        )}

        {factors.length > 1 && (
          <div className="space-y-2">
            <Label htmlFor="mfa-factor-select" className="text-muted-foreground">
              {t('chooseMethod')}
            </Label>
            <Select
              value={selectedFactorId}
              onValueChange={(v) => v && setSelectedFactorId(v)}
            >
              <SelectTrigger id="mfa-factor-select" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {factors.map((factor, idx) => (
                  <SelectItem key={factor.id} value={factor.id}>
                    {factor.friendly_name ||
                      t('defaultFactorName', { index: idx + 1 })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="mfa-verify-code" className="text-muted-foreground">
            {t('codeLabel')}
          </Label>
          <Input
            id="mfa-verify-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => {
              setError(null);
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            }}
            disabled={verifying || !selectedFactorId}
            autoFocus
            required
            className="text-center font-mono text-lg tracking-[0.35em]"
          />
        </div>

        <Button
          type="submit"
          disabled={verifying || !selectedFactorId || code.length !== 6}
          className="h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90"
        >
          {verifying ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t('verifying')}
            </>
          ) : (
            <>
              <ShieldCheck className="size-4" />
              {submitLabel ?? t('submit')}
            </>
          )}
        </Button>
      </form>

      {allowSignOut && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => void handleSignOut()}
          disabled={signingOut || verifying}
          className="w-full text-muted-foreground hover:text-foreground"
        >
          {signingOut ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <LogOut className="size-4" />
          )}
          {t('signOutOtherAccount')}
        </Button>
      )}
    </div>
  );
}
