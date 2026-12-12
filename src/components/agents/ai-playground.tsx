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
import {
  ArrowUp,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Mic,
  PanelLeft,
  Paperclip,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AI_PROVIDER_MODELS, getModelContextLimit } from '@/lib/ai/models'
import type { ToolTraceEvent } from '@/lib/ai/brain-tools'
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

const MAX_ATTACHMENTS = 4
const MAX_FILE_BYTES = 5 * 1024 * 1024
let localMsgSeq = 0

function nextLocalId(prefix: string): string {
  localMsgSeq += 1
  return `${prefix}-${localMsgSeq}`
}

interface KnowledgeDocOption {
  id: string
  title: string
}

interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  handoff?: boolean
  provider?: string | null
  model?: string | null
  effort?: AiEffort | string | null
  attachments?: StoredChatAttachment[]
  toolEvents?: ToolTraceEvent[]
}

export interface InitialAiConfigPayload {
  configured?: boolean
  provider?: AiProvider
  model?: string
  base_url?: string | null
  connected_providers?: ConnectedProviderSummary[]
}

export interface AiPlaygroundProps {
  initialConfig?: InitialAiConfigPayload | null
  onGoToSetup?: () => void
}

const PROVIDER_DISPLAY: Record<AiProvider, { label: string; dotClass: string }> = {
  anthropic: { label: 'Anthropic Claude', dotClass: 'bg-orange-500' },
  google: { label: 'Google Gemini', dotClass: 'bg-blue-500' },
  openai: { label: 'OpenAI', dotClass: 'bg-emerald-500' },
  openai_compatible: { label: 'OpenAI-compatible', dotClass: 'bg-violet-500' },
}

const EFFORT_OPTIONS: {
  id: AiEffort
  dotClass: string
}[] = [
  { id: 'low', dotClass: 'bg-emerald-500' },
  { id: 'medium', dotClass: 'bg-amber-500' },
  { id: 'high', dotClass: 'bg-orange-500' },
]

interface BrowserSpeechRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(blob)
  })
}

async function fileToAttachment(file: File): Promise<ChatAttachment> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`${file.name} exceeds 5 MB limit`)
  }
  const mime = (file.type || '').split(';')[0]!.trim().toLowerCase()
  const lowerName = file.name.toLowerCase()

  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/gif'
  ) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'image',
      name: file.name,
      mimeType: mime,
      sizeBytes: file.size,
      base64,
    }
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'pdf',
      name: file.name,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      base64,
    }
  }

  if (mime.startsWith('audio/')) {
    const base64 = await readBlobAsBase64(file)
    return {
      kind: 'audio',
      name: file.name,
      mimeType: mime,
      sizeBytes: file.size,
      base64,
    }
  }

  if (
    mime.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.csv') ||
    lowerName.endsWith('.md')
  ) {
    const textContent = await file.text()
    const resolvedMime = lowerName.endsWith('.csv')
      ? 'text/csv'
      : lowerName.endsWith('.md')
        ? 'text/markdown'
        : 'text/plain'
    return {
      kind: 'text',
      name: file.name,
      mimeType: resolvedMime,
      sizeBytes: file.size,
      textContent: textContent.slice(0, 32_000),
    }
  }

  throw new Error(`Unsupported file type: ${file.name}`)
}

function getModelDisplayLabel(provider: AiProvider, modelId: string): string {
  const known = AI_PROVIDER_MODELS[provider]?.find((m) => m.id === modelId)
  return known?.label ?? modelId
}

function attachmentIcon(kind: StoredChatAttachment['kind']) {
  if (kind === 'image') return <ImageIcon className="h-3.5 w-3.5 shrink-0" />
  if (kind === 'kb') return <BookOpen className="h-3.5 w-3.5 shrink-0" />
  if (kind === 'audio') return <Mic className="h-3.5 w-3.5 shrink-0" />
  return <FileText className="h-3.5 w-3.5 shrink-0" />
}

export function AiPlayground({ initialConfig, onGoToSetup }: AiPlaygroundProps) {
  const t = useTranslations('Agents.playground')
  const initialConfigRef = useRef(initialConfig ?? null)

  // Initialization & workspace data
  const [initLoading, setInitLoading] = useState(true)
  const [connectedProviders, setConnectedProviders] = useState<ConnectedProviderSummary[]>([])
  const [kbDocs, setKbDocs] = useState<KnowledgeDocOption[]>([])

  // Active provider / model / effort
  const [selectedProvider, setSelectedProvider] = useState<AiProvider>('anthropic')
  const [selectedModel, setSelectedModel] = useState<string>('claude-sonnet-4-6')
  const [effort, setEffort] = useState<AiEffort>('medium')
  const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null)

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
  const [expandedToolMsgIds, setExpandedToolMsgIds] = useState<Record<string, boolean>>({})
  const [expandedActionArgsIds, setExpandedActionArgsIds] = useState<Record<string, boolean>>({})

  // Usage & context metrics
  const [promptTokens, setPromptTokens] = useState(0)
  const [completionTokens, setCompletionTokens] = useState(0)
  const [contextTokens, setContextTokens] = useState(0)

  // Composer state
  const [input, setInput] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([])
  const [sending, setSending] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [openPopover, setOpenPopover] = useState<'plus' | 'model' | null>(null)

  // Audio recording mode
  const [audioMode, setAudioMode] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [liveTranscript, setLiveTranscript] = useState('')
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const recordTimerRef = useRef<number | null>(null)
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null)

  // Refs
  const scrollBottomRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const composerControlsRef = useRef<HTMLDivElement | null>(null)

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

  // Cleanup active mic streams/timers on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current)
      speechRecRef.current?.stop()
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  // Fetch initial config, sessions, and KB documents on mount
  useEffect(() => {
    let active = true

    async function loadInitial() {
      try {
        const preloaded = initialConfigRef.current
        const [cfgRes, sessRes, kbRes] = await Promise.all([
          preloaded ? Promise.resolve(null) : fetch('/api/ai/config'),
          fetch('/api/ai/playground/sessions'),
          fetch('/api/ai/knowledge'),
        ])

        if (!active) return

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

  // Auto-scroll transcript cleanly when messages or actions append
  useEffect(() => {
    scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, actions.length, sending])

  // Auto-resize textarea height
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

  const modelGroups = useMemo(() => {
    return connectedProviders.map((cp) => {
      const baseOptions = AI_PROVIDER_MODELS[cp.provider] ?? []
      const hasSavedModel = baseOptions.some((m) => m.id === cp.model)
      const models = hasSavedModel
        ? [...baseOptions]
        : [
            {
              id: cp.model,
              label: cp.model,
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
  }, [connectedProviders])

  const contextLimit = getModelContextLimit(selectedProvider, selectedModel)
  const totalSessionTokens = promptTokens + completionTokens
  const contextPct = Math.min(100, Math.round((contextTokens / Math.max(1, contextLimit)) * 100))
  const contextBarColor =
    contextPct >= 85 ? 'bg-destructive' : contextPct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'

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

  const stopRecordingTracks = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    speechRecRef.current?.stop()
    speechRecRef.current = null
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    mediaStreamRef.current = null
  }

  const startAudioRecording = async () => {
    if (audioMode || sending || connectedProviders.length === 0) return
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      toast.error(t('maxAttachmentsReached', { max: MAX_ATTACHMENTS }))
      return
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error(t('audioNotSupported'))
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      audioChunksRef.current = []
      setLiveTranscript('')
      setRecordingSeconds(0)
      setAudioMode(true)
      setOpenPopover(null)

      const mimeCandidates = ['audio/webm', 'audio/mp4', 'audio/ogg']
      const supportedMime =
        typeof MediaRecorder !== 'undefined'
          ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
          : ''

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream)

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data)
        }
      }
      mediaRecorderRef.current = recorder
      recorder.start(250)

      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((sec) => sec + 1)
      }, 1000)

      // Optional live Web Speech transcript preview when supported
      const w = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition
      }
      const SpeechCtor = w.SpeechRecognition ?? w.webkitSpeechRecognition
      if (SpeechCtor) {
        try {
          const sr = new SpeechCtor()
          sr.continuous = true
          sr.interimResults = true
          sr.lang = 'en-US'
          sr.onresult = (ev) => {
            let txt = ''
            for (let i = 0; i < ev.results.length; i++) {
              txt += `${ev.results[i]?.[0]?.transcript ?? ''} `
            }
            setLiveTranscript(txt.trim())
          }
          sr.onerror = () => {}
          sr.start()
          speechRecRef.current = sr
        } catch {
          // Live transcript preview is best-effort only
        }
      }
    } catch {
      stopRecordingTracks()
      setAudioMode(false)
      toast.error(t('micPermissionDenied'))
    }
  }

  const cancelAudioRecording = () => {
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop()
      }
    } catch {
      // Ignore stop error on cancel
    }
    mediaRecorderRef.current = null
    audioChunksRef.current = []
    stopRecordingTracks()
    setAudioMode(false)
    setRecordingSeconds(0)
    setLiveTranscript('')
  }

  const attachAudioRecording = () => {
    const recorder = mediaRecorderRef.current
    if (!recorder) {
      cancelAudioRecording()
      return
    }

    const transcriptSnapshot = liveTranscript.trim()
    recorder.onstop = async () => {
      const mimeType = (recorder.mimeType || 'audio/webm').split(';')[0]!.trim().toLowerCase()
      const blob = new Blob(audioChunksRef.current, { type: mimeType })
      mediaRecorderRef.current = null
      audioChunksRef.current = []
      stopRecordingTracks()
      setAudioMode(false)
      setRecordingSeconds(0)
      setLiveTranscript('')

      if (blob.size === 0) return
      if (blob.size > MAX_FILE_BYTES) {
        toast.error(t('audioTooLarge'))
        return
      }
      try {
        const base64 = await readBlobAsBase64(blob)
        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
        setPendingAttachments((prev) => [
          ...prev,
          {
            kind: 'audio',
            name: `voice-note-${formatTimer(recordingSeconds).replace(':', 'm')}s.${ext}`,
            mimeType,
            sizeBytes: blob.size,
            base64,
          },
        ])
        if (transcriptSnapshot && !input.trim()) {
          setInput(transcriptSnapshot)
        }
      } catch {
        toast.error(t('attachmentError'))
      }
    }

    if (recorder.state !== 'inactive') {
      recorder.stop()
    } else {
      cancelAudioRecording()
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
        if (data?.code === 'ai_not_configured') {
          toast.error(data.error ?? t('noProvidersConnected'))
        } else {
          toast.error(data?.error ?? t('sendFailed'))
        }
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
        if (!overrideText) {
          setInput(text)
          setPendingAttachments(attachmentsToSend)
        }
        return
      }

      const usage = (data.usage ?? null) as AiUsage | null
      if (usage) {
        setContextTokens(usage.totalTokens)
      }

      const updatedSession = data.session as PlaygroundSessionSummary | null
      if (updatedSession) {
        setActiveSessionId(updatedSession.id)
        setSessions((prev) => {
          const without = prev.filter((s) => s.id !== updatedSession.id)
          return [updatedSession, ...without]
        })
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

  const renderSidebarBody = () => (
    <div className="flex h-full flex-col bg-card/70">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <History className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-semibold text-foreground">
            {t('historyTitle')}
          </span>
        </div>
        <button
          type="button"
          onClick={startNewChat}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('newChatShort')}</span>
        </button>
      </div>

      <div className="px-3 pt-3 pb-2">
        <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-muted/50 px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchHistory')}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-muted-foreground hover:text-foreground"
              aria-label={t('clearSearch')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="px-3.5 pt-1.5 pb-1">
        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t('recentChats')}
        </span>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1">
        {sessionsLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : filteredSessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {sessions.length === 0 ? t('historyEmpty') : t('historyNoMatches')}
          </p>
        ) : (
          filteredSessions.map((s) => {
            const isSelected = s.id === activeSessionId
            return (
              <div
                key={s.id}
                className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                  isSelected
                    ? 'border border-border bg-muted text-foreground'
                    : 'border border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void selectSession(s.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-xs font-medium text-foreground">
                    {s.title}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                    <span>{t('messageCount', { count: s.message_count })}</span>
                    {s.model && (
                      <>
                        <span>·</span>
                        <span className="truncate">{s.model}</span>
                      </>
                    )}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => void deleteSession(s.id)}
                  disabled={deletingSessionId === s.id}
                  className="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                  title={t('deleteSession')}
                  aria-label={t('deleteSession')}
                >
                  {deletingSessionId === s.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )
          })
        )}
      </div>

      <div className="border-t border-border px-3.5 py-3">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                kbDocs.length > 0 ? 'bg-emerald-500' : 'bg-muted-foreground/40'
              }`}
            />
            <span className="truncate">
              {t('kbCountLabel', { count: kbDocs.length })}
            </span>
          </div>
          <span className="shrink-0 font-mono tabular-nums">
            {connectedProviders.length} API
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <div className="relative flex h-[calc(100vh-12.5rem)] min-h-[540px] w-full overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
      {/* Desktop Collapsible History Sidebar */}
      {sidebarOpen && (
        <aside className="hidden w-[260px] shrink-0 border-r border-border lg:block">
          {renderSidebarBody()}
        </aside>
      )}

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label={t('closeSidebar')}
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
          />
          <aside className="relative z-10 h-full w-[272px] border-r border-border bg-card shadow-2xl">
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      {/* Main Workspace Stage */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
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
                <span className="truncate max-w-[180px]">
                  {getModelDisplayLabel(selectedProvider, selectedModel)}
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

        {/* Scrollable Transcript Region */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5">
            {initLoading || sessionLoading ? (
              <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="mt-2 text-xs">{t('loadingWorkspace')}</p>
              </div>
            ) : connectedProviders.length === 0 ? (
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
                        onClick={() => void handleSend(prompt)}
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
                                {attachmentIcon(att.kind)}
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
                        {(msg.handoff || msg.model) && (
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
                      <h4 className="text-sm font-semibold text-foreground">
                        {act.title}
                      </h4>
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
                        onClick={() => void handleActionDecision(act.id, 'reject')}
                        className="h-8 text-xs"
                      >
                        {t('rejectAction')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleActionDecision(act.id, 'approve')}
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
                  {t('thinkingStatus', { effort: effortLabel(effort) })}
                </div>
              </div>
            )}

            <div ref={scrollBottomRef} />
          </div>
        </div>

        {/* Bottom Floating Short-Bounded Composer + Live Token/Context Readout */}
        <div className="shrink-0 bg-gradient-to-t from-background via-background to-transparent px-4 pt-2 pb-4 sm:px-6">
          <div className="mx-auto w-full max-w-[740px]">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv,text/markdown,audio/*"
              onChange={(e) => {
                if (e.target.files) void addFiles(e.target.files)
                e.target.value = ''
              }}
              className="hidden"
            />

            <div
              ref={composerControlsRef}
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`relative rounded-[18px] border bg-card transition-colors ${
                dragActive
                  ? 'border-primary ring-2 ring-primary/20'
                  : 'border-border shadow-md'
              }`}
            >
              {/* Pending Attachment Chips */}
              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-3.5 pt-3">
                  {pendingAttachments.map((att, idx) => (
                    <span
                      key={`pending-att-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 text-xs text-foreground"
                    >
                      {attachmentIcon(att.kind)}
                      <span className="max-w-[160px] truncate font-medium">
                        {att.name}
                      </span>
                      {att.sizeBytes ? (
                        <span className="font-mono tabular-nums text-muted-foreground">
                          {formatBytes(att.sizeBytes)}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAttachments((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                        className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                        aria-label={t('removeAttachment')}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Text Input Mode vs Live Audio Recording Mode */}
              {!audioMode ? (
                <div className="px-4 pt-3 pb-1.5">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    disabled={sending || connectedProviders.length === 0}
                    placeholder={
                      connectedProviders.length === 0
                        ? t('placeholderNoProvider')
                        : t('composerPlaceholder')
                    }
                    className="max-h-40 w-full resize-none bg-transparent text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
                  />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3.5 pb-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="relative flex h-3 w-3 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />
                      <span className="relative inline-flex h-3 w-3 rounded-full bg-destructive" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-foreground">
                        {t('recordingAudio')}{' '}
                        <span className="font-mono tabular-nums text-destructive">
                          {formatTimer(recordingSeconds)}
                        </span>
                      </p>
                      {liveTranscript && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          “{liveTranscript}”
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={cancelAudioRecording}
                      className="h-8 rounded-full px-3 text-xs"
                    >
                      {t('cancelAudio')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={attachAudioRecording}
                      className="h-8 rounded-full px-3 text-xs"
                    >
                      <Check className="mr-1 h-3.5 w-3.5" />
                      {t('attachAudio')}
                    </Button>
                  </div>
                </div>
              )}

              {/* Compact Bottom Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 pb-2.5">
                <div className="relative flex min-w-0 flex-wrap items-center gap-1.5">
                  {/* + Add / Share Context Button */}
                  <div className="relative">
                    <button
                      type="button"
                      disabled={connectedProviders.length === 0}
                      onClick={() =>
                        setOpenPopover((p) => (p === 'plus' ? null : 'plus'))
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-muted/60 text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                      title={t('addFilesTitle')}
                      aria-label={t('addFilesTitle')}
                    >
                      <Plus className="h-4 w-4" />
                    </button>

                    {openPopover === 'plus' && (
                      <div className="absolute bottom-10 left-0 z-50 w-72 rounded-2xl border border-border bg-card p-1.5 shadow-xl">
                        <div className="px-2.5 py-1.5">
                          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                            {t('addContextHeading')}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setOpenPopover(null)
                            fileInputRef.current?.click()
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted"
                        >
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                            <Upload className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">
                              {t('uploadFilesLabel')}
                            </span>
                            <span className="block truncate text-muted-foreground">
                              {t('uploadFilesHint')}
                            </span>
                          </span>
                        </button>

                        <div className="my-1 border-t border-border/70" />
                        <div className="px-2.5 py-1">
                          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                            {t('shareKbHeading')}
                          </span>
                        </div>
                        {kbDocs.length === 0 ? (
                          <p className="px-2.5 py-2 text-xs text-muted-foreground">
                            {t('noKbDocsAvailable')}
                          </p>
                        ) : (
                          <div className="max-h-44 space-y-0.5 overflow-y-auto">
                            {kbDocs.map((doc) => (
                              <button
                                key={doc.id}
                                type="button"
                                onClick={() => attachKbDoc(doc)}
                                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                              >
                                <Paperclip className="h-3.5 w-3.5 shrink-0 text-primary" />
                                <span className="truncate">{doc.title}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Unified Model + Expandable Effort Popover */}
                  <div className="relative min-w-0">
                    <button
                      type="button"
                      disabled={connectedProviders.length === 0}
                      onClick={() =>
                        setOpenPopover((p) => (p === 'model' ? null : 'model'))
                      }
                      className="flex h-8 max-w-[290px] items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                      title={t('selectModelEffort')}
                    >
                      <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">
                        {connectedProviders.length > 0
                          ? getModelDisplayLabel(selectedProvider, selectedModel)
                          : t('noModelSelected')}
                      </span>
                      <span className="shrink-0 opacity-40">·</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 rounded-full ${activeEffortMeta.dotClass}`} />
                        <span className="whitespace-nowrap text-muted-foreground">
                          {effortLabel(effort)}
                        </span>
                      </span>
                    </button>

                    {openPopover === 'model' && (
                      <div className="absolute bottom-10 left-0 z-50 max-h-[380px] w-80 overflow-y-auto rounded-2xl border border-border bg-card p-1.5 shadow-xl">
                        <div className="flex items-center justify-between px-2.5 py-1.5">
                          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                            {t('modelAndEffortHeading')}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {t('expandArrowHint')}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {modelGroups.map((group) => (
                            <div key={group.provider} className="space-y-0.5">
                              <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-1">
                                <span
                                  className={`h-2 w-2 rounded-full ${group.dotClass}`}
                                />
                                <span className="text-xs font-semibold text-muted-foreground">
                                  {group.label}
                                </span>
                              </div>

                              {group.models.map((m) => {
                                const modelKey = `${group.provider}:${m.id}`
                                const isCurrentModel =
                                  selectedProvider === group.provider &&
                                  selectedModel === m.id
                                const isExpanded = expandedModelKey === modelKey

                                return (
                                  <div
                                    key={modelKey}
                                    className="rounded-xl transition-colors"
                                  >
                                    <div
                                      className={`flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 ${
                                        isCurrentModel
                                          ? 'bg-muted text-foreground'
                                          : 'hover:bg-muted/60'
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedProvider(group.provider)
                                          setSelectedModel(m.id)
                                          setExpandedModelKey(modelKey)
                                          setOpenPopover(null)
                                        }}
                                        className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-xs"
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          {isCurrentModel ? (
                                            <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                                          ) : (
                                            <span className="w-3.5 shrink-0" />
                                          )}
                                          <span className="truncate font-medium text-foreground">
                                            {m.label}
                                          </span>
                                        </span>
                                        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                                          {formatCompactCount(m.contextLimit)}
                                        </span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setExpandedModelKey((cur) =>
                                            cur === modelKey ? null : modelKey,
                                          )
                                        }}
                                        aria-label={t('toggleEffortMenu', {
                                          model: m.label,
                                        })}
                                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
                                      >
                                        {isExpanded ? (
                                          <ChevronDown className="h-3.5 w-3.5" />
                                        ) : (
                                          <ChevronRight className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                    </div>

                                    {isExpanded && (
                                      <div className="mt-1 mb-1.5 ml-5 space-y-0.5 border-l border-border pl-2.5">
                                        {EFFORT_OPTIONS.map((opt) => {
                                          const isChosen =
                                            isCurrentModel && effort === opt.id
                                          return (
                                            <button
                                              key={opt.id}
                                              type="button"
                                              onClick={() => {
                                                setSelectedProvider(group.provider)
                                                setSelectedModel(m.id)
                                                setEffort(opt.id)
                                                setOpenPopover(null)
                                              }}
                                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                                                isChosen
                                                  ? 'bg-primary/10 font-medium text-foreground'
                                                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                              }`}
                                            >
                                              <span className="flex min-w-0 items-center gap-2">
                                                <span
                                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${opt.dotClass}`}
                                                />
                                                <span className="font-medium text-foreground">
                                                  {effortLabel(opt.id)}
                                                </span>
                                                <span className="truncate text-muted-foreground">
                                                  · {effortDesc(opt.id)}
                                                </span>
                                              </span>
                                              {isChosen && (
                                                <Check className="h-3 w-3 shrink-0 text-primary" />
                                              )}
                                            </button>
                                          )
                                        })}
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          ))}
                        </div>

                        {onGoToSetup && (
                          <div className="mt-2 border-t border-border pt-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenPopover(null)
                                onGoToSetup()
                              }}
                              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                              <span>{t('manageProvidersSetup')}</span>
                              <Settings2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Controls: Mic Audio Mode + Send CTA */}
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={sending || audioMode || connectedProviders.length === 0}
                    onClick={() => void startAudioRecording()}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-muted/60 text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                    title={t('audioModeTitle')}
                    aria-label={t('audioModeTitle')}
                  >
                    <Mic className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    disabled={
                      sending ||
                      audioMode ||
                      connectedProviders.length === 0 ||
                      (!input.trim() && pendingAttachments.length === 0)
                    }
                    onClick={() => void handleSend()}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    title={t('send')}
                    aria-label={t('send')}
                  >
                    {sending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowUp className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Live Token Usage & Context Window Readout Under Box */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-mono tabular-nums text-muted-foreground">
              <span className="truncate">
                {t('tokensReadout', {
                  total: totalSessionTokens.toLocaleString(),
                  prompt: promptTokens.toLocaleString(),
                  completion: completionTokens.toLocaleString(),
                })}
              </span>

              <div className="flex shrink-0 items-center gap-2">
                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${contextBarColor}`}
                    style={{ width: `${Math.max(contextPct, contextTokens > 0 ? 2 : 0)}%` }}
                  />
                </div>
                <span className="whitespace-nowrap">
                  {t('contextReadout', {
                    used: formatCompactCount(contextTokens),
                    limit: formatCompactCount(contextLimit),
                    pct: contextPct,
                  })}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
