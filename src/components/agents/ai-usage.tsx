'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import {
  AudioLines,
  BarChart3,
  Bot,
  Clock,
  Mic,
  PencilLine,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/dashboard/skeleton';
import { BarChart } from '@/components/ui/bar-chart';
import { formatCompactNumber } from '@/lib/currency';
import type { ElevenLabsSubscription } from '@/lib/ai/elevenlabs';
import { parseISO } from 'date-fns';

interface VoiceUsageSummary {
  truncated?: boolean;
  totals: {
    calls: number;
    characters: number;
    stt_seconds: number;
    errors: number;
    fallbacks: number;
    avg_latency_ms: number;
  };
  by_source: {
    source: string;
    calls: number;
    characters: number;
    stt_seconds: number;
  }[];
  by_model: {
    model: string;
    calls: number;
    characters: number;
    stt_seconds: number;
  }[];
  daily: {
    date: string;
    characters: number;
    calls: number;
    stt_seconds: number;
  }[];
}

interface UsageResponse {
  window_days: number;
  truncated: boolean;
  totals: {
    calls: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  by_mode: {
    auto_reply: { calls: number; tokens: number };
    draft: { calls: number; tokens: number };
  };
  by_model: {
    model: string;
    provider: string;
    calls: number;
    tokens: number;
  }[];
  daily: { date: string; tokens: number; calls: number }[];
  voice?: VoiceUsageSummary;
}

interface VoiceSubscriptionResponse {
  configured: boolean;
  subscription: ElevenLabsSubscription | null;
}

const WINDOWS = [7, 30, 90] as const;

function tr(
  t: ReturnType<typeof useTranslations>,
  key: string,
  fallback: string,
  values?: Record<string, string | number | Date>,
): string {
  return t.has(key as never) ? t(key as never, values as never) : fallback;
}

/**
 * Token-spend & ElevenLabs voice-usage dashboard. Admin-only (spend is
 * billing-class), mirroring `ai_usage_log` / `ai_voice_usage_log` SELECT
 * policies and `GET /api/ai/usage`. Renders nothing for non-admins.
 */
export function AiUsageCard() {
  const t = useTranslations('Agents.usage');
  const locale = useLocale();
  const { accountId, accountRole, profileLoading } = useAuth();
  const canView = accountRole ? canEditSettings(accountRole) : false;

  const [days, setDays] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<UsageResponse | null>(null);
  const [voiceSub, setVoiceSub] = useState<VoiceSubscriptionResponse | null>(null);
  const loadedRef = useRef<string | null>(null);
  const loadedSubAccountRef = useRef<string | null>(null);

  const fetchUsage = useCallback(async (windowDays: number) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        days: String(windowDays),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      const res = await fetch(`/api/ai/usage?${params}`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? t('loadFailed'));
        setData(null);
        return;
      }
      setData(json as UsageResponse);
    } catch {
      toast.error(t('loadFailed'));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!canView || !accountId) return;
    // Refetch on account switch or window change.
    const key = `${accountId}:${days}`;
    if (loadedRef.current === key) return;
    loadedRef.current = key;
    void fetchUsage(days);
  }, [canView, accountId, days, fetchUsage]);

  useEffect(() => {
    if (!canView || !accountId) return;
    if (loadedSubAccountRef.current === accountId) return;
    loadedSubAccountRef.current = accountId;

    let active = true;
    fetch('/api/ai/voice/subscription', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: VoiceSubscriptionResponse | null) => {
        if (active && json) setVoiceSub(json);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canView, accountId]);

  if (profileLoading || !canView) return null;

  // The category label doubles as the data key so the chart tooltip
  // shows the translated series name.
  const tokensLabel = t('tokens');
  const chartData =
    data?.daily.map((d) => ({
      day: parseISO(d.date).toLocaleDateString(locale, { month: 'short', day: 'numeric' }),
      [tokensLabel]: d.tokens,
    })) ?? [];
  const hasSpend = (data?.totals.total_tokens ?? 0) > 0;

  const voice = data?.voice;
  const showVoice = Boolean(voiceSub?.configured || (voice?.totals.calls ?? 0) > 0);
  const voiceCharsLabel = tr(t, 'voiceCharacters', 'Characters');
  const voiceChartData =
    voice?.daily.map((d) => ({
      day: parseISO(d.date).toLocaleDateString(locale, { month: 'short', day: 'numeric' }),
      [voiceCharsLabel]: d.characters,
    })) ?? [];

  const sub = voiceSub?.subscription ?? null;
  const quotaPct =
    sub && sub.character_limit > 0
      ? Math.min(100, Math.round((sub.character_count / sub.character_limit) * 100))
      : null;
  const quotaBarClass =
    quotaPct == null
      ? 'bg-primary'
      : quotaPct >= 95
        ? 'bg-destructive'
        : quotaPct >= 80
          ? 'bg-amber-500'
          : 'bg-primary';

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <BarChart3 className="h-4 w-4 text-primary" /> {t('title')}
              </CardTitle>
              <CardDescription>
                {t('description')}
              </CardDescription>
            </div>
            <Select
              value={String(days)}
              onValueChange={(v) => setDays(Number(v))}
            >
              <SelectTrigger className="w-32 flex-shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WINDOWS.map((w) => (
                  <SelectItem key={w} value={String(w)}>
                    {t('window', { days: w })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {loading || !data ? (
            <Skeleton className="h-[220px] w-full" />
          ) : !hasSpend ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sm text-muted-foreground">
              <BarChart3 className="h-8 w-8 opacity-40" />
              <p>{t('empty', { days: data.window_days })}</p>
              <p className="text-xs">
                {t('emptyHint')}
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label={t('totalTokens')} value={formatCompactNumber(data.totals.total_tokens)} />
                <Stat label={t('llmCalls')} value={String(data.totals.calls)} />
                <Stat
                  label={t('autoReply')}
                  value={formatCompactNumber(data.by_mode.auto_reply.tokens)}
                  icon={Bot}
                />
                <Stat
                  label={t('drafts')}
                  value={formatCompactNumber(data.by_mode.draft.tokens)}
                  icon={PencilLine}
                />
              </div>

              <div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  {t('tokensPerDay')}
                </p>
                <BarChart
                  data={chartData}
                  index="day"
                  categories={[tokensLabel]}
                  colors={['violet']}
                  valueFormatter={(v) => formatCompactNumber(v)}
                  showLegend={false}
                  yAxisWidth={48}
                  className="h-[200px]"
                />
              </div>

              {data.by_model.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    {t('byModel')}
                  </p>
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {data.by_model.map((m) => (
                      <li
                        key={`${m.provider}:${m.model}`}
                        className="flex items-center justify-between px-3 py-2 text-sm"
                      >
                        <span className="min-w-0 truncate">
                          <span className="text-foreground">{m.model}</span>{' '}
                          <span className="text-xs text-muted-foreground">
                            ({m.provider})
                          </span>
                        </span>
                        <span className="flex-shrink-0 tabular-nums text-muted-foreground">
                          {t('modelCalls', {
                            tokens: formatCompactNumber(m.tokens),
                            count: m.calls,
                          })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {data.truncated && (
                <p className="text-xs text-muted-foreground">
                  {t('partialWindow')}
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {showVoice && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AudioLines className="h-4 w-4 text-primary" />
                  {tr(t, 'voiceTitle', 'Voice Usage (ElevenLabs)')}
                </CardTitle>
                <CardDescription>
                  {tr(
                    t,
                    'voiceDescription',
                    'Character synthesis, Scribe speech-to-text, and ElevenLabs quota consumption.',
                  )}
                </CardDescription>
              </div>
              {sub && (
                <Badge variant="outline" className="capitalize">
                  {sub.tier}
                </Badge>
              )}
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            {sub && quotaPct != null && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    {tr(t, 'voiceQuotaLabel', 'Monthly character quota')}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {sub.character_count.toLocaleString()} /{' '}
                    {sub.character_limit.toLocaleString()} ({quotaPct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all ${quotaBarClass}`}
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                {sub.next_character_count_reset_unix ? (
                  <p className="text-[11px] text-muted-foreground">
                    {tr(t, 'voiceQuotaResets', 'Resets {date}', {
                      date: new Date(
                        sub.next_character_count_reset_unix * 1000,
                      ).toLocaleDateString(locale),
                    })}
                  </p>
                ) : null}
              </div>
            )}

            {loading || !voice ? (
              <Skeleton className="h-[180px] w-full" />
            ) : voice.totals.calls === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-sm text-muted-foreground">
                <AudioLines className="h-8 w-8 opacity-40" />
                <p>
                  {tr(
                    t,
                    'voiceEmpty',
                    'No voice synthesis or transcription activity in the last {days} days.',
                    { days: data?.window_days ?? days },
                  )}
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat
                    label={tr(t, 'voiceCharsStat', 'Characters synthesized')}
                    value={formatCompactNumber(voice.totals.characters)}
                    icon={AudioLines}
                  />
                  <Stat
                    label={tr(t, 'voiceCallsStat', 'Voice & STT calls')}
                    value={String(voice.totals.calls)}
                    icon={PhoneCall}
                  />
                  <Stat
                    label={tr(t, 'voiceSttStat', 'Scribe STT audio')}
                    value={`${Math.round(voice.totals.stt_seconds)}s`}
                    icon={Mic}
                  />
                  <Stat
                    label={tr(t, 'voiceLatencyStat', 'Avg latency')}
                    value={`${voice.totals.avg_latency_ms} ms`}
                    hint={
                      voice.totals.errors + voice.totals.fallbacks > 0
                        ? tr(
                            t,
                            'voiceFallbacksErrors',
                            '{fallbacks} fallback · {errors} failed',
                            {
                              fallbacks: voice.totals.fallbacks,
                              errors: voice.totals.errors,
                            },
                          )
                        : undefined
                    }
                    icon={Clock}
                  />
                </div>

                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    {tr(t, 'voiceCharsPerDay', 'Characters synthesized per day')}
                  </p>
                  <BarChart
                    data={voiceChartData}
                    index="day"
                    categories={[voiceCharsLabel]}
                    colors={['blue']}
                    valueFormatter={(v) => formatCompactNumber(v)}
                    showLegend={false}
                    yAxisWidth={48}
                    className="h-[180px]"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {voice.by_source.length > 0 && (
                    <div>
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        {tr(t, 'voiceBySource', 'By source')}
                      </p>
                      <ul className="divide-y divide-border rounded-md border border-border">
                        {voice.by_source.map((s) => (
                          <li
                            key={s.source}
                            className="flex items-center justify-between px-3 py-2 text-sm"
                          >
                            <span className="capitalize text-foreground">
                              {s.source.replace(/_/g, ' ')}
                            </span>
                            <span className="tabular-nums text-xs text-muted-foreground">
                              {s.characters > 0
                                ? `${formatCompactNumber(s.characters)} chars · ${s.calls}`
                                : `${Math.round(s.stt_seconds)}s · ${s.calls}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {voice.by_model.length > 0 && (
                    <div>
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        {tr(t, 'voiceByModel', 'By model')}
                      </p>
                      <ul className="divide-y divide-border rounded-md border border-border">
                        {voice.by_model.map((m) => (
                          <li
                            key={m.model}
                            className="flex items-center justify-between px-3 py-2 text-sm"
                          >
                            <span className="font-mono text-xs text-foreground">
                              {m.model}
                            </span>
                            <span className="tabular-nums text-xs text-muted-foreground">
                              {m.characters > 0
                                ? `${formatCompactNumber(m.characters)} chars · ${m.calls}`
                                : `${Math.round(m.stt_seconds)}s · ${m.calls}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: typeof Bot;
}) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
        {value}
      </p>
      {hint && (
        <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
