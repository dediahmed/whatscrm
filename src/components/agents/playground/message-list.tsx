import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import {
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  Volume2,
  Wrench,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PlaygroundActionRecord } from '@/lib/ai/playground-sessions'
import type { StoredChatAttachment } from '@/lib/ai/types'
import { formatBytes, type UiMessage } from './types'

export function AttachmentKindIcon({ kind }: { kind: StoredChatAttachment['kind'] }) {
  if (kind === 'image') return <ImageIcon className="h-3.5 w-3.5 shrink-0" />
  if (kind === 'kb') return <BookOpen className="h-3.5 w-3.5 shrink-0" />
  if (kind === 'audio') return <Mic className="h-3.5 w-3.5 shrink-0" />
  return <FileText className="h-3.5 w-3.5 shrink-0" />
}

interface PlaygroundMessageListProps {
  loading: boolean
  hasConnectedProviders: boolean
  voiceConfigured?: boolean
  onGoToSetup?: () => void
  messages: UiMessage[]
  quickPrompts: string[]
  onQuickPrompt: (prompt: string) => void
  actions: PlaygroundActionRecord[]
  actionBusyId: string | null
  onActionDecision: (actionId: string, decision: 'approve' | 'reject') => void
  sending: boolean
  effortLabelText: string
  scrollBottomRef: RefObject<HTMLDivElement | null>
}

export function PlaygroundMessageList({
  loading,
  hasConnectedProviders,
  voiceConfigured = false,
  onGoToSetup,
  messages,
  quickPrompts,
  onQuickPrompt,
  actions,
  actionBusyId,
  onActionDecision,
  sending,
  effortLabelText,
  scrollBottomRef,
}: PlaygroundMessageListProps) {
  const t = useTranslations('Agents.playground')
  const [expandedToolMsgIds, setExpandedToolMsgIds] = useState<Record<string, boolean>>({})
  const [expandedActionArgsIds, setExpandedActionArgsIds] = useState<Record<string, boolean>>({})
  const [loadingVoiceMsgId, setLoadingVoiceMsgId] = useState<string | null>(null)
  const [playingVoiceMsgId, setPlayingVoiceMsgId] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
    setPlayingVoiceMsgId(null)
  }, [])

  useEffect(() => {
    return () => {
      stopPlayback()
    }
  }, [stopPlayback])

  const handleToggleListen = async (msg: UiMessage) => {
    if (playingVoiceMsgId === msg.id) {
      stopPlayback()
      return
    }
    stopPlayback()
    const snippet = msg.content.trim().slice(0, 300)
    if (!snippet) return

    setLoadingVoiceMsgId(msg.id)
    try {
      const res = await fetch('/api/ai/voice/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: snippet }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null
        toast.error(
          err?.error ??
            (t.has('listenFailed' as never)
              ? t('listenFailed' as never)
              : 'Failed to synthesize voice preview'),
        )
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      audioUrlRef.current = url
      const audio = new Audio(url)
      audioRef.current = audio
      setPlayingVoiceMsgId(msg.id)
      audio.onended = () => stopPlayback()
      audio.onerror = () => stopPlayback()
      await audio.play()
    } catch {
      stopPlayback()
      toast.error(
        t.has('listenFailed' as never)
          ? t('listenFailed' as never)
          : 'Failed to synthesize voice preview',
      )
    } finally {
      setLoadingVoiceMsgId(null)
    }
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
            <p className="mt-2 text-xs">{t('loadingWorkspace')}</p>
          </div>
        ) : !hasConnectedProviders ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-muted">
              <Settings2 className="h-5 w-5 text-primary" />
            </div>
            <h3 className="mt-3 text-base font-semibold text-foreground">
              {t('noProvidersTitle')}
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
              {t('noProvidersDesc')}
            </p>
            {onGoToSetup && (
              <Button type="button" onClick={onGoToSetup} className="mt-4">
                {t('goToSetup')}
              </Button>
            )}
          </div>
        ) : messages.length === 0 ? (
          <div className="py-6">
            <div className="rounded-2xl border border-border bg-card/70 p-6 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-primary/10 text-primary">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-foreground">
                    {t('brainTitle')}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('brainSubtitle')}
                  </p>
                </div>
              </div>

              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onQuickPrompt(prompt)}
                    className="rounded-xl border border-border bg-background/80 px-3.5 py-2.5 text-left text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted/60"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] space-y-2 rounded-2xl border border-border bg-muted/80 px-4 py-3 text-sm text-foreground">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.attachments.map((att, idx) => (
                          <span
                            key={`${msg.id}-att-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/70 px-2 py-1 text-xs text-muted-foreground"
                          >
                            <AttachmentKindIcon kind={att.kind} />
                            <span className="max-w-[160px] truncate font-medium text-foreground">
                              {att.name}
                            </span>
                            {att.sizeBytes ? (
                              <span className="font-mono tabular-nums">
                                {formatBytes(att.sizeBytes)}
                              </span>
                            ) : null}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  </div>
                </div>
              )
            }

            const toolsOpen = Boolean(expandedToolMsgIds[msg.id])
            return (
              <div key={msg.id} className="flex items-start gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-primary">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  {msg.toolEvents && msg.toolEvents.length > 0 && (
                    <div className="rounded-xl border border-border bg-card/60">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedToolMsgIds((prev) => ({
                            ...prev,
                            [msg.id]: !prev[msg.id],
                          }))
                        }
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        <span className="flex items-center gap-2">
                          <Wrench className="h-3.5 w-3.5 text-primary" />
                          <span>
                            {t('toolTraceSummary', { count: msg.toolEvents.length })}
                          </span>
                        </span>
                        {toolsOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {toolsOpen && (
                        <div className="space-y-1.5 border-t border-border px-3 py-2">
                          {msg.toolEvents.map((ev, idx) => (
                            <div
                              key={`${msg.id}-tool-${idx}`}
                              className="flex items-start justify-between gap-2 text-xs"
                            >
                              <span className="font-mono font-medium text-foreground">
                                {ev.tool}
                              </span>
                              <span className="text-right text-muted-foreground">
                                {ev.summary}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-xs">
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    {(msg.handoff || msg.model || (voiceConfigured && msg.content.trim().length > 0)) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
                        {msg.model && (
                          <span className="font-mono">
                            {msg.model}
                            {msg.effort ? ` · ${msg.effort}` : ''}
                          </span>
                        )}
                        {msg.handoff && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-600 dark:text-amber-400">
                            {t('handoffSuggested')}
                          </span>
                        )}
                        {voiceConfigured && msg.content.trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleToggleListen(msg)}
                            disabled={loadingVoiceMsgId === msg.id}
                            className="ml-auto inline-flex items-center gap-1 rounded-full border border-border bg-background/80 px-2.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                          >
                            {loadingVoiceMsgId === msg.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : playingVoiceMsgId === msg.id ? (
                              <Square className="h-3 w-3" />
                            ) : (
                              <Volume2 className="h-3 w-3" />
                            )}
                            <span>
                              {playingVoiceMsgId === msg.id
                                ? t.has('stopListening' as never)
                                  ? t('stopListening' as never)
                                  : 'Stop'
                                : t.has('listen' as never)
                                  ? t('listen' as never)
                                  : 'Listen'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}

        {/* Approval-Gated Action Proposals */}
        {actions.map((act) => {
          const argsOpen = Boolean(expandedActionArgsIds[act.id])
          const isPending = act.status === 'pending'
          const isExecuted = act.status === 'executed'
          const isRejected = act.status === 'rejected'
          const isFailed = act.status === 'failed'
          const busy = actionBusyId === act.id

          return (
            <div
              key={act.id}
              className="ml-11 rounded-2xl border border-border bg-card p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-xs font-medium text-primary">
                      {act.tool_name}
                    </span>
                    {act.required_role === 'admin' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                        <ShieldAlert className="h-3 w-3" />
                        {t('adminRequired')}
                      </span>
                    )}
                    {isExecuted && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        {t('statusExecuted')}
                      </span>
                    )}
                    {isRejected && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        <XCircle className="h-3 w-3" />
                        {t('statusRejected')}
                      </span>
                    )}
                    {isFailed && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive">
                        <XCircle className="h-3 w-3" />
                        {t('statusFailed')}
                      </span>
                    )}
                  </div>
                  <h4 className="text-sm font-semibold text-foreground">{act.title}</h4>
                  <p className="text-xs text-muted-foreground">{act.summary}</p>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setExpandedActionArgsIds((prev) => ({
                      ...prev,
                      [act.id]: !prev[act.id],
                    }))
                  }
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {argsOpen ? t('hidePayload') : t('inspectPayload')}
                </button>
              </div>

              {argsOpen && (
                <pre className="mt-3 max-h-48 overflow-auto rounded-xl border border-border bg-muted/50 p-3 font-mono text-xs text-foreground">
                  {JSON.stringify(act.args, null, 2)}
                </pre>
              )}

              {act.error_message && (
                <p className="mt-2 rounded-lg bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                  {act.error_message}
                </p>
              )}

              {isPending && (
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => onActionDecision(act.id, 'reject')}
                    className="h-8 text-xs"
                  >
                    {t('rejectAction')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => onActionDecision(act.id, 'approve')}
                    className="h-8 text-xs"
                  >
                    {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    {t('approveAction')}
                  </Button>
                </div>
              )}
            </div>
          )
        })}

        {sending && (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-primary">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
            <div className="rounded-2xl border border-border bg-card px-4 py-2.5 text-xs text-muted-foreground">
              {t('thinkingStatus', { effort: effortLabelText })}
            </div>
          </div>
        )}

        <div ref={scrollBottomRef} />
      </div>
    </div>
  )
}
