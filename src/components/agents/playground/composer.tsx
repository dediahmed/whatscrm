import type { DragEvent, KeyboardEvent, RefObject } from 'react'
import { useTranslations } from 'next-intl'
import {
  ArrowUp,
  Check,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiEffort, AiProvider, ChatAttachment } from '@/lib/ai/types'
import { AttachmentKindIcon } from './message-list'
import { ModelEffortPopover } from './model-effort-popover'
import {
  formatBytes,
  formatCompactCount,
  formatTimer,
  type KnowledgeDocOption,
  type ModelGroupOption,
} from './types'

interface PlaygroundComposerProps {
  fileInputRef: RefObject<HTMLInputElement | null>
  composerControlsRef: RefObject<HTMLDivElement | null>
  textareaRef: RefObject<HTMLTextAreaElement | null>
  dragActive: boolean
  onDragOver: (e: DragEvent<HTMLDivElement>) => void
  onDragLeave: () => void
  onDrop: (e: DragEvent<HTMLDivElement>) => void
  onFilesSelected: (files: FileList) => void
  pendingAttachments: ChatAttachment[]
  onRemoveAttachment: (index: number) => void
  audioMode: boolean
  recordingSeconds: number
  liveTranscript: string
  onStartAudio: () => void
  onCancelAudio: () => void
  onAttachAudio: () => void
  input: string
  onInputChange: (val: string) => void
  onComposerKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  sending: boolean
  hasConnectedProviders: boolean
  openPopover: 'plus' | 'model' | null
  onTogglePopover: (kind: 'plus' | 'model') => void
  onClosePopover: () => void
  kbDocs: KnowledgeDocOption[]
  onAttachKbDoc: (doc: KnowledgeDocOption) => void
  selectedProvider: AiProvider
  selectedModel: string
  selectedModelLabel?: string
  effort: AiEffort
  expandedModelKey: string | null
  onToggleExpandModel: (modelKey: string) => void
  onSelectModel: (provider: AiProvider, modelId: string, nextEffort?: AiEffort) => void
  modelGroups: ModelGroupOption[]
  refreshingModels?: boolean
  onRefreshModels?: () => void
  effortLabel: (id: AiEffort) => string
  effortDesc: (id: AiEffort) => string
  activeEffortDotClass: string
  onGoToSetup?: () => void
  onSend: () => void
  promptTokens: number
  completionTokens: number
  contextTokens: number
  contextLimit: number
}

export function PlaygroundComposer({
  fileInputRef,
  composerControlsRef,
  textareaRef,
  dragActive,
  onDragOver,
  onDragLeave,
  onDrop,
  onFilesSelected,
  pendingAttachments,
  onRemoveAttachment,
  audioMode,
  recordingSeconds,
  liveTranscript,
  onStartAudio,
  onCancelAudio,
  onAttachAudio,
  input,
  onInputChange,
  onComposerKeyDown,
  sending,
  hasConnectedProviders,
  openPopover,
  onTogglePopover,
  onClosePopover,
  kbDocs,
  onAttachKbDoc,
  selectedProvider,
  selectedModel,
  selectedModelLabel,
  effort,
  expandedModelKey,
  onToggleExpandModel,
  onSelectModel,
  modelGroups,
  refreshingModels,
  onRefreshModels,
  effortLabel,
  effortDesc,
  activeEffortDotClass,
  onGoToSetup,
  onSend,
  promptTokens,
  completionTokens,
  contextTokens,
  contextLimit,
}: PlaygroundComposerProps) {
  const t = useTranslations('Agents.playground')

  const totalSessionTokens = promptTokens + completionTokens
  const contextPct = Math.min(100, Math.round((contextTokens / Math.max(1, contextLimit)) * 100))
  const contextBarColor =
    contextPct >= 85 ? 'bg-destructive' : contextPct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'

  return (
    <div className="shrink-0 bg-gradient-to-t from-background via-background to-transparent px-4 pt-2 pb-4 sm:px-6">
      <div className="mx-auto w-full max-w-[740px]">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv,text/markdown,audio/*"
          onChange={(e) => {
            if (e.target.files) onFilesSelected(e.target.files)
            e.target.value = ''
          }}
          className="hidden"
        />

        <div
          ref={composerControlsRef}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={`relative rounded-[18px] border bg-card transition-colors ${
            dragActive ? 'border-primary ring-2 ring-primary/20' : 'border-border shadow-md'
          }`}
        >
          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3.5 pt-3">
              {pendingAttachments.map((att, idx) => (
                <span
                  key={`pending-att-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 text-xs text-foreground"
                >
                  <AttachmentKindIcon kind={att.kind} />
                  <span className="max-w-[160px] truncate font-medium">{att.name}</span>
                  {att.sizeBytes ? (
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {formatBytes(att.sizeBytes)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(idx)}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                    aria-label={t('removeAttachment')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {!audioMode ? (
            <div className="px-4 pt-3 pb-1.5">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => onInputChange(e.target.value)}
                onKeyDown={onComposerKeyDown}
                disabled={sending || !hasConnectedProviders}
                placeholder={
                  !hasConnectedProviders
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
                  onClick={onCancelAudio}
                  className="h-8 rounded-full px-3 text-xs"
                >
                  {t('cancelAudio')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={onAttachAudio}
                  className="h-8 rounded-full px-3 text-xs"
                >
                  <Check className="mr-1 h-3.5 w-3.5" />
                  {t('attachAudio')}
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1 pb-2.5">
            <div className="relative flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="relative">
                <button
                  type="button"
                  disabled={!hasConnectedProviders}
                  onClick={() => onTogglePopover('plus')}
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
                        onClosePopover()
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
                            onClick={() => onAttachKbDoc(doc)}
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

              <ModelEffortPopover
                open={openPopover === 'model'}
                onToggleOpen={() => onTogglePopover('model')}
                onClose={onClosePopover}
                hasConnectedProviders={hasConnectedProviders}
                selectedProvider={selectedProvider}
                selectedModel={selectedModel}
                selectedModelLabel={selectedModelLabel}
                effort={effort}
                expandedModelKey={expandedModelKey}
                onToggleExpandModel={onToggleExpandModel}
                onSelectModel={onSelectModel}
                modelGroups={modelGroups}
                refreshingModels={refreshingModels}
                onRefreshModels={onRefreshModels}
                effortLabel={effortLabel}
                effortDesc={effortDesc}
                activeEffortDotClass={activeEffortDotClass}
                onGoToSetup={onGoToSetup}
              />
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={sending || audioMode || !hasConnectedProviders}
                onClick={onStartAudio}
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
                  !hasConnectedProviders ||
                  (!input.trim() && pendingAttachments.length === 0)
                }
                onClick={onSend}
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
  )
}
