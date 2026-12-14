import { History, Loader2, Plus, Search, Trash2, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { PlaygroundSessionSummary } from '@/lib/ai/playground-sessions'
import { getModelDisplayLabel } from './types'

interface PlaygroundSidebarProps {
  sidebarOpen: boolean
  mobileDrawerOpen: boolean
  onCloseMobileDrawer: () => void
  onStartNewChat: () => void
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  sessionsLoading: boolean
  totalSessionCount: number
  filteredSessions: PlaygroundSessionSummary[]
  activeSessionId: string | null
  deletingSessionId: string | null
  onSelectSession: (id: string) => void
  onDeleteSession: (id: string) => void
  kbDocsCount: number
  connectedProvidersCount: number
}

export function PlaygroundSidebar({
  sidebarOpen,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  onStartNewChat,
  searchQuery,
  onSearchQueryChange,
  sessionsLoading,
  totalSessionCount,
  filteredSessions,
  activeSessionId,
  deletingSessionId,
  onSelectSession,
  onDeleteSession,
  kbDocsCount,
  connectedProvidersCount,
}: PlaygroundSidebarProps) {
  const t = useTranslations('Agents.playground')

  const body = (
    <div className="flex h-full flex-col bg-card/70">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <History className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-semibold text-foreground">
            {t('historyTitle')}
          </span>
        </div>
        <button
          type="button"
          onClick={onStartNewChat}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted"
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
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder={t('searchHistory')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              className="text-muted-foreground hover:text-foreground"
              aria-label={t('clearSearch')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="px-4 pt-1.5 pb-1">
        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t('recentChats')}
        </span>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto px-3 py-1.5">
        {sessionsLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : filteredSessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {totalSessionCount === 0 ? t('historyEmpty') : t('historyNoMatches')}
          </p>
        ) : (
          filteredSessions.map((s) => {
            const isSelected = s.id === activeSessionId
            const friendlyModel = s.model
              ? getModelDisplayLabel(s.provider, s.model)
              : null
            return (
              <div
                key={s.id}
                className={`group relative rounded-[14px] transition-colors ${
                  isSelected
                    ? 'border border-foreground/15 bg-card-2 text-foreground shadow-xs'
                    : 'border border-transparent text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 bottom-2.5 left-0 w-1 rounded-r-full bg-primary"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className="block w-full min-w-0 px-3 py-2.5 text-left transition-[padding] group-hover:pr-9 group-focus-within:pr-9"
                >
                  <p
                    title={s.title}
                    className="truncate text-sm font-semibold leading-snug text-foreground"
                  >
                    {s.title}
                  </p>
                  <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs font-medium leading-[1.3] text-muted-foreground">
                    <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
                      {t('messageCount', { count: s.message_count })}
                    </span>
                    {friendlyModel && (
                      <>
                        <span className="shrink-0 opacity-50">·</span>
                        <span title={s.model ?? undefined} className="min-w-0 truncate">
                          {friendlyModel}
                        </span>
                      </>
                    )}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(s.id)}
                  disabled={deletingSessionId === s.id}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg bg-card/90 p-1.5 text-muted-foreground opacity-0 shadow-xs transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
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

      <div className="border-t border-border px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                kbDocsCount > 0 ? 'bg-emerald-500' : 'bg-muted-foreground/40'
              }`}
            />
            <span className="truncate">
              {t('kbCountLabel', { count: kbDocsCount })}
            </span>
          </div>
          <span className="shrink-0 font-mono tabular-nums">
            {connectedProvidersCount} API
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {sidebarOpen && (
        <aside className="hidden w-[280px] shrink-0 border-r border-border lg:block">
          {body}
        </aside>
      )}

      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label={t('closeSidebar')}
            onClick={onCloseMobileDrawer}
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
          />
          <aside className="relative z-10 h-full w-[288px] border-r border-border bg-card shadow-2xl">
            {body}
          </aside>
        </div>
      )}
    </>
  )
}
