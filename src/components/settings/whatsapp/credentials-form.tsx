'use client';

import {
  Eye,
  EyeOff,
  Copy,
  Loader2,
  Zap,
  RotateCcw,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import type { WhatsAppConfig as WhatsAppConfigType } from '@/types';
import { MASKED_TOKEN } from './types';

interface CredentialsFormProps {
  config: WhatsAppConfigType | null;
  canEditSettings: boolean;
  profileLoading: boolean;
  phoneNumberId: string;
  setPhoneNumberId: (value: string) => void;
  wabaId: string;
  setWabaId: (value: string) => void;
  accessToken: string;
  setAccessToken: (value: string) => void;
  showToken: boolean;
  setShowToken: (value: boolean) => void;
  tokenEdited: boolean;
  setTokenEdited: (value: boolean) => void;
  verifyToken: string;
  setVerifyToken: (value: string) => void;
  verifyEdited: boolean;
  setVerifyEdited: (value: boolean) => void;
  pin: string;
  setPin: (value: string) => void;
  webhookUrl: string;
  onCopyWebhookUrl: () => void;
  mirrorMedia: boolean;
  savingMirror: boolean;
  onToggleMirrorMedia: (next: boolean) => void;
  saving: boolean;
  testing: boolean;
  resetting: boolean;
  onSave: () => void;
  onTestConnection: () => void;
  onReset: () => void;
}

export function CredentialsForm({
  config,
  canEditSettings,
  profileLoading,
  phoneNumberId,
  setPhoneNumberId,
  wabaId,
  setWabaId,
  accessToken,
  setAccessToken,
  showToken,
  setShowToken,
  tokenEdited,
  setTokenEdited,
  verifyToken,
  setVerifyToken,
  verifyEdited,
  setVerifyEdited,
  pin,
  setPin,
  webhookUrl,
  onCopyWebhookUrl,
  mirrorMedia,
  savingMirror,
  onToggleMirrorMedia,
  saving,
  testing,
  resetting,
  onSave,
  onTestConnection,
  onReset,
}: CredentialsFormProps) {
  const t = useTranslations('Settings.whatsapp');

  return (
    <>
      {/* API Credentials */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('apiCredentialsTitle')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('apiCredentialsDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t('phoneNumberId')}</Label>
            <Input
              placeholder={t('phoneNumberIdPlaceholder')}
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              disabled={!canEditSettings || profileLoading}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-muted-foreground">{t('wabaId')}</Label>
            <Input
              placeholder={t('wabaIdPlaceholder')}
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              disabled={!canEditSettings || profileLoading}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-muted-foreground">{t('accessToken')}</Label>
            <div className="relative">
              <Input
                type={showToken ? 'text' : 'password'}
                placeholder={t('accessTokenPlaceholder')}
                value={accessToken}
                onChange={(e) => {
                  setAccessToken(e.target.value);
                  setTokenEdited(true);
                }}
                onFocus={() => {
                  if (accessToken === MASKED_TOKEN) {
                    setAccessToken('');
                    setTokenEdited(true);
                  }
                }}
                disabled={!canEditSettings || profileLoading}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10"
              />
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                disabled={!canEditSettings || profileLoading}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
              >
                {showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {config && !tokenEdited && (
              <p className="text-xs text-muted-foreground">
                {t('tokenHidden')}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label className="text-muted-foreground">{t('webhookVerifyToken')}</Label>
            <Input
              placeholder={t('webhookVerifyTokenPlaceholder')}
              value={verifyToken}
              onChange={(e) => {
                setVerifyToken(e.target.value);
                setVerifyEdited(true);
              }}
              onFocus={() => {
                if (verifyToken === MASKED_TOKEN) {
                  setVerifyToken('');
                  setVerifyEdited(true);
                }
              }}
              disabled={!canEditSettings || profileLoading}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
            />
            <p className="text-xs text-muted-foreground">
              {config?.verify_token && !verifyEdited
                ? t('webhookVerifyTokenSaved')
                : t('webhookVerifyTokenHint')}
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-muted-foreground">
              {t('twoStepPin')}
              <span className="ml-1 text-muted-foreground">{t('optional')}</span>
            </Label>
            <Input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder={t('pinPlaceholder')}
              value={pin}
              onChange={(e) =>
                setPin(e.target.value.replace(/\D/g, '').slice(0, 6))
              }
              disabled={!canEditSettings || profileLoading}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground tracking-widest"
            />
            <p className="text-xs text-muted-foreground leading-relaxed">
              <span dangerouslySetInnerHTML={{ __html: t('pinHint') }} />
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Webhook URL */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('webhookTitle')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('webhookDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t('webhookUrl')}</Label>
            <div className="flex gap-2">
              <Input
                readOnly
                value={webhookUrl}
                className="bg-muted border-border text-muted-foreground font-mono text-sm"
              />
              <Button
                variant="outline"
                size="icon"
                onClick={onCopyWebhookUrl}
                className="shrink-0 border-border text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <Copy className="size-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Attachment retention. Only meaningful once a number is
          connected, since it governs what the webhook does with
          inbound media. */}
      {config && (
        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('mediaTitle')}</CardTitle>
            <CardDescription className="text-muted-foreground">
              {t('mediaDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('mirrorInbound')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('mirrorInboundDesc')}
                </p>
                {!mirrorMedia && (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-500">
                    {t('mirrorInboundOffWarning')}
                  </p>
                )}
              </div>
              <Switch
                checked={mirrorMedia}
                onCheckedChange={onToggleMirrorMedia}
                disabled={savingMirror || !canEditSettings}
                aria-label={t('mirrorInbound')}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap gap-3">
        {canEditSettings && (
          <Button
            onClick={onSave}
            disabled={saving}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('saving')}
              </>
            ) : (
              t('saveConfig')
            )}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={onTestConnection}
          disabled={testing || !config}
          className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
        >
          {testing ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t('testing')}
            </>
          ) : (
            <>
              <Zap className="size-4" />
              {t('testConnection')}
            </>
          )}
        </Button>
        {canEditSettings && config && (
          <Button
            variant="outline"
            onClick={onReset}
            disabled={resetting}
            className="border-red-900 text-red-400 hover:text-red-300 hover:bg-red-950/40"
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
    </>
  );
}
