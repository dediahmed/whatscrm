'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import {
  buildGoogleSheetsExampleCsv,
  GOOGLE_SHEETS_ATTRIBUTES,
  GOOGLE_SHEETS_EXAMPLE_HEADERS,
  GOOGLE_SHEETS_EXAMPLE_ROWS,
} from '@/lib/integrations/google-sheets-parser';
import type { GoogleSheetsSyncSummary } from '@/lib/integrations/google-sheets-sync';
import type { Pipeline } from '@/types';
import { formatCurrency } from '@/lib/currency';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import { GatedButton } from '@/components/ui/gated-button';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  ShoppingBag,
  Unlink,
} from 'lucide-react';

export interface GoogleSheetsStatusPayload {
  oauthConfigured: boolean;
  redirectUri: string;
  connected: boolean;
  googleEmail: string | null;
  spreadsheetId: string | null;
  spreadsheetName: string | null;
  sheetName: string | null;
  pipelineId: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: 'success' | 'partial' | 'error' | null;
  lastSyncError: string | null;
  lastSyncSummary: GoogleSheetsSyncSummary | null;
}

interface SpreadsheetOption {
  id: string;
  name: string;
  modifiedTime?: string;
}

interface SheetTabOption {
  sheetId: number;
  title: string;
  index: number;
}

interface GoogleSheetsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: GoogleSheetsStatusPayload | null;
  onStatusUpdated: (next: GoogleSheetsStatusPayload) => void;
  onSynced: () => void;
}

export function GoogleSheetsModal(props: GoogleSheetsModalProps) {
  if (!props.open) return null;
  return (
    <GoogleSheetsModalInner
      key={`${props.status?.connected ?? false}-${props.status?.spreadsheetId ?? 'none'}`}
      {...props}
    />
  );
}

function GoogleSheetsModalInner({
  open,
  onOpenChange,
  status,
  onStatusUpdated,
  onSynced,
}: GoogleSheetsModalProps) {
  const t = useTranslations('Contacts.googleSheets');
  const tGate = useTranslations('GatedButton');
  const locale = useLocale();
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();
  const canConfigure = useCan('edit-settings');
  const canSync = useCan('send-messages');

  const [spreadsheets, setSpreadsheets] = useState<SpreadsheetOption[]>([]);
  const [loadingSpreadsheets, setLoadingSpreadsheets] = useState(
    Boolean(status?.connected && canConfigure),
  );
  const [spreadsheetInput, setSpreadsheetInput] = useState(
    status?.spreadsheetId ?? '',
  );
  const [sheetTabs, setSheetTabs] = useState<SheetTabOption[]>([]);
  const [loadingTabs, setLoadingTabs] = useState(false);
  const [sheetName, setSheetName] = useState(status?.sheetName ?? '');
  const [pipelineId, setPipelineId] = useState<string>(
    status?.pipelineId ?? 'auto',
  );
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);

  const [savingConfig, setSavingConfig] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [copiedHeaders, setCopiedHeaders] = useState(false);

  const loadTabs = useCallback(
    async (idOrUrl: string) => {
      if (!idOrUrl.trim()) return;
      setLoadingTabs(true);
      try {
        const res = await fetch(
          `/api/integrations/google-sheets/spreadsheets?spreadsheetId=${encodeURIComponent(idOrUrl.trim())}`,
          { cache: 'no-store' },
        );
        const body = (await res.json().catch(() => ({}))) as {
          meta?: {
            spreadsheetId: string;
            title: string;
            sheets: SheetTabOption[];
          };
          error?: string;
        };
        if (!res.ok || !body.meta) {
          toast.error(body.error || t('loadTabsFailed'));
          return;
        }
        setSheetTabs(body.meta.sheets);
        if (
          body.meta.sheets.length > 0 &&
          !body.meta.sheets.some((s) => s.title === sheetName)
        ) {
          setSheetName(body.meta.sheets[0].title);
        }
      } catch {
        toast.error(t('loadTabsFailed'));
      } finally {
        setLoadingTabs(false);
      }
    },
    [sheetName, t],
  );

  useEffect(() => {
    if (!open) return;

    if (accountId) {
      supabase
        .from('pipelines')
        .select('*')
        .eq('account_id', accountId)
        .order('created_at')
        .then(({ data }) => {
          if (data) setPipelines(data as Pipeline[]);
        });
    }

    if (status?.connected && canConfigure) {
      fetch('/api/integrations/google-sheets/spreadsheets', {
        cache: 'no-store',
      })
        .then((r) => r.json())
        .then((body: { spreadsheets?: SpreadsheetOption[] }) => {
          if (Array.isArray(body.spreadsheets)) {
            setSpreadsheets(body.spreadsheets);
          }
        })
        .catch(() => {})
        .finally(() => setLoadingSpreadsheets(false));

      if (status.spreadsheetId) {
        void loadTabs(status.spreadsheetId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status?.connected, status?.spreadsheetId, accountId, canConfigure]);

  const refreshStatus = async () => {
    const res = await fetch('/api/integrations/google-sheets/status', {
      cache: 'no-store',
    });
    if (res.ok) {
      const next = (await res.json()) as GoogleSheetsStatusPayload;
      onStatusUpdated(next);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spreadsheetInput.trim()) {
      toast.error(t('spreadsheetRequired'));
      return;
    }
    setSavingConfig(true);
    try {
      const res = await fetch('/api/integrations/google-sheets/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spreadsheetInput: spreadsheetInput.trim(),
          sheetName: sheetName.trim() || undefined,
          pipelineId: pipelineId === 'auto' ? null : pipelineId,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        spreadsheetId?: string;
        sheetName?: string;
        sheets?: SheetTabOption[];
        error?: string;
      };
      if (!res.ok) {
        toast.error(body.error || t('saveFailed'));
        return;
      }
      if (Array.isArray(body.sheets)) setSheetTabs(body.sheets);
      if (body.spreadsheetId) setSpreadsheetInput(body.spreadsheetId);
      if (body.sheetName) setSheetName(body.sheetName);
      await refreshStatus();
      toast.success(t('configSaved'));
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/integrations/google-sheets/sync', {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as {
        summary?: GoogleSheetsSyncSummary;
        error?: string;
      };
      await refreshStatus();
      if (!res.ok || !body.summary) {
        toast.error(body.error || t('syncFailed'));
        return;
      }
      const s = body.summary;
      toast.success(
        t('syncSuccessToast', {
          contactsCreated: s.contactsCreated,
          contactsUpdated: s.contactsUpdated,
          ordersCreated: s.ordersCreated,
        }),
      );
      onSynced();
    } catch {
      toast.error(t('syncFailed'));
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      const res = await fetch('/api/integrations/google-sheets/config', {
        method: 'DELETE',
      });
      if (!res.ok) {
        toast.error(t('disconnectFailed'));
        return;
      }
      setSpreadsheets([]);
      setSheetTabs([]);
      setSpreadsheetInput('');
      setSheetName('');
      setConfirmDisconnect(false);
      await refreshStatus();
      toast.success(t('disconnectedToast'));
    } catch {
      toast.error(t('disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  };

  const handleCopyRedirect = async () => {
    if (!status?.redirectUri) return;
    try {
      await navigator.clipboard.writeText(status.redirectUri);
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  const handleCopyHeaders = async () => {
    try {
      await navigator.clipboard.writeText(
        GOOGLE_SHEETS_EXAMPLE_HEADERS.join('\t'),
      );
      setCopiedHeaders(true);
      toast.success(t('headersCopied'));
      setTimeout(() => setCopiedHeaders(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  const handleDownloadExample = () => {
    const csv = buildGoogleSheetsExampleCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'whatscrm-contacts-orders-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const summary = status?.lastSyncSummary;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(92vh,780px)] flex-col gap-0 overflow-hidden border-border/80 bg-popover p-0 text-popover-foreground sm:max-w-3xl">
        <div className="shrink-0 border-b border-border/80 px-6 pt-6 pb-4">
          <DialogHeader className="gap-1">
            <DialogTitle className="flex items-center gap-2 text-lg text-popover-foreground">
              <FileSpreadsheet className="size-5 text-emerald-500" />
              {t('title')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('description')}
            </DialogDescription>
          </DialogHeader>
        </div>

        <Tabs
          defaultValue="sync"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="shrink-0 border-b border-border/60 px-6 pt-3">
            <TabsList>
              <TabsTrigger value="sync">{t('tabConnect')}</TabsTrigger>
              <TabsTrigger value="template">{t('tabTemplate')}</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent
            value="sync"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5"
          >
            {status && !status.oauthConfigured && (
              <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
                <div className="flex items-start gap-2 font-medium text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{t('oauthMissingTitle')}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t('oauthMissingDesc')}
                </p>
                <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all">
                    {status.redirectUri}
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleCopyRedirect}
                    className="h-7 shrink-0 px-2 text-xs"
                  >
                    {copiedRedirect ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    {copiedRedirect ? t('copied') : t('copy')}
                  </Button>
                </div>
              </div>
            )}

            {/* Connection card */}
            <div className="rounded-xl border border-border bg-card/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <span>{t('googleAccountTitle')}</span>
                    {status?.connected && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="size-3" />
                        {t('connectedBadge')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {status?.connected
                      ? t('connectedAs', {
                          email: status.googleEmail || t('unknownEmail'),
                        })
                      : t('notConnectedDesc')}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {status?.connected ? (
                    <>
                      {canConfigure && (
                        <>
                          <a
                            href="/api/integrations/google-sheets/auth"
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
                          >
                            <ExternalLink className="size-3.5" />
                            {t('reconnectBtn')}
                          </a>
                          {confirmDisconnect ? (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                onClick={handleDisconnect}
                                disabled={disconnecting}
                              >
                                {disconnecting && (
                                  <Loader2 className="size-3.5 animate-spin" />
                                )}
                                {t('confirmDisconnect')}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmDisconnect(false)}
                                disabled={disconnecting}
                              >
                                {t('cancel')}
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDisconnect(true)}
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Unlink className="size-3.5" />
                              {t('disconnectBtn')}
                            </Button>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <GatedButton
                      canAct={canConfigure && Boolean(status?.oauthConfigured)}
                      gateReason={
                        !canConfigure
                          ? tGate('reasons.editSettings')
                          : t('oauthMissingShort')
                      }
                      onClick={() => {
                        window.location.href =
                          '/api/integrations/google-sheets/auth';
                      }}
                      className="bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      <ExternalLink className="size-4" />
                      {t('connectOAuthBtn')}
                    </GatedButton>
                  )}
                </div>
              </div>
            </div>

            {/* Sheet picker & target pipeline config */}
            {status?.connected && (
              <form
                onSubmit={handleSaveConfig}
                className="space-y-4 rounded-xl border border-border bg-card/60 p-4"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-medium text-foreground">
                    {t('sheetConfigTitle')}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {t('sheetConfigDesc')}
                  </p>
                </div>

                {spreadsheets.length > 0 && canConfigure && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">
                      {t('pickSpreadsheetLabel')}
                    </Label>
                    <Select
                      value={
                        spreadsheets.some((s) => s.id === spreadsheetInput)
                          ? spreadsheetInput
                          : ''
                      }
                      onValueChange={(val) => {
                        if (!val) return;
                        setSpreadsheetInput(val);
                        void loadTabs(val);
                      }}
                      disabled={loadingSpreadsheets || savingConfig}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={t('pickSpreadsheetPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {spreadsheets.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="gs-spreadsheet-input"
                      className="text-xs text-muted-foreground"
                    >
                      {t('spreadsheetUrlLabel')}
                    </Label>
                    <Input
                      id="gs-spreadsheet-input"
                      value={spreadsheetInput}
                      onChange={(e) => setSpreadsheetInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      disabled={!canConfigure || savingConfig}
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void loadTabs(spreadsheetInput)}
                      disabled={
                        !canConfigure || loadingTabs || !spreadsheetInput.trim()
                      }
                    >
                      {loadingTabs && (
                        <Loader2 className="size-3.5 animate-spin" />
                      )}
                      {t('loadTabsBtn')}
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">
                      {t('sheetTabLabel')}
                    </Label>
                    {sheetTabs.length > 0 ? (
                      <Select
                        value={sheetName}
                        onValueChange={(v) => v && setSheetName(v)}
                        disabled={!canConfigure || savingConfig}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Sheet1" />
                        </SelectTrigger>
                        <SelectContent>
                          {sheetTabs.map((tab) => (
                            <SelectItem key={tab.sheetId} value={tab.title}>
                              {tab.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={sheetName}
                        onChange={(e) => setSheetName(e.target.value)}
                        placeholder="Sheet1"
                        disabled={!canConfigure || savingConfig}
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">
                      {t('ordersPipelineLabel')}
                    </Label>
                    <Select
                      value={pipelineId}
                      onValueChange={(v) => v && setPipelineId(v)}
                      disabled={!canConfigure || savingConfig}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">
                          {t('ordersPipelineAuto')}
                        </SelectItem>
                        {pipelines.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {canConfigure && (
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={savingConfig || !spreadsheetInput.trim()}
                    >
                      {savingConfig && (
                        <Loader2 className="size-4 animate-spin" />
                      )}
                      {t('saveSheetBtn')}
                    </Button>
                  </div>
                )}
              </form>
            )}

            {/* Sync / Refresh status & results */}
            {status?.connected && status.spreadsheetId && (
              <div className="space-y-4 rounded-xl border border-border bg-card/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-foreground">
                      {status.spreadsheetName || status.spreadsheetId}
                      {status.sheetName ? ` · ${status.sheetName}` : ''}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {status.lastSyncedAt
                        ? t('lastSyncedAt', {
                            time: new Date(status.lastSyncedAt).toLocaleString(
                              locale,
                              { dateStyle: 'medium', timeStyle: 'short' },
                            ),
                          })
                        : t('neverSynced')}
                    </p>
                  </div>

                  <GatedButton
                    canAct={canSync}
                    gateReason={tGate('reasons.addOrImportContacts')}
                    onClick={() => void handleSync()}
                    disabled={syncing}
                    className="bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    <RefreshCw
                      className={`size-4 ${syncing ? 'animate-spin' : ''}`}
                    />
                    {syncing ? t('syncingBtn') : t('syncNowBtn')}
                  </GatedButton>
                </div>

                {status.lastSyncStatus === 'error' && status.lastSyncError && (
                  <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-400">
                    {status.lastSyncError}
                  </div>
                )}

                {summary && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-lg border border-border bg-background/60 p-2.5">
                        <div className="text-[11px] text-muted-foreground">
                          {t('statContactsCreated')}
                        </div>
                        <div className="mt-0.5 text-lg font-semibold text-emerald-500">
                          {summary.contactsCreated}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-2.5">
                        <div className="text-[11px] text-muted-foreground">
                          {t('statContactsUpdated')}
                        </div>
                        <div className="mt-0.5 text-lg font-semibold text-foreground">
                          {summary.contactsUpdated}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-2.5">
                        <div className="text-[11px] text-muted-foreground">
                          {t('statOrdersCreated')}
                        </div>
                        <div className="mt-0.5 text-lg font-semibold text-primary">
                          {summary.ordersCreated}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-2.5">
                        <div className="text-[11px] text-muted-foreground">
                          {t('statOrdersUpdated')}
                        </div>
                        <div className="mt-0.5 text-lg font-semibold text-foreground">
                          {summary.ordersUpdated}
                        </div>
                      </div>
                    </div>

                    {summary.newOrders.length > 0 && (
                      <div className="space-y-2 rounded-lg border border-border bg-background/50 p-3">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                          <ShoppingBag className="size-3.5 text-primary" />
                          {t('newOrdersHeading', {
                            count: summary.ordersCreated,
                          })}
                        </div>
                        <ul className="divide-y divide-border/70 text-xs">
                          {summary.newOrders.map((ord) => (
                            <li
                              key={ord.orderId}
                              className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-[11px] text-primary">
                                  {ord.orderId}
                                </span>
                                <span className="mx-1.5 text-muted-foreground">
                                  ·
                                </span>
                                <span className="font-medium text-foreground">
                                  {ord.title}
                                </span>
                                <span className="ml-2 text-muted-foreground">
                                  ({ord.contactName || ord.phone})
                                </span>
                              </div>
                              <span className="font-medium text-foreground tabular-nums">
                                {formatCurrency(
                                  ord.amount,
                                  ord.currency || defaultCurrency,
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {summary.invalidRows > 0 && (
                      <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                        <div className="font-medium">
                          {t('invalidRowsWarning', {
                            count: summary.invalidRows,
                          })}
                        </div>
                        <ul className="space-y-0.5 font-mono text-[11px]">
                          {summary.invalidDetails.slice(0, 5).map((item) => (
                            <li key={`${item.rowNumber}-${item.phone}`}>
                              {t('invalidRowLine', {
                                row: item.rowNumber,
                                reason: item.reason,
                              })}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent
            value="template"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/60 p-4">
              <div className="space-y-0.5">
                <h3 className="text-sm font-medium text-foreground">
                  {t('templateCardTitle')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t('templateCardDesc')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCopyHeaders}
                >
                  {copiedHeaders ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  {copiedHeaders ? t('copied') : t('copyHeadersBtn')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleDownloadExample}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  <Download className="size-3.5" />
                  {t('downloadTemplateBtn')}
                </Button>
              </div>
            </div>

            {/* Expected columns reference table */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t('expectedColumnsTitle')}
              </h4>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/60 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t('colHeader')}</th>
                      <th className="px-3 py-2 font-medium">{t('colType')}</th>
                      <th className="px-3 py-2 font-medium">{t('colExample')}</th>
                      <th className="px-3 py-2 font-medium">{t('colBehavior')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {GOOGLE_SHEETS_ATTRIBUTES.map((attr) => (
                      <tr key={attr.column} className="bg-background/40">
                        <td className="px-3 py-2 font-mono font-medium text-foreground">
                          {attr.column}
                        </td>
                        <td className="px-3 py-2">
                          {attr.required ? (
                            <span className="inline-flex rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
                              {t('required')}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              {t('optional')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                          {attr.example}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {t(`columns.${attr.descriptionKey}`)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Sample rows spreadsheet grid */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t('sampleRowsTitle')}
              </h4>
              <p className="text-xs text-muted-foreground">
                {t('sampleRowsHint')}
              </p>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-border bg-muted text-foreground">
                    <tr>
                      <th className="w-8 border-r border-border px-2 py-1.5 text-center text-muted-foreground">
                        #
                      </th>
                      {GOOGLE_SHEETS_EXAMPLE_HEADERS.map((h) => (
                        <th
                          key={h}
                          className="border-r border-border px-2.5 py-1.5 font-semibold whitespace-nowrap last:border-r-0"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {GOOGLE_SHEETS_EXAMPLE_ROWS.map((row, rIdx) => (
                      <tr key={rIdx} className="bg-background/50">
                        <td className="border-r border-border px-2 py-1.5 text-center text-muted-foreground">
                          {rIdx + 2}
                        </td>
                        {row.map((val, cIdx) => (
                          <td
                            key={cIdx}
                            className="border-r border-border px-2.5 py-1.5 whitespace-nowrap text-muted-foreground last:border-r-0"
                          >
                            {val}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
