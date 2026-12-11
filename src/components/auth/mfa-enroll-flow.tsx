'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface MfaEnrollFlowProps {
  defaultFriendlyName?: string;
  showFriendlyName?: boolean;
  submitLabel?: string;
  cancelLabel?: string;
  onVerified: () => void | Promise<void>;
  onCancel?: () => void;
}

export function MfaEnrollFlow({
  defaultFriendlyName = 'Authenticator app',
  showFriendlyName = false,
  submitLabel,
  cancelLabel,
  onVerified,
  onCancel,
}: MfaEnrollFlowProps) {
  const t = useTranslations('MfaPage.enroll');
  const supabase = createClient();

  const [friendlyName, setFriendlyName] = useState(defaultFriendlyName);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [initializing, setInitializing] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verifiedRef = useRef(false);
  const activeFactorRef = useRef<string | null>(null);

  const startEnrollment = useCallback(
    async (label: string) => {
      setInitializing(true);
      setError(null);
      setCode('');
      verifiedRef.current = false;

      try {
        // Remove any lingering unverified TOTP factors so repeated attempts
        // don't trip Supabase Auth's per-user factor cap.
        const { data: listed } = await supabase.auth.mfa.listFactors();
        const unverified = (listed?.all ?? []).filter(
          (f) => f.factor_type === 'totp' && f.status === 'unverified',
        );
        for (const f of unverified) {
          await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
        }

        const { data, error: enrollErr } = await supabase.auth.mfa.enroll({
          factorType: 'totp',
          issuer: 'wacrm',
          friendlyName: label.trim() || defaultFriendlyName,
        });

        if (enrollErr || !data) {
          setError(enrollErr?.message ?? t('enrollFailed'));
          return;
        }

        activeFactorRef.current = data.id;
        setFactorId(data.id);
        setQrCode(data.totp.qr_code);
        setSecret(data.totp.secret);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('enrollFailed'));
      } finally {
        setInitializing(false);
      }
    },
    [defaultFriendlyName, supabase, t],
  );

  useEffect(() => {
    void startEnrollment(defaultFriendlyName);
    return () => {
      const pendingId = activeFactorRef.current;
      if (pendingId && !verifiedRef.current) {
        void supabase.auth.mfa.unenroll({ factorId: pendingId }).catch(() => {});
      }
    };
    // Intentionally initialize once on mount; manual regeneration calls startEnrollment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopySecret = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t('copyFailed'));
    }
  };

  const handleCancel = async () => {
    if (!onCancel) return;
    setCanceling(true);
    const pendingId = activeFactorRef.current;
    if (pendingId && !verifiedRef.current) {
      await supabase.auth.mfa.unenroll({ factorId: pendingId }).catch(() => {});
      activeFactorRef.current = null;
    }
    setCanceling(false);
    onCancel();
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\D/g, '');
    if (!factorId || cleaned.length !== 6) {
      setError(t('codeInvalid'));
      return;
    }

    setError(null);
    setVerifying(true);
    try {
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code: cleaned,
      });

      if (verifyErr) {
        setError(verifyErr.message);
        setVerifying(false);
        return;
      }

      verifiedRef.current = true;
      activeFactorRef.current = null;
      await onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('verifyFailed'));
      setVerifying(false);
    }
  };

  if (initializing) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t('preparing')}
      </div>
    );
  }

  return (
    <form onSubmit={handleVerify} className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {showFriendlyName && (
        <div className="space-y-1.5">
          <Label htmlFor="mfa-friendly-name" className="text-foreground">
            {t('friendlyNameLabel')}
          </Label>
          <div className="flex gap-2">
            <Input
              id="mfa-friendly-name"
              value={friendlyName}
              onChange={(e) => setFriendlyName(e.target.value)}
              placeholder={t('friendlyNamePlaceholder')}
              maxLength={48}
              disabled={verifying}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => void startEnrollment(friendlyName)}
              disabled={verifying}
              title={t('regenerateQr')}
              aria-label={t('regenerateQr')}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {qrCode ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-muted/40 p-4 text-center">
          <p className="text-xs text-muted-foreground">{t('scanHint')}</p>
          {/* Solid white backing keeps dark QR modules readable in dark mode. */}
          <div className="inline-block rounded-xl bg-white p-3 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG data URL returned by Supabase MFA enroll */}
            <img
              src={qrCode}
              alt={t('qrAlt')}
              className="h-44 w-44"
            />
          </div>

          {secret && (
            <div className="w-full space-y-1 text-left">
              <p className="text-xs font-medium text-muted-foreground">
                {t('manualKeyLabel')}
              </p>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all">
                  {secret}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCopySecret}
                  className="h-7 shrink-0 px-2 text-xs"
                >
                  {copied ? (
                    <>
                      <Check className="size-3.5 text-emerald-500" />
                      {t('copied')}
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" />
                      {t('copy')}
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => void startEnrollment(friendlyName)}
          >
            <RefreshCw className="size-4" />
            {t('retry')}
          </Button>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="mfa-enroll-code" className="text-foreground">
          {t('codeLabel')}
        </Label>
        <Input
          id="mfa-enroll-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          disabled={verifying || !factorId}
          autoFocus
          required
          className="text-center font-mono text-lg tracking-[0.35em]"
        />
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => void handleCancel()}
            disabled={verifying || canceling}
          >
            {cancelLabel ?? t('cancel')}
          </Button>
        )}
        <Button
          type="submit"
          disabled={verifying || !factorId || code.length !== 6}
          className={onCancel ? '' : 'h-10 w-full'}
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
      </div>
    </form>
  );
}
