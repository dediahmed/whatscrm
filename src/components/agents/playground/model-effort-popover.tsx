import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  Settings2,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { AiEffort, AiProvider } from '@/lib/ai/types'
import {
  EFFORT_OPTIONS,
  formatCompactCount,
  getModelDisplayLabel,
  type ModelGroupOption,
} from './types'

interface ModelEffortPopoverProps {
  open: boolean
  onToggleOpen: () => void
  onClose: () => void
  hasConnectedProviders: boolean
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
}

export function ModelEffortPopover({
  open,
  onToggleOpen,
  onClose,
  hasConnectedProviders,
  selectedProvider,
  selectedModel,
  selectedModelLabel,
  effort,
  expandedModelKey,
  onToggleExpandModel,
  onSelectModel,
  modelGroups,
  refreshingModels = false,
  onRefreshModels,
  effortLabel,
  effortDesc,
  activeEffortDotClass,
  onGoToSetup,
}: ModelEffortPopoverProps) {
  const t = useTranslations('Agents.playground')

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        disabled={!hasConnectedProviders}
        onClick={onToggleOpen}
        className="flex h-8 max-w-[290px] items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-40"
        title={t('selectModelEffort')}
      >
        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">
          {hasConnectedProviders
            ? selectedModelLabel ?? getModelDisplayLabel(selectedProvider, selectedModel)
            : t('noModelSelected')}
        </span>
        <span className="shrink-0 opacity-40">·</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${activeEffortDotClass}`} />
          <span className="whitespace-nowrap text-muted-foreground">
            {effortLabel(effort)}
          </span>
        </span>
      </button>

      {open && (
        <div className="absolute bottom-10 left-0 z-50 max-h-[380px] w-80 overflow-y-auto rounded-2xl border border-border bg-card p-1.5 shadow-xl">
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t('modelAndEffortHeading')}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground">
                {t('expandArrowHint')}
              </span>
              {onRefreshModels && (
                <button
                  type="button"
                  onClick={onRefreshModels}
                  disabled={refreshingModels}
                  aria-label="Refresh models"
                  className="flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingModels ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            {modelGroups.map((group) => (
              <div key={group.provider} className="space-y-0.5">
                <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-1">
                  <span className={`h-2 w-2 rounded-full ${group.dotClass}`} />
                  <span className="text-xs font-semibold text-muted-foreground">
                    {group.label}
                  </span>
                </div>

                {group.models.map((m) => {
                  const modelKey = `${group.provider}:${m.id}`
                  const isCurrentModel =
                    selectedProvider === group.provider && selectedModel === m.id
                  const isExpanded = expandedModelKey === modelKey

                  return (
                    <div key={modelKey} className="rounded-xl transition-colors">
                      <div
                        className={`flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 ${
                          isCurrentModel
                            ? 'bg-muted text-foreground'
                            : 'hover:bg-muted/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectModel(group.provider, m.id)}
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
                            onToggleExpandModel(modelKey)
                          }}
                          aria-label={t('toggleEffortMenu', { model: m.label })}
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
                            const isChosen = isCurrentModel && effort === opt.id
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => onSelectModel(group.provider, m.id, opt.id)}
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
                  onClose()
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
  )
}
