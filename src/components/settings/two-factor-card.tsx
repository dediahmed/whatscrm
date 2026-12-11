'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { MfaEnrollFlow } from '@/components/auth/mfa-enroll-flow';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface TotpFactorItem {
  id: string;
  friendly_name?: string;
  created_at: string;
  status: string;
}

export function TwoFactorCard() {
  const t = useTranslations('Settings.security.twoFactor');
  const locale = useLocale();
  const supabase = createClient();

  const [factors, setFactors] = useState<TotpFactorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<TotpFactorItem | null>(
    null,
  );
  const [removing, setRemoving] = useState(false);

  const loadFactors = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) {
      setLoadError(error.message);
      setLoading(false);
      return;
    }
    const verified = (data?.totp ?? []).filter((f) => f.status === 'verified');
    setFactors(verified);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void loadFactors();
  }, [loadFactors]);

  const handleConfirmRemove = async () => {
    if (!pendingRemove || factors.length <= 1) return;
    setRemoving(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({
        factorId: pendingRemove.id,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(t('removedToast'));
      setPendingRemove(null);
      await loadFactors();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('removeFailed'));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                {t('title')}
                <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  {t('requiredBadge')}
                </span>
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                {t('description')}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEnrollOpen(true)}
            >
              <Plus className="size-4" />
              {t('addAuthenticator')}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('loading')}
            </div>
          ) : loadError ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
              <span>{loadError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadFactors()}
              >
                {t('retry')}
              </Button>
            </div>
          ) : factors.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noneFound')}</p>
          ) : (
            <>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {factors.map((factor, idx) => (
                  <li
                    key={factor.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <KeyRound className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {factor.friendly_name ||
                              t('defaultName', { index: idx + 1 })}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            {t('activeBadge')}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t('addedOn', {
                            date: new Date(factor.created_at).toLocaleDateString(
                              locale,
                              {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                              },
                            ),
                          })}
                        </p>
                      </div>
                    </div>

                    {factors.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setPendingRemove(factor)}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                        {t('remove')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>

              <p className="text-xs text-muted-foreground">
                {factors.length === 1 ? t('lastFactorHint') : t('multiFactorHint')}
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('enrollTitle')}</DialogTitle>
            <DialogDescription>{t('enrollDesc')}</DialogDescription>
          </DialogHeader>
          <MfaEnrollFlow
            showFriendlyName
            defaultFriendlyName={t('backupDefaultName', {
              index: factors.length + 1,
            })}
            onCancel={() => setEnrollOpen(false)}
            onVerified={async () => {
              toast.success(t('addedToast'));
              setEnrollOpen(false);
              await loadFactors();
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open && !removing) setPendingRemove(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('removeTitle')}</DialogTitle>
            <DialogDescription>
              {t('removeDesc', {
                name:
                  pendingRemove?.friendly_name ||
                  t('defaultName', { index: 1 }),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setPendingRemove(null)}
              disabled={removing}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmRemove()}
              disabled={removing}
            >
              {removing && <Loader2 className="size-4 animate-spin" />}
              {t('confirmRemove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
