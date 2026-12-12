'use client';

import {
  CheckCircle2,
  XCircle,
  Loader2,
  Zap,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { WhatsAppConfig as WhatsAppConfigType } from '@/types';
import type {
  ConnectionStatus,
  MetaErrorMeta,
  MetaFailure,
  RegistrationProbe,
  WabaSubscription,
} from './types';

// Step + code + trace id in small muted text, so a user can quote
// them to Meta support (issue #505). The step names are wire values
// from the route, shown verbatim.
function MetaErrorDetails({ meta }: { meta: MetaErrorMeta }) {
  const t = useTranslations('Settings.whatsapp');
  return (
    <div className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-muted-foreground break-all">
      <p>
        {t('metaErrorStep')}: <code>{meta.step}</code>
        {meta.code !== null && meta.code !== undefined && (
          <>
            {' · '}
            {t('metaErrorCode')}:{' '}
            <code>
              {meta.code}
              {meta.subcode !== null && meta.subcode !== undefined ? `/${meta.subcode}` : ''}
            </code>
          </>
        )}
        {meta.fbtrace_id && (
          <>
            {' · '}
            {t('metaErrorTrace')}: <code>{meta.fbtrace_id}</code>
          </>
        )}
      </p>
      {meta.message && (
        <p>
          {t('metaErrorMessage')}: {meta.message}
        </p>
      )}
      <p>{t('metaErrorDetailsHint')}</p>
    </div>
  );
}

interface StatusBannersProps {
  config: WhatsAppConfigType | null;
  canEditSettings: boolean;
  showResetBanner: boolean;
  resetting: boolean;
  onReset: () => void;
  saveFailure: MetaFailure | null;
  connectionStatus: ConnectionStatus;
  statusMessage: string;
  statusMeta: MetaErrorMeta | null;
  wabaSubscription: WabaSubscription | null;
  isRegistered: boolean;
  lastRegistrationError: string | null;
  verifyingRegistration: boolean;
  onVerifyRegistration: () => void;
  registrationProbe: RegistrationProbe | null;
}

export function StatusBanners({
  config,
  canEditSettings,
  showResetBanner,
  resetting,
  onReset,
  saveFailure,
  connectionStatus,
  statusMessage,
  statusMeta,
  wabaSubscription,
  isRegistered,
  lastRegistrationError,
  verifyingRegistration,
  onVerifyRegistration,
  registrationProbe,
}: StatusBannersProps) {
  const t = useTranslations('Settings.whatsapp');

  return (
    <>
      {/* Corrupted-token reset banner */}
      {showResetBanner && (
        <Alert className="bg-amber-950/40 border-amber-600/40">
          <div className="flex items-start gap-3">
            <AlertTriangle className="size-5 text-amber-400 mt-0.5 shrink-0" />
            <div className="flex-1">
              <AlertTitle className="text-amber-200 mb-1">
                {t('tokenCorrupted')}
              </AlertTitle>
              <AlertDescription className="text-amber-100/80 text-sm">
                {statusMessage}
              </AlertDescription>
              {canEditSettings && (
                <Button
                  onClick={onReset}
                  disabled={resetting}
                  size="sm"
                  className="mt-3 bg-amber-600 hover:bg-amber-700 text-white"
                >
                  {resetting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t('resetting')}
                    </>
                  ) : (
                    <>
                      <RotateCcw className="size-4" />
                      {t('resetConfig')}
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        </Alert>
      )}

      {/* Last save failed — why, which field, and what to quote to Meta */}
      {saveFailure && (
        <Alert className="bg-red-950/30 border-red-700/50">
          <div className="flex items-start gap-3">
            <XCircle className="size-5 text-red-400 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <AlertTitle className="text-red-200 mb-1">{t('lastSaveFailed')}</AlertTitle>
              <AlertDescription className="text-red-100/80 text-sm">
                {saveFailure.message}
              </AlertDescription>
              {saveFailure.meta && <MetaErrorDetails meta={saveFailure.meta} />}
            </div>
          </div>
        </Alert>
      )}

      {/* Connection Status */}
      <Alert className="bg-card border-border">
        <div className="flex items-center gap-2">
          {connectionStatus === 'connected' ? (
            <CheckCircle2 className="size-4 text-primary" />
          ) : (
            <XCircle className="size-4 text-red-500" />
          )}
          <AlertTitle className="text-foreground mb-0">
            {connectionStatus === 'connected' ? t('credentialsValid') : t('notConnected')}
          </AlertTitle>
        </div>
        <AlertDescription className="text-muted-foreground">
          {connectionStatus === 'connected'
            ? t('connectedDesc')
            : statusMessage ||
              t('notConnectedDesc')}
        </AlertDescription>
        {connectionStatus === 'connected' && wabaSubscription?.checked && (
          <p
            className={
              'mt-1 text-xs ' +
              (wabaSubscription.subscribed === false
                ? 'text-amber-300'
                : 'text-muted-foreground')
            }
          >
            {wabaSubscription.subscribed === false
              ? t('wabaNotSubscribed')
              : wabaSubscription.subscribed === true
                ? t('wabaSubscribed')
                : wabaSubscription.error}
          </p>
        )}
        {connectionStatus !== 'connected' && statusMeta && <MetaErrorDetails meta={statusMeta} />}
      </Alert>

      {/* Registration Status — the "is it actually live?" check.
          Credentials being valid is necessary but not sufficient;
          without a successful /register call the number won't
          receive inbound events. Surface this dimension separately
          so users don't trust a misleading green banner. */}
      {config && (
        <Alert
          className={
            isRegistered
              ? 'bg-emerald-950/30 border-emerald-700/50'
              : 'bg-amber-950/30 border-amber-700/50'
          }
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              {isRegistered ? (
                <CheckCircle2 className="size-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 text-amber-400" />
              )}
              <AlertTitle
                className={
                  'mb-0 ' + (isRegistered ? 'text-emerald-200' : 'text-amber-200')
                }
              >
                {isRegistered
                  ? t('registered')
                  : t('notRegistered')}
              </AlertTitle>
            </div>
            {canEditSettings && (
              <Button
                variant="outline"
                size="sm"
                onClick={onVerifyRegistration}
                disabled={verifyingRegistration}
                className="border-border bg-transparent text-foreground hover:bg-muted h-7"
              >
                {verifyingRegistration ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Zap className="size-3.5" />
                )}
                {t('verifyWithMeta')}
              </Button>
            )}
          </div>
          <AlertDescription className="text-muted-foreground mt-2 text-xs leading-relaxed">
            {isRegistered ? (
              <span
                dangerouslySetInnerHTML={{
                  __html: t('subscribedSince', {
                    date: config.registered_at
                      ? new Date(config.registered_at).toLocaleString()
                      : t('unknownDate'),
                  }),
                }}
              />
            ) : lastRegistrationError ? (
              <>
                {t('lastAttemptFailed')}
                <span className="text-red-300">
                  &quot;{lastRegistrationError}&quot;
                </span>
                . {t('retryHint')}
              </>
            ) : (
              <>{t('noRegistrationHint')}</>
            )}
          </AlertDescription>

          {registrationProbe && (
            <div className="mt-3 rounded border border-border bg-card/60 px-3 py-2 space-y-1.5 text-[11px]">
              <p className="font-medium text-foreground">
                {t('diagnosticLastRun')}
                <span className={registrationProbe.live ? 'text-emerald-400' : 'text-amber-400'}>
                  {registrationProbe.live ? t('live') : t('notLive')}
                </span>
              </p>
              <ul className="space-y-0.5 text-muted-foreground">
                {Object.entries(registrationProbe.checks).map(([k, v]) => (
                  <li key={k} className="flex items-center gap-1.5">
                    {v === true ? (
                      <CheckCircle2 className="size-3 text-emerald-400 shrink-0" />
                    ) : v === false ? (
                      <XCircle className="size-3 text-red-400 shrink-0" />
                    ) : (
                      <span className="size-3 rounded-full border border-border shrink-0" />
                    )}
                    <code className="text-muted-foreground">{k}</code>
                  </li>
                ))}
              </ul>
              {(registrationProbe.errors ?? []).length > 0 && (
                <ul className="pt-1 space-y-0.5 text-red-300">
                  {registrationProbe.errors?.map((e, i) => (
                    <li key={i}>• {e}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Alert>
      )}
    </>
  );
}
