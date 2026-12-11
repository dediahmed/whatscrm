'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Globe,
  Loader2,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import type { DeviceType, EnrichedSession } from '@/lib/auth/sessions';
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

function DeviceIcon({ type }: { type: DeviceType }) {
  if (type === 'mobile') return <Smartphone className="size-4" />;
  if (type === 'tablet') return <Tablet className="size-4" />;
  if (type === 'unknown') return <Globe className="size-4" />;
  return <Monitor className="size-4" />;
}

export function SessionsCard() {
  const t = useTranslations('Settings.profile');
  const tDevices = useTranslations('Settings.security.sessions');
  const locale = useLocale();
  const supabase = createClient();

  const [sessions, setSessions] = useState<EnrichedSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pendingRevoke, setPendingRevoke] = useState<EnrichedSession | null>(
    null,
  );
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const [openGlobal, setOpenGlobal] = useState(false);
  const [signingOutGlobal, setSigningOutGlobal] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/account/sessions', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as {
        sessions?: EnrichedSession[];
        error?: string;
      };
      if (!res.ok) {
        setLoadError(body.error ?? tDevices('loadFailed'));
        return;
      }
      setSessions(Array.isArray(body.sessions) ? body.sessions : []);
    } catch {
      setLoadError(tDevices('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [tDevices]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const otherSessionsCount = useMemo(
    () => sessions.filter((s) => !s.isCurrent).length,
    [sessions],
  );

  const formatTimestamp = (iso: string | null) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleString(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  const handleRevokeSession = async () => {
    if (!pendingRevoke) return;
    const target = pendingRevoke;
    setRevokingId(target.id);
    try {
      const res = await fetch(`/api/account/sessions/${target.id}`, {
        method: 'DELETE',
      });
      const body = (await res.json().catch(() => ({}))) as {
        revokedCurrent?: boolean;
        error?: string;
      };
      if (!res.ok) {
        toast.error(body.error ?? tDevices('revokeFailed'));
        return;
      }

      if (body.revokedCurrent || target.isCurrent) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload after current session revocation
        window.location.href = '/login';
        return;
      }

      setSessions((prev) => prev.filter((s) => s.id !== target.id));
      setPendingRevoke(null);
      toast.success(tDevices('revokedToast'));
    } catch {
      toast.error(tDevices('revokeFailed'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const res = await fetch('/api/account/sessions', { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as {
        revokedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(body.error ?? tDevices('revokeFailed'));
        return;
      }
      setConfirmRevokeOthers(false);
      toast.success(
        tDevices('revokedOthersToast', { count: body.revokedCount ?? 0 }),
      );
      await loadSessions();
    } catch {
      toast.error(tDevices('revokeFailed'));
    } finally {
      setRevokingOthers(false);
    }
  };

  const onConfirmGlobal = async () => {
    setSigningOutGlobal(true);
    try {
      // scope: 'global' revokes every refresh token for this user
      // across all devices; the next auth-state change on this tab
      // triggers the usual redirect.
      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) {
        toast.error(t('signOutFailed', { message: error.message }));
        return;
      }
      window.location.href = '/login';
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('unknownError');
      toast.error(msg);
    } finally {
      setSigningOutGlobal(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-foreground">
                <Monitor className="size-4 text-primary" />
                {tDevices('title')}
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                {tDevices('description')}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void loadSessions()}
              disabled={loading}
            >
              <RefreshCw
                className={`size-4 ${loading ? 'animate-spin' : ''}`}
              />
              {tDevices('refresh')}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {tDevices('loading')}
            </div>
          ) : loadError ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
              <span>{loadError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadSessions()}
              >
                {tDevices('retry')}
              </Button>
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tDevices('empty')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {sessions.map((session) => (
                <li
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                      <DeviceIcon type={session.device.deviceType} />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">
                          {tDevices('deviceTitle', {
                            browser: session.device.browser,
                            os: session.device.os,
                          })}
                        </span>
                        {session.isCurrent && (
                          <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                            {tDevices('thisDevice')}
                          </span>
                        )}
                        {session.aal === 'aal2' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck className="size-3" />
                            {tDevices('mfaVerified')}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        <span>
                          {session.ip
                            ? tDevices('ipLabel', { ip: session.ip })
                            : tDevices('ipUnavailable')}
                        </span>
                        <span>
                          {tDevices('lastActive', {
                            time: formatTimestamp(session.lastActiveAt),
                          })}
                        </span>
                        <span>
                          {tDevices('signedIn', {
                            time: formatTimestamp(session.created_at),
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingRevoke(session)}
                    disabled={revokingId === session.id}
                    className="border-border text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    {tDevices('revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {otherSessionsCount > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmRevokeOthers(true)}
              >
                <LogOut className="size-4" />
                {tDevices('signOutOthers', { count: otherSessionsCount })}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpenGlobal(true)}
            >
              <LogOut className="size-4" />
              {t('signOutAll')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => {
          if (!open && !revokingId) setPendingRevoke(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tDevices('revokeConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {pendingRevoke?.isCurrent
                ? tDevices('revokeCurrentDesc')
                : tDevices('revokeOtherDesc', {
                    device: pendingRevoke
                      ? tDevices('deviceTitle', {
                          browser: pendingRevoke.device.browser,
                          os: pendingRevoke.device.os,
                        })
                      : '',
                  })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setPendingRevoke(null)}
              disabled={revokingId !== null}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleRevokeSession()}
              disabled={revokingId !== null}
            >
              {revokingId !== null && (
                <Loader2 className="size-4 animate-spin" />
              )}
              {tDevices('revokeConfirmBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmRevokeOthers}
        onOpenChange={(open) => {
          if (!open && !revokingOthers) setConfirmRevokeOthers(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tDevices('signOutOthersTitle')}</DialogTitle>
            <DialogDescription>
              {tDevices('signOutOthersDesc', { count: otherSessionsCount })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmRevokeOthers(false)}
              disabled={revokingOthers}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleRevokeOthers()}
              disabled={revokingOthers}
            >
              {revokingOthers && <Loader2 className="size-4 animate-spin" />}
              {tDevices('signOutOthersConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={openGlobal} onOpenChange={setOpenGlobal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('signOutConfirmTitle')}</DialogTitle>
            <DialogDescription>{t('signOutConfirmDesc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpenGlobal(false)}
              disabled={signingOutGlobal}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              onClick={onConfirmGlobal}
              disabled={signingOutGlobal}
            >
              {signingOutGlobal ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('signingOut')}
                </>
              ) : (
                t('signOutEverywhere')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
