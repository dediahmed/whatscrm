'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  AudioLines,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  FALLBACK_ELEVENLABS_MODELS,
  clampVoiceSettings,
  type ElevenLabsModelOption,
  type ElevenLabsSubscription,
  type ElevenLabsVoiceOption,
  type ElevenLabsVoiceSettings,
} from '@/lib/ai/elevenlabs';
import type { AutoReplyVoiceMode, PublicAiVoiceConfig } from '@/lib/ai/voice-config';

const MASKED_KEY = '••••••••••••••••';
const DEFAULT_PREVIEW_TEXT =
  '[warm] Hi there! Thanks for reaching out — I can help you with your order right away.';

function tr(
  t: ReturnType<typeof useTranslations>,
  key: string,
  fallback: string,
  values?: Record<string, string | number | Date>,
): string {
  return t.has(key as never) ? t(key as never, values as never) : fallback;
}

export function AiVoiceCard({
  accountId,
  canEdit,
}: {
  accountId: string | null;
  canEdit: boolean;
}) {
  const t = useTranslations('Settings.aiVoice');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const [isActive, setIsActive] = useState(false);
  const [modelId, setModelId] = useState('eleven_v4_turbo');
  const [voiceId, setVoiceId] = useState('');
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceSettings, setVoiceSettings] = useState<ElevenLabsVoiceSettings>(() =>
    clampVoiceSettings(null),
  );
  const [maxChars, setMaxChars] = useState(800);
  const [audioTagsEnabled, setAudioTagsEnabled] = useState(true);
  const [transcribeInbound, setTranscribeInbound] = useState(true);
  const [autoReplyVoiceMode, setAutoReplyVoiceMode] =
    useState<AutoReplyVoiceMode>('off');

  const [models, setModels] = useState<ElevenLabsModelOption[]>([
    ...FALLBACK_ELEVENLABS_MODELS,
  ]);
  const [voices, setVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [subscription, setSubscription] = useState<ElevenLabsSubscription | null>(
    null,
  );

  // Sample preview playback for catalog voices + inline "Test Voice" synthesis.
  const [playingSampleId, setPlayingSampleId] = useState<string | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const [previewText, setPreviewText] = useState(DEFAULT_PREVIEW_TEXT);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const previewAudioUrlRef = useRef<string | null>(null);

  const loadedAccountIdRef = useRef<string | null>(null);

  const stopCatalogSample = useCallback(() => {
    if (sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current = null;
    }
    setPlayingSampleId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopCatalogSample();
      if (previewAudioUrlRef.current) {
        URL.revokeObjectURL(previewAudioUrlRef.current);
        previewAudioUrlRef.current = null;
      }
    };
  }, [stopCatalogSample]);

  const keyPayload = useCallback(
    () => (keyEdited ? apiKey.trim() || undefined : undefined),
    [apiKey, keyEdited],
  );

  const loadCatalog = useCallback(
    async (overrideKey?: string) => {
      setLoadingCatalog(true);
      try {
        const res = overrideKey
          ? await fetch('/api/ai/voice/catalog', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ api_key: overrideKey }),
            })
          : await fetch('/api/ai/voice/catalog', { cache: 'no-store' });
        const data = (await res.json().catch(() => null)) as {
          models?: ElevenLabsModelOption[];
          voices?: ElevenLabsVoiceOption[];
          error?: string;
        } | null;
        if (!res.ok) {
          if (overrideKey) {
            toast.error(
              data?.error ?? tr(t, 'catalogFailed', 'Failed to load ElevenLabs catalog'),
            );
          }
          return;
        }
        if (Array.isArray(data?.models) && data.models.length > 0) {
          setModels(data.models);
        }
        if (Array.isArray(data?.voices)) {
          setVoices(data.voices);
        }
      } catch {
        if (overrideKey) {
          toast.error(tr(t, 'catalogFailed', 'Failed to load ElevenLabs catalog'));
        }
      } finally {
        setLoadingCatalog(false);
      }
    },
    [t],
  );

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ai/voice/config', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as
        | ({ configured?: boolean; error?: string } & Partial<PublicAiVoiceConfig>)
        | null;
      if (!res.ok) {
        toast.error(
          data?.error ?? tr(t, 'loadFailed', 'Failed to load voice configuration'),
        );
        return;
      }

      if (data?.configured) {
        setConfigured(true);
        const stored = Boolean(data.has_key);
        setHasStoredKey(stored);
        setApiKey(stored ? MASKED_KEY : '');
        setKeyEdited(false);
        setIsActive(Boolean(data.is_active));
        setModelId(data.model_id || 'eleven_v4_turbo');
        setVoiceId(data.voice_id || '');
        setVoiceName(data.voice_name ?? null);
        setVoiceSettings(clampVoiceSettings(data.voice_settings));
        setMaxChars(typeof data.max_chars === 'number' ? data.max_chars : 800);
        setAudioTagsEnabled(data.audio_tags_enabled !== false);
        setTranscribeInbound(data.transcribe_inbound !== false);
        setAutoReplyVoiceMode(data.auto_reply_voice_mode ?? 'off');
        if (stored) {
          void loadCatalog();
        }
      } else {
        setConfigured(false);
        setHasStoredKey(false);
        setApiKey('');
        setKeyEdited(false);
        setIsActive(false);
        setModelId('eleven_v4_turbo');
        setVoiceId('');
        setVoiceName(null);
        setVoiceSettings(clampVoiceSettings(null));
        setMaxChars(800);
        setAudioTagsEnabled(true);
        setTranscribeInbound(true);
        setAutoReplyVoiceMode('off');
        setVoices([]);
        setModels([...FALLBACK_ELEVENLABS_MODELS]);
      }
    } catch {
      toast.error(tr(t, 'loadFailed', 'Failed to load voice configuration'));
    } finally {
      setLoading(false);
    }
  }, [loadCatalog, t]);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
  }, [accountId, fetchConfig]);

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter((v) => {
      if (v.name.toLowerCase().includes(q)) return true;
      if (v.category?.toLowerCase().includes(q)) return true;
      if (v.voice_id.toLowerCase().includes(q)) return true;
      return Object.values(v.labels ?? {}).some((val) =>
        val.toLowerCase().includes(q),
      );
    });
  }, [voices, voiceSearch]);

  const selectedVoiceObj = useMemo(
    () => voices.find((v) => v.voice_id === voiceId) ?? null,
    [voices, voiceId],
  );

  const toggleSampleAudio = (voice: ElevenLabsVoiceOption) => {
    if (!voice.preview_url) return;
    if (playingSampleId === voice.voice_id) {
      stopCatalogSample();
      return;
    }
    stopCatalogSample();
    const audio = new Audio(voice.preview_url);
    sampleAudioRef.current = audio;
    setPlayingSampleId(voice.voice_id);
    audio.onended = () => {
      setPlayingSampleId(null);
      sampleAudioRef.current = null;
    };
    audio.onerror = () => {
      setPlayingSampleId(null);
      sampleAudioRef.current = null;
      toast.error(tr(t, 'sampleFailed', 'Failed to play voice sample'));
    };
    void audio.play().catch(() => {
      setPlayingSampleId(null);
      sampleAudioRef.current = null;
    });
  };

  const handleTestConnection = async () => {
    if (!hasStoredKey && !keyPayload()) {
      toast.error(tr(t, 'missingApiKey', 'Enter an ElevenLabs API key first'));
      return;
    }
    setTesting(true);
    try {
      const payloadKey = keyPayload();
      const res = await fetch('/api/ai/voice/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: payloadKey }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        subscription?: ElevenLabsSubscription;
        error?: string;
      } | null;
      if (!res.ok || !data?.subscription) {
        toast.error(
          data?.error ?? tr(t, 'testFailed', 'ElevenLabs connection test failed'),
        );
        return;
      }
      setSubscription(data.subscription);
      toast.success(tr(t, 'testSuccess', 'Connected to ElevenLabs'));
      void loadCatalog(payloadKey);
    } catch {
      toast.error(tr(t, 'testFailed', 'ElevenLabs connection test failed'));
    } finally {
      setTesting(false);
    }
  };

  const handlePreviewVoice = async () => {
    const trimmed = previewText.trim();
    if (!trimmed) {
      toast.error(tr(t, 'previewTextRequired', 'Enter sample text to preview'));
      return;
    }
    if (!hasStoredKey) {
      toast.error(
        tr(t, 'saveKeyBeforePreview', 'Save your ElevenLabs API key first to preview audio'),
      );
      return;
    }
    if (!voiceId.trim()) {
      toast.error(tr(t, 'missingVoice', 'Select a voice first'));
      return;
    }

    setPreviewing(true);
    try {
      const res = await fetch('/api/ai/voice/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed.slice(0, 300),
          voice_id: voiceId.trim(),
          model_id: modelId.trim() || 'eleven_v4_turbo',
          voice_settings: voiceSettings,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        toast.error(
          err?.error ?? tr(t, 'previewFailed', 'Failed to generate voice preview'),
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (previewAudioUrlRef.current) {
        URL.revokeObjectURL(previewAudioUrlRef.current);
      }
      previewAudioUrlRef.current = url;
      setPreviewAudioUrl(url);
    } catch {
      toast.error(tr(t, 'previewFailed', 'Failed to generate voice preview'));
    } finally {
      setPreviewing(false);
    }
  };

  const handleSave = async () => {
    if (!hasStoredKey && !keyPayload()) {
      toast.error(tr(t, 'missingApiKey', 'Enter an ElevenLabs API key first'));
      return;
    }
    if (!voiceId.trim()) {
      toast.error(tr(t, 'missingVoice', 'Select an ElevenLabs voice'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ai/voice/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: keyPayload(),
          model_id: modelId.trim() || 'eleven_v4_turbo',
          voice_id: voiceId.trim(),
          voice_name: selectedVoiceObj?.name ?? voiceName ?? null,
          voice_settings: voiceSettings,
          is_active: isActive,
          auto_reply_voice_mode: autoReplyVoiceMode,
          audio_tags_enabled: audioTagsEnabled,
          max_chars: maxChars,
          transcribe_inbound: transcribeInbound,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        toast.error(
          data?.error ?? tr(t, 'saveFailed', 'Failed to save voice settings'),
        );
        return;
      }
      toast.success(tr(t, 'saveSuccess', 'Voice settings saved'));
      await fetchConfig();
    } catch {
      toast.error(tr(t, 'saveFailed', 'Failed to save voice settings'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!canEdit || removing) return;
    setRemoving(true);
    try {
      const res = await fetch('/api/ai/voice/config', { method: 'DELETE' });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        toast.error(
          data?.error ?? tr(t, 'removeFailed', 'Failed to remove voice configuration'),
        );
        return;
      }
      toast.success(tr(t, 'removeSuccess', 'Voice configuration removed'));
      setSubscription(null);
      await fetchConfig();
    } catch {
      toast.error(
        tr(t, 'removeFailed', 'Failed to remove voice configuration'),
      );
    } finally {
      setRemoving(false);
    }
  };

  const disabled = !canEdit || saving;

  return (
    <Card id="voice">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <AudioLines className="h-4 w-4 text-primary" />
              {tr(t, 'title', 'Voice & Audio (ElevenLabs v4)')}
            </CardTitle>
            <CardDescription>
              {tr(
                t,
                'description',
                'Synthesize natural WhatsApp voice notes with ElevenLabs v4 and transcribe incoming customer voice messages with Scribe.',
              )}
            </CardDescription>
          </div>
          {configured && (
            <Badge variant={isActive ? 'default' : 'secondary'}>
              {isActive
                ? tr(t, 'statusActive', 'Active')
                : tr(t, 'statusPaused', 'Paused')}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
            {/* API Key + Connection test */}
            <div className="space-y-2">
              <Label htmlFor="voice-api-key">
                {tr(t, 'apiKey', 'ElevenLabs API Key')}
              </Label>
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Input
                    id="voice-api-key"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setKeyEdited(true);
                    }}
                    onFocus={() => {
                      if (!keyEdited && hasStoredKey) {
                        setApiKey('');
                        setKeyEdited(true);
                      }
                    }}
                    placeholder="sk_..."
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    disabled={disabled}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground disabled:opacity-40"
                    tabIndex={-1}
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleTestConnection()}
                  disabled={disabled || testing}
                >
                  {testing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {tr(t, 'testConnection', 'Test Connection')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {tr(
                  t,
                  'apiKeyHint',
                  'Encrypted with AES-256-GCM using your account key and never returned to the browser.',
                )}
              </p>

              {subscription && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="capitalize">
                      {subscription.tier}
                    </Badge>
                    <span className="font-medium text-foreground">
                      {tr(t, 'quotaUsed', '{used} / {limit} characters used', {
                        used: subscription.character_count.toLocaleString(),
                        limit: subscription.character_limit.toLocaleString(),
                      })}
                    </span>
                  </div>
                  {subscription.next_character_count_reset_unix ? (
                    <span className="text-muted-foreground">
                      {tr(t, 'quotaResets', 'Resets {date}', {
                        date: new Date(
                          subscription.next_character_count_reset_unix * 1000,
                        ).toLocaleDateString(),
                      })}
                    </span>
                  ) : null}
                </div>
              )}
            </div>

            {/* Enable Voice switch */}
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {tr(t, 'enableVoice', 'Enable ElevenLabs voice')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {tr(
                    t,
                    'enableVoiceDesc',
                    'Allow agents, inbox composer, flows, and auto-reply to generate native WhatsApp voice notes.',
                  )}
                </p>
              </div>
              <Switch
                checked={isActive}
                onCheckedChange={setIsActive}
                disabled={disabled}
              />
            </div>

            {/* Model + Voice selectors */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="voice-model-select">
                    {tr(t, 'model', 'Speech model')}
                  </Label>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => void loadCatalog(keyPayload())}
                      disabled={disabled || loadingCatalog}
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${loadingCatalog ? 'animate-spin' : ''}`}
                      />
                      {tr(t, 'refreshCatalog', 'Refresh')}
                    </button>
                  )}
                </div>
                <Select
                  value={modelId}
                  onValueChange={(v) => {
                    if (v) setModelId(v);
                  }}
                  disabled={disabled}
                >
                  <SelectTrigger id="voice-model-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((m) => (
                      <SelectItem key={m.model_id} value={m.model_id}>
                        {m.name} ({m.model_id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {models.find((m) => m.model_id === modelId)?.description ??
                    tr(
                      t,
                      'modelHint',
                      'Eleven v4 Turbo is recommended for fast WhatsApp auto-replies.',
                    )}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="voice-selected-id">
                  {tr(t, 'selectedVoice', 'Default voice')}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="voice-selected-id"
                    value={
                      selectedVoiceObj
                        ? `${selectedVoiceObj.name} (${selectedVoiceObj.voice_id})`
                        : voiceName
                          ? `${voiceName} (${voiceId})`
                          : voiceId
                    }
                    onChange={(e) => {
                      setVoiceId(e.target.value);
                      setVoiceName(null);
                    }}
                    placeholder={tr(
                      t,
                      'voicePlaceholder',
                      'Pick a voice below or paste a voice_id',
                    )}
                    disabled={disabled}
                  />
                  {selectedVoiceObj?.preview_url && (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => toggleSampleAudio(selectedVoiceObj)}
                      title={tr(t, 'playVoiceSample', 'Play voice sample')}
                      className="shrink-0"
                    >
                      {playingSampleId === selectedVoiceObj.voice_id ? (
                        <Square className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Searchable Voice Picker */}
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="voice-search" className="text-xs font-medium">
                  {tr(t, 'voiceCatalog', 'Voice library')} ({voices.length})
                </Label>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="voice-search"
                    value={voiceSearch}
                    onChange={(e) => setVoiceSearch(e.target.value)}
                    placeholder={tr(t, 'searchVoices', 'Search voices by name or accent...')}
                    className="h-8 pl-8 text-xs"
                    disabled={disabled}
                  />
                </div>
              </div>

              {voices.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {tr(
                    t,
                    'noVoicesLoaded',
                    'Test connection or refresh catalog with a valid API key to browse your ElevenLabs voices.',
                  )}
                </p>
              ) : filteredVoices.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {tr(t, 'noVoicesMatch', 'No voices match your search.')}
                </p>
              ) : (
                <div className="grid max-h-52 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {filteredVoices.slice(0, 40).map((v) => {
                    const active = v.voice_id === voiceId;
                    const labelSummary = [
                      v.category,
                      v.labels?.accent,
                      v.labels?.gender,
                      v.labels?.use_case,
                    ]
                      .filter(Boolean)
                      .slice(0, 3)
                      .join(' · ');

                    return (
                      <div
                        key={v.voice_id}
                        className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                          active
                            ? 'border-primary bg-primary/10'
                            : 'border-border bg-background hover:bg-muted/50'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setVoiceId(v.voice_id);
                            setVoiceName(v.name);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-medium text-foreground">
                            {v.name}
                          </p>
                          {labelSummary && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {labelSummary}
                            </p>
                          )}
                        </button>
                        {v.preview_url && (
                          <button
                            type="button"
                            onClick={() => toggleSampleAudio(v)}
                            aria-label={`Play sample for ${v.name}`}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                          >
                            {playingSampleId === v.voice_id ? (
                              <Square className="h-3 w-3" />
                            ) : (
                              <Play className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Voice settings sliders */}
            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-xs font-medium text-foreground">
                {tr(t, 'voiceSettings', 'Voice delivery tuning')}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <SliderField
                  id="voice-stability"
                  label={tr(t, 'stability', 'Stability')}
                  value={voiceSettings.stability}
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={disabled}
                  onChange={(val) =>
                    setVoiceSettings((s) => ({ ...s, stability: val }))
                  }
                />
                <SliderField
                  id="voice-similarity"
                  label={tr(t, 'similarityBoost', 'Similarity boost')}
                  value={voiceSettings.similarity_boost}
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={disabled}
                  onChange={(val) =>
                    setVoiceSettings((s) => ({ ...s, similarity_boost: val }))
                  }
                />
                <SliderField
                  id="voice-style"
                  label={tr(t, 'style', 'Style exaggeration')}
                  value={voiceSettings.style}
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={disabled}
                  onChange={(val) =>
                    setVoiceSettings((s) => ({ ...s, style: val }))
                  }
                />
                <SliderField
                  id="voice-speed"
                  label={tr(t, 'speed', 'Speed')}
                  value={voiceSettings.speed}
                  min={0.7}
                  max={1.2}
                  step={0.05}
                  suffix="×"
                  disabled={disabled}
                  onChange={(val) =>
                    setVoiceSettings((s) => ({ ...s, speed: val }))
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
                <div className="flex items-center gap-3">
                  <Switch
                    id="voice-speaker-boost"
                    checked={voiceSettings.use_speaker_boost}
                    onCheckedChange={(checked) =>
                      setVoiceSettings((s) => ({
                        ...s,
                        use_speaker_boost: checked,
                      }))
                    }
                    disabled={disabled}
                  />
                  <Label htmlFor="voice-speaker-boost" className="text-xs">
                    {tr(t, 'speakerBoost', 'Speaker boost')}
                  </Label>
                </div>

                <div className="flex items-center gap-2">
                  <Label htmlFor="voice-max-chars" className="text-xs">
                    {tr(t, 'maxChars', 'Max characters per reply')}
                  </Label>
                  <Input
                    id="voice-max-chars"
                    type="number"
                    min={100}
                    max={2500}
                    step={50}
                    value={maxChars}
                    onChange={(e) =>
                      setMaxChars(
                        Math.min(2500, Math.max(100, Number(e.target.value) || 800)),
                      )
                    }
                    disabled={disabled}
                    className="h-8 w-24 text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Auto-reply mode & toggles */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="voice-auto-reply-mode">
                  {tr(t, 'autoReplyMode', 'AI Auto-Reply voice mode')}
                </Label>
                <Select
                  value={autoReplyVoiceMode}
                  onValueChange={(v) => {
                    if (v) setAutoReplyVoiceMode(v as AutoReplyVoiceMode);
                  }}
                  disabled={disabled}
                >
                  <SelectTrigger id="voice-auto-reply-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">
                      {tr(t, 'modeOff', 'Off — text replies only')}
                    </SelectItem>
                    <SelectItem value="mirror_customer_voice">
                      {tr(
                        t,
                        'modeMirror',
                        'Mirror customer — reply with voice when customer sends a voice note',
                      )}
                    </SelectItem>
                    <SelectItem value="voice_only">
                      {tr(t, 'modeVoiceOnly', 'Voice only — always reply with voice notes')}
                    </SelectItem>
                    <SelectItem value="voice_and_text">
                      {tr(
                        t,
                        'modeVoiceAndText',
                        'Voice + text — send a voice note and clean text transcript',
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {tr(t, 'audioTags', 'ElevenLabs v4 audio delivery tags')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      t,
                      'audioTagsDesc',
                      'Allow expressive cues like [warm] or [cheerful] in spoken generation (automatically stripped from text transcripts).',
                    )}
                  </p>
                </div>
                <Switch
                  checked={audioTagsEnabled}
                  onCheckedChange={setAudioTagsEnabled}
                  disabled={disabled}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {tr(t, 'transcribeInbound', 'Transcribe inbound voice notes (Scribe)')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      t,
                      'transcribeInboundDesc',
                      'Automatically transcribe incoming customer WhatsApp voice messages so agents and AI Auto-Reply can read them.',
                    )}
                  </p>
                </div>
                <Switch
                  checked={transcribeInbound}
                  onCheckedChange={setTranscribeInbound}
                  disabled={disabled}
                />
              </div>
            </div>

            {/* Inline Test Voice Sample Player */}
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
              <Label htmlFor="voice-preview-text" className="text-xs font-medium">
                {tr(t, 'testVoice', 'Test voice preview')}
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="voice-preview-text"
                  value={previewText}
                  maxLength={300}
                  onChange={(e) => setPreviewText(e.target.value)}
                  placeholder={DEFAULT_PREVIEW_TEXT}
                  disabled={!canEdit || previewing}
                  className="flex-1 text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handlePreviewVoice()}
                  disabled={!canEdit || previewing || !hasStoredKey || !voiceId.trim()}
                >
                  {previewing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Volume2 className="mr-2 h-4 w-4" />
                  )}
                  {tr(t, 'playPreview', 'Test Voice')}
                </Button>
              </div>
              {previewAudioUrl && (
                <audio
                  controls
                  autoPlay
                  src={previewAudioUrl}
                  className="mt-1 h-9 w-full"
                />
              )}
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between pt-1">
              {configured ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void handleRemove()}
                  disabled={!canEdit || removing}
                  className="text-destructive hover:text-destructive"
                >
                  {removing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="mr-2 h-4 w-4" />
                  )}
                  {tr(t, 'remove', 'Remove voice config')}
                </Button>
              ) : (
                <span />
              )}

              <Button
                type="button"
                onClick={() => void handleSave()}
                disabled={disabled}
              >
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {tr(t, 'save', 'Save Voice Settings')}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SliderField({
  id,
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
          {label}
        </Label>
        <span className="font-mono tabular-nums text-foreground">
          {value.toFixed(2)}
          {suffix}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}
