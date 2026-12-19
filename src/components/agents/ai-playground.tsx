'use client'

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { PanelLeft, Plus, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AI_PROVIDER_MODELS, getModelContextLimit, type AiModelOption } from '@/lib/ai/models'
import type { ConnectedProviderSummary } from '@/lib/ai/provider-credentials'
import type {
  PlaygroundActionRecord,
  PlaygroundSessionSummary,
  PlaygroundStoredMessage,
} from '@/lib/ai/playground-sessions'
import type {
  AiEffort,
  AiProvider,
  AiUsage,
  ChatAttachment,
  StoredChatAttachment,
} from '@/lib/ai/types'
import { PlaygroundComposer } from './playground/composer'
import { PlaygroundMessageList } from './playground/message-list'
import { PlaygroundSidebar } from './playground/playground-sidebar'
import {
  EFFORT_OPTIONS,
  MAX_ATTACHMENTS,
  PROVIDER_DISPLAY,
  fileToAttachment,
  getModelDisplayLabel,
  nextLocalId,
  type AiPlaygroundProps,
  type InitialAiConfigPayload,
  type KnowledgeDocOption,
  type ModelGroupOption,
  type UiMessage,
} from './playground/types'
import { useAudioRecorder } from './playground/use-audio-recorder'

export type { AiPlaygroundProps, InitialAiConfigPayload }

export function AiPlayground({ initialConfig, onGoToSetup }: AiPlaygroundProps) {
  const t = useTranslations('Agents.playground')
  const initialConfigRef = useRef(initialConfig ?? null)

  // Initialization & workspace data
  const [initLoading, setInitLoading] = useState(true)
  const [connectedProviders, setConnectedProviders] = useState<ConnectedProviderSummary[]>([])
  const [voiceConfigured, setVoiceConfigured] = useState(false)
  const [kbDocs, setKbDocs] = useState<KnowledgeDocOption[]>([])

  // Active provider / model / effort
  const [selectedProvider, setSelectedProvider] = useState<AiProvider>('anthropic')
  const [selectedModel, setSelectedModel] = useState<string>('claude-sonnet-5-5')
  const [effort, setEffort] = useState<AiEffort>('medium')
  const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null)
  const [liveModelsByProvider, setLiveModelsByProvider] = useState<
    Partial<Record<AiProvider, AiModelOption[]>>
  >({})
  const [refreshingModels, setRefreshingModels] = useState(false)

  // History sidebar
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [sessions, setSessions] = useState<PlaygroundSessionSummary[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [sessionLoading, setSessionLoading] = useState(false)
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null)

  // Conversation transcript & actions
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [actions, setActions] = useState<PlaygroundActionRecord[]>([])
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)

  // Usage & context metrics
  const [promptTokens, setPromptTokens] = useState(0)
  const [completionTokens, setCompletionTokens] = useState(0)
  const [contextTokens, setContextTokens] = useState(0)

  // Composer UI state
  const [input, setInput] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([])
  const [sending, setSending] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [openPopover, setOpenPopover] = useState<'plus' | 'model' | null>(null)

  const scrollBottomRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const composerControlsRef = useRef<HTMLDivElement | null>(null)

  const {
    audioMode,
    recordingSeconds,
    liveTranscript,
    startAudioRecording,
    cancelAudioRecording,
    attachAudioRecording,
  } = useAudioRecorder({
    sending,
    hasConnectedProvider: connectedProviders.length > 0,
    pendingCount: pendingAttachments.length,
    onOpenPopoverClear: () => setOpenPopover(null),
    onAttachAudio: (att, transcriptSnapshot) => {
      setPendingAttachments((prev) => [...prev, att])
      if (transcriptSnapshot && !input.trim()) {
        setInput(transcriptSnapshot)
      }
    },
  })

  // Close popovers on outside click / Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (!composerControlsRef.current) return
      if (!composerControlsRef.current.contains(e.target as Node)) {
        setOpenPopover(null)
      }
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPopover(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  // Fetch initial config (when not passed by parent), sessions, and KB docs
  useEffect(() => {
    let active = true

    async function loadInitial() {
      try {
        const preloaded = initialConfigRef.current
        const [cfgRes, sessRes, kbRes, modelsRes, voiceRes] = await Promise.all([
          preloaded ? Promise.resolve(null) : fetch('/api/ai/config'),
          fetch('/api/ai/playground/sessions'),
          fetch('/api/ai/knowledge'),
          fetch('/api/ai/models').catch(() => null),
          fetch('/api/ai/voice/config').catch(() => null),
        ])

        if (!active) return

        if (voiceRes?.ok) {
          const vCfg = (await voiceRes.json().catch(() => null)) as {
            configured?: boolean
            is_active?: boolean
            has_key?: boolean
          } | null
          setVoiceConfigured(
            Boolean(vCfg?.configured && vCfg?.is_active && vCfg?.has_key),
          )
        }

        const cfg = preloaded ?? (cfgRes?.ok ? await cfgRes.json() : null)
        if (cfg) {
          const list: ConnectedProviderSummary[] = Array.isArray(cfg.connected_providers)
            ? cfg.connected_providers
            : cfg.configured && cfg.provider && cfg.model
              ? [{ provider: cfg.provider, model: cfg.model, base_url: cfg.base_url ?? null }]
              : []
          setConnectedProviders(list)

          if (cfg.configured && cfg.provider && cfg.model) {
            setSelectedProvider(cfg.provider)
            setSelectedModel(cfg.model)
            setExpandedModelKey(`${cfg.provider}:${cfg.model}`)
          } else if (list.length > 0) {
            setSelectedProvider(list[0]!.provider)
            setSelectedModel(list[0]!.model)
            setExpandedModelKey(`${list[0]!.provider}:${list[0]!.model}`)
          }
        }

        if (sessRes.ok) {
          const sData = await sessRes.json()
          if (Array.isArray(sData.sessions)) {
            setSessions(sData.sessions)
          }
        }

        if (kbRes.ok) {
          const kData = await kbRes.json()
          if (Array.isArray(kData.documents)) {
            setKbDocs(
              kData.documents.map((d: { id: string; title: string }) => ({
                id: d.id,
                title: d.title,
              })),
            )
          }
        }

        if (modelsRes?.ok) {
          const mData = (await modelsRes.json().catch(() => null)) as {
            providers?: Record<string, { models?: AiModelOption[] }>
          } | null
          if (mData?.providers) {
            const mapped: Partial<Record<AiProvider, AiModelOption[]>> = {}
            for (const [prov, res] of Object.entries(mData.providers)) {
              if (Array.isArray(res?.models) && res.models.length > 0) {
                mapped[prov as AiProvider] = res.models
              }
            }
            setLiveModelsByProvider(mapped)
          }
        }
      } catch {
        // Non-fatal; individual interactive actions handle errors directly
      } finally {
        if (active) {
          setInitLoading(false)
          setSessionsLoading(false)
        }
      }
    }

    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, actions.length, sending])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [input])

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter((s) => s.title.toLowerCase().includes(q))
  }, [sessions, searchQuery])

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  )

  const handleRefreshModels = async () => {
    setRefreshingModels(true)
    try {
      const res = await fetch('/api/ai/models')
      const mData = (await res.json().catch(() => null)) as {
        providers?: Record<string, { models?: AiModelOption[] }>
      } | null
      if (res.ok && mData?.providers) {
        const mapped: Partial<Record<AiProvider, AiModelOption[]>> = {}
        for (const [prov, entry] of Object.entries(mData.providers)) {
          if (Array.isArray(entry?.models) && entry.models.length > 0) {
            mapped[prov as AiProvider] = entry.models
          }
        }
        setLiveModelsByProvider(mapped)
      }
    } finally {
      setRefreshingModels(false)
    }
  }

  const resolveModelMeta = (prov: AiProvider, modelId: string): AiModelOption | undefined => {
    const live = liveModelsByProvider[prov]?.find((m) => m.id === modelId)
    if (live) return live
    return AI_PROVIDER_MODELS[prov]?.find((m) => m.id === modelId)
  }

  const modelGroups = useMemo<ModelGroupOption[]>(() => {
    return connectedProviders.map((cp) => {
      const baseOptions =
        liveModelsByProvider[cp.provider] ?? AI_PROVIDER_MODELS[cp.provider] ?? []
      const hasSavedModel = baseOptions.some((m) => m.id === cp.model)
      const models = hasSavedModel
        ? [...baseOptions]
        : [
            {
              id: cp.model,
              label: getModelDisplayLabel(cp.provider, cp.model),
              tag: 'Configured',
              contextLimit: getModelContextLimit(cp.provider, cp.model),
            },
            ...baseOptions,
          ]
      return {
        provider: cp.provider,
        label: PROVIDER_DISPLAY[cp.provider]?.label ?? cp.provider,
        dotClass: PROVIDER_DISPLAY[cp.provider]?.dotClass ?? 'bg-foreground',
        models,
      }
    })
  }, [connectedProviders, liveModelsByProvider])

  const startNewChat = () => {
    setActiveSessionId(null)
    setMessages([])
    setActions([])
    setPromptTokens(0)
    setCompletionTokens(0)
    setContextTokens(0)
    setPendingAttachments([])
    setInput('')
    setMobileDrawerOpen(false)
    setTimeout(() => textareaRef.current?.focus(), 0)
  }

  const selectSession = async (sessionId: string) => {
    if (sessionId === activeSessionId) {
      setMobileDrawerOpen(false)
      return
    }
    setSessionLoading(true)
    setMobileDrawerOpen(false)
    try {
      const res = await fetch(`/api/ai/playground/sessions/${sessionId}`)
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error ?? t('historyLoadFailed'))
        return
      }
      const sess = data.session as PlaygroundSessionSummary
      const loadedMessages = Array.isArray(data.messages)
        ? (data.messages as PlaygroundStoredMessage[]).map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            handoff: Boolean(m.handoff),
            provider: m.provider,
            model: m.model,
            effort: m.effort,
            attachments: Array.isArray(m.attachments) ? m.attachments : undefined,
            toolEvents: Array.isArray(m.tool_events) ? m.tool_events : undefined,
          }))
        : []
      const loadedActions = Array.isArray(data.actions)
        ? (data.actions as PlaygroundActionRecord[])
        : []

      setActiveSessionId(sess.id)
      setMessages(loadedMessages)
      setActions(loadedActions)

      const pTok = sess.total_prompt_tokens ?? 0
      const cTok = sess.total_completion_tokens ?? 0
      setPromptTokens(pTok)
      setCompletionTokens(cTok)
      setContextTokens(Math.min(pTok, getModelContextLimit(selectedProvider, selectedModel)))

      if (
        sess.provider &&
        connectedProviders.some((cp) => cp.provider === sess.provider)
      ) {
        setSelectedProvider(sess.provider as AiProvider)
        if (sess.model) {
          setSelectedModel(sess.model)
          setExpandedModelKey(`${sess.provider}:${sess.model}`)
        }
      }
      if (sess.effort === 'low' || sess.effort === 'medium' || sess.effort === 'high') {
        setEffort(sess.effort)
      }
    } catch {
      toast.error(t('historyLoadFailed'))
    } finally {
      setSessionLoading(false)
    }
  }

  const deleteSession = async (sessionId: string) => {
    setDeletingSessionId(sessionId)
    try {
      const res = await fetch(`/api/ai/playground/sessions/${sessionId}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        toast.error(data?.error ?? t('deleteSessionFailed'))
        return
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      if (activeSessionId === sessionId) {
        startNewChat()
      }
    } catch {
      toast.error(t('deleteSessionFailed'))
    } finally {
      setDeletingSessionId(null)
    }
  }

  const addFiles = async (files: FileList | File[]) => {
    const incoming = Array.from(files)
    if (incoming.length === 0) return
    const availableSlots = MAX_ATTACHMENTS - pendingAttachments.length
    if (availableSlots <= 0) {
      toast.error(t('maxAttachmentsReached', { max: MAX_ATTACHMENTS }))
      return
    }
    const toProcess = incoming.slice(0, availableSlots)
    const converted: ChatAttachment[] = []
    for (const file of toProcess) {
      try {
        converted.push(await fileToAttachment(file))
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('attachmentError'))
      }
    }
    if (converted.length > 0) {
      setPendingAttachments((prev) => [...prev, ...converted])
    }
  }

  const attachKbDoc = (doc: KnowledgeDocOption) => {
    setOpenPopover(null)
    if (pendingAttachments.some((a) => a.kind === 'kb' && a.kbDocId === doc.id)) {
      return
    }
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      toast.error(t('maxAttachmentsReached', { max: MAX_ATTACHMENTS }))
      return
    }
    setPendingAttachments((prev) => [
      ...prev,
      {
        kind: 'kb',
        name: doc.title,
        mimeType: 'text/markdown',
        kbDocId: doc.id,
      },
    ])
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void addFiles(e.dataTransfer.files)
    }
  }

  const handleSend = async (overrideText?: string) => {
    if (sending || audioMode) return
    if (connectedProviders.length === 0) {
      onGoToSetup?.()
      return
    }

    const text = (overrideText ?? input).trim()
    const attachmentsToSend = overrideText ? [] : pendingAttachments
    if (!text && attachmentsToSend.length === 0) return

    const storedPreviews: StoredChatAttachment[] = attachmentsToSend.map((a) => ({
      kind: a.kind,
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      kbDocId: a.kbDocId,
    }))

    const userDisplayText =
      text || `(Attached ${attachmentsToSend.length} item${attachmentsToSend.length === 1 ? '' : 's'})`

    const optimisticUser: UiMessage = {
      id: nextLocalId('local'),
      role: 'user',
      content: userDisplayText,
      effort,
      attachments: storedPreviews.length > 0 ? storedPreviews : undefined,
    }

    const nextTranscript = [...messages, optimisticUser]
    setMessages(nextTranscript)
    if (!overrideText) {
      setInput('')
      setPendingAttachments([])
    }
    setOpenPopover(null)
    setSending(true)

    try {
      const res = await fetch('/api/ai/playground', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: activeSessionId,
          provider: selectedProvider,
          model: selectedModel,
          effort,
          attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
          messages: nextTranscript.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(
          data?.code === 'ai_not_configured'
            ? (data.error ?? t('noProvidersConnected'))
            : (data?.error ?? t('sendFailed')),
        )
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
        if (!overrideText) {
          setInput(text)
          setPendingAttachments(attachmentsToSend)
        }
        return
      }

      const usage = (data.usage ?? null) as AiUsage | null
      if (usage) setContextTokens(usage.totalTokens)

      const updatedSession = data.session as PlaygroundSessionSummary | null
      if (updatedSession) {
        setActiveSessionId(updatedSession.id)
        setSessions((prev) => [
          updatedSession,
          ...prev.filter((s) => s.id !== updatedSession.id),
        ])
        if (typeof updatedSession.total_prompt_tokens === 'number') {
          setPromptTokens(updatedSession.total_prompt_tokens)
        } else if (usage) {
          setPromptTokens((p) => p + usage.promptTokens)
        }
        if (typeof updatedSession.total_completion_tokens === 'number') {
          setCompletionTokens(updatedSession.total_completion_tokens)
        } else if (usage) {
          setCompletionTokens((c) => c + usage.completionTokens)
        }
      } else if (usage) {
        setPromptTokens((p) => p + usage.promptTokens)
        setCompletionTokens((c) => c + usage.completionTokens)
      }

      const assistantMsg: UiMessage = {
        id: nextLocalId('assistant'),
        role: 'assistant',
        content: String(data.reply ?? ''),
        handoff: Boolean(data.handoff),
        provider: data.provider ?? selectedProvider,
        model: data.model ?? selectedModel,
        effort: data.effort ?? effort,
        toolEvents: Array.isArray(data.tool_events) ? data.tool_events : undefined,
      }
      setMessages((prev) => [...prev, assistantMsg])

      if (Array.isArray(data.pending_actions) && data.pending_actions.length > 0) {
        setActions((prev) => [...prev, ...data.pending_actions])
      }
    } catch {
      toast.error(t('sendFailed'))
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
      if (!overrideText) {
        setInput(text)
        setPendingAttachments(attachmentsToSend)
      }
    } finally {
      setSending(false)
    }
  }

  const handleActionDecision = async (
    actionId: string,
    decision: 'approve' | 'reject',
  ) => {
    setActionBusyId(actionId)
    try {
      const res = await fetch(`/api/ai/playground/actions/${actionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data?.error ?? t('actionFailed'))
        if (data?.action) {
          setActions((prev) =>
            prev.map((a) => (a.id === actionId ? (data.action as PlaygroundActionRecord) : a)),
          )
        }
        return
      }
      if (data?.action) {
        const updated = data.action as PlaygroundActionRecord
        setActions((prev) => prev.map((a) => (a.id === actionId ? updated : a)))
        if (updated.status === 'executed') {
          toast.success(t('actionExecuted'))
        } else if (updated.status === 'rejected') {
          toast.success(t('actionRejected'))
        } else if (updated.status === 'failed') {
          toast.error(updated.error_message ?? t('actionFailed'))
        }
      }
    } catch {
      toast.error(t('actionFailed'))
    } finally {
      setActionBusyId(null)
    }
  }

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSend()
    }
  }

  const effortLabel = (id: AiEffort) =>
    id === 'low' ? t('effortLow') : id === 'high' ? t('effortHigh') : t('effortMedium')

  const effortDesc = (id: AiEffort) =>
    id === 'low'
      ? t('effortLowDesc')
      : id === 'high'
        ? t('effortHighDesc')
        : t('effortMediumDesc')

  const activeEffortMeta =
    EFFORT_OPTIONS.find((e) => e.id === effort) ?? EFFORT_OPTIONS[1]!

  const quickPrompts = [
    t('promptOverview'),
    t('promptTemplates'),
    t('promptDraftTemplate'),
    t('promptDealsOrders'),
  ]

  return (
    <div className="relative flex h-[calc(100vh-7.5rem)] min-h-[540px] w-full overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
      <PlaygroundSidebar
        sidebarOpen={sidebarOpen}
        mobileDrawerOpen={mobileDrawerOpen}
        onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        onStartNewChat={startNewChat}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        sessionsLoading={sessionsLoading}
        totalSessionCount={sessions.length}
        filteredSessions={filteredSessions}
        activeSessionId={activeSessionId}
        deletingSessionId={deletingSessionId}
        onSelectSession={(id) => void selectSession(id)}
        onDeleteSession={(id) => void deleteSession(id)}
        kbDocsCount={kbDocs.length}
        connectedProvidersCount={connectedProviders.length}
      />

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/40 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                  setMobileDrawerOpen((v) => !v)
                } else {
                  setSidebarOpen((v) => !v)
                }
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:text-foreground"
              title={t('toggleSidebar')}
              aria-label={t('toggleSidebar')}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <h2 className="truncate text-sm font-semibold text-foreground sm:text-base">
              {activeSession ? activeSession.title : t('newConversationTitle')}
            </h2>

            {connectedProviders.length > 0 && (
              <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium text-muted-foreground sm:inline-flex">
                <span className={`h-1.5 w-1.5 rounded-full ${activeEffortMeta.dotClass}`} />
                <span className="max-w-[180px] truncate">
                  {resolveModelMeta(selectedProvider, selectedModel)?.label ??
                    getModelDisplayLabel(selectedProvider, selectedModel)}
                </span>
                <span className="opacity-50">·</span>
                <span>{effortLabel(effort)}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground md:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>{t('piiMaskedBadge')}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={startNewChat}
              className="h-8 rounded-full px-3 text-xs"
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              {t('newChatShort')}
            </Button>
          </div>
        </header>

        <PlaygroundMessageList
          loading={initLoading || sessionLoading}
          hasConnectedProviders={connectedProviders.length > 0}
          voiceConfigured={voiceConfigured}
          onGoToSetup={onGoToSetup}
          messages={messages}
          quickPrompts={quickPrompts}
          onQuickPrompt={(prompt) => void handleSend(prompt)}
          actions={actions}
          actionBusyId={actionBusyId}
          onActionDecision={(id, decision) => void handleActionDecision(id, decision)}
          sending={sending}
          effortLabelText={effortLabel(effort)}
          scrollBottomRef={scrollBottomRef}
        />

        <PlaygroundComposer
          fileInputRef={fileInputRef}
          composerControlsRef={composerControlsRef}
          textareaRef={textareaRef}
          dragActive={dragActive}
          onDragOver={(e) => {
            e.preventDefault()
            setDragActive(true)
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          onFilesSelected={(files) => void addFiles(files)}
          pendingAttachments={pendingAttachments}
          onRemoveAttachment={(idx) =>
            setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
          }
          audioMode={audioMode}
          recordingSeconds={recordingSeconds}
          liveTranscript={liveTranscript}
          onStartAudio={() => void startAudioRecording()}
          onCancelAudio={cancelAudioRecording}
          onAttachAudio={attachAudioRecording}
          input={input}
          onInputChange={setInput}
          onComposerKeyDown={handleComposerKeyDown}
          sending={sending}
          hasConnectedProviders={connectedProviders.length > 0}
          openPopover={openPopover}
          onTogglePopover={(kind) => setOpenPopover((p) => (p === kind ? null : kind))}
          onClosePopover={() => setOpenPopover(null)}
          kbDocs={kbDocs}
          onAttachKbDoc={attachKbDoc}
          selectedProvider={selectedProvider}
          selectedModel={selectedModel}
          selectedModelLabel={
            resolveModelMeta(selectedProvider, selectedModel)?.label ??
            getModelDisplayLabel(selectedProvider, selectedModel)
          }
          effort={effort}
          expandedModelKey={expandedModelKey}
          onToggleExpandModel={(modelKey) =>
            setExpandedModelKey((cur) => (cur === modelKey ? null : modelKey))
          }
          onSelectModel={(provider, modelId, nextEffort) => {
            setSelectedProvider(provider)
            setSelectedModel(modelId)
            setExpandedModelKey(`${provider}:${modelId}`)
            if (nextEffort) setEffort(nextEffort)
            setOpenPopover(null)
          }}
          modelGroups={modelGroups}
          refreshingModels={refreshingModels}
          onRefreshModels={() => void handleRefreshModels()}
          effortLabel={effortLabel}
          effortDesc={effortDesc}
          activeEffortDotClass={activeEffortMeta.dotClass}
          onGoToSetup={onGoToSetup}
          onSend={() => void handleSend()}
          promptTokens={promptTokens}
          completionTokens={completionTokens}
          contextTokens={contextTokens}
          contextLimit={
            resolveModelMeta(selectedProvider, selectedModel)?.contextLimit ??
            getModelContextLimit(selectedProvider, selectedModel)
          }
        />
      </div>
    </div>
  )
}
